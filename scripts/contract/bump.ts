import type { Programs } from '../ports/child-process.js'
import type { BumpLevel } from './declared.js'
import type { ChangeLevel, SurfaceReading } from './semantic-diff.js'
import type { Surface } from './surface.js'
import { existsSync, mkdtempSync, readFileSync, realpathSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import process from 'node:process'
import { parseArgs } from 'node:util'
import { pnpmCommand } from '../core/command-registry/owner-commands.js'
import { repositoryRoot } from '../core/layout/built-entry.js'
import { GENERATED_FILES } from '../core/layout/generated-files.js'
import { outputOf } from '../ports/child-process.js'
import { processGit } from '../ports/git.js'
import { BUMP_LEVELS, declaredLevel, headVersion } from './declared.js'
import { factoryVerdicts } from './factory-bump.js'
import { bumpVerdict, conceptsGateAt, factoryAtRef, recordedFactory } from './factory/by-concept.js'
import { cliArgs, cliEnv, failureLine, tagCli } from './json-samples.js'
import { isUnbaselined, requiredChange, SECTIONS, unbaselined } from './semantic-diff.js'
import { reportContractRefusals, SURFACE_VERSION, tagSurfaceReading } from './surface.js'

const REPO_ROOT = repositoryRoot(import.meta.dirname, '../..')
const SURFACE_FILE = GENERATED_FILES.surface.path
const FACTORY_FILE = GENERATED_FILES.factory.path
const UNVERSIONED_SURFACE = 1
const NO_TAG_REACHED = /No names found|No (?:annotated )?tags can describe/

export const UNCHECKED_EXIT = 3

class Unchecked extends Error {}

export interface RefReading {
  reading: SurfaceReading
  note: string
}

export interface TagObserver {
  install: (worktree: string) => void
  run: (worktree: string) => void
  observe: (worktree: string) => SurfaceReading
}

export type Role = 'base' | 'head'

export type GenerateReading = (why: string) => RefReading

export function baseTag(root: string): string {
  return processGit.read(root, ['describe', '--tags', '--abbrev=0', '--match', 'v*', 'HEAD']).trim()
}

function gitShow(root: string, ref: string, file: string): string {
  return processGit.read(root, ['show', `${ref}:${file}`])
}

function recordAt(root: string, ref: string, file: string): unknown {
  try {
    return JSON.parse(gitShow(root, ref, file)) as unknown
  }
  catch {
    return null
  }
}

export function factoryGate(baseRef: string, base: unknown, head: unknown): { red: boolean, lines: string[] } {
  if (base === null)
    return { red: false, lines: [`[contract:bump] ${baseRef} carries no ${FACTORY_FILE}, so no section version of it is compared`] }
  const verdicts = factoryVerdicts(base, head)
  return {
    red: verdicts.some(verdict => verdict.red),
    lines: [`[contract:bump] ${FACTORY_FILE} sections against ${baseRef}:`, ...verdicts.map(verdict => `  ${verdict.red ? 'red' : 'ok'} ${verdict.line}`)],
  }
}

export function reportGate(baseRef: string, base: SurfaceReading, head: SurfaceReading): { red: boolean, lines: string[] } {
  if (isUnbaselined(base.report) || isUnbaselined(head.report))
    return { red: false, lines: [`[contract:bump] the report contract of ${baseRef} is not read from a record, so its reportVersion is not compared`] }
  const refusals = reportContractRefusals(base.report, head.report)
  return { red: refusals.length > 0, lines: refusals.map(refusal => `  red ${refusal}`) }
}

function surfaceVersionOf(recorded: object): number {
  return 'surfaceVersion' in recorded && typeof recorded.surfaceVersion === 'number' ? recorded.surfaceVersion : UNVERSIONED_SURFACE
}

function wholeReadingUnbaselined(reason: string): SurfaceReading {
  return Object.fromEntries(SECTIONS.map(section => [section, unbaselined(reason)])) as SurfaceReading
}

export function refReading(recorded: unknown, ref: string, role: Role, generate: GenerateReading): RefReading {
  if (recorded == null || typeof recorded !== 'object')
    return generate(`${ref} carries no ${SURFACE_FILE}`)
  const version = surfaceVersionOf(recorded)
  if (version !== SURFACE_VERSION)
    return generate(`${ref} carries ${SURFACE_FILE} of surfaceVersion ${version}, this generator writes ${SURFACE_VERSION}`)
  return { reading: recorded as SurfaceReading, note: `${ref} carries ${SURFACE_FILE} of surfaceVersion ${SURFACE_VERSION}: it is the ${role}` }
}

function failedStep(worktree: string, observer: TagObserver): string | null {
  try {
    observer.install(worktree)
  }
  catch (error) {
    return `the tag's CLI did not install (${pnpmCommand('install', '--frozen-lockfile')}): ${failureLine(error)}`
  }
  try {
    observer.run(worktree)
  }
  catch (error) {
    return `the tag's CLI did not run (--help): ${failureLine(error)}`
  }
  return null
}

function removeWorktree(root: string, worktree: string): void {
  if (existsSync(worktree))
    processGit.read(root, ['worktree', 'remove', '--force', worktree])
  processGit.read(root, ['worktree', 'prune'])
}

export function generatedFromCode(root: string, tag: string, role: Role, why: string, observer: TagObserver): RefReading {
  const scratch = realpathSync(mkdtempSync(path.join(tmpdir(), 'construct-base-')))
  const worktree = path.join(scratch, 'tree')
  try {
    processGit.read(root, ['worktree', 'add', '--detach', worktree, tag])
    const failed = failedStep(worktree, observer)
    if (failed != null)
      return { reading: wholeReadingUnbaselined(failed), note: `${why}; ${failed}: the whole ${role} is unbaselined` }
    return { reading: observer.observe(worktree), note: `${why}: the ${role} is generated from ${tag}'s code` }
  }
  finally {
    removeWorktree(root, worktree)
    rmSync(scratch, { recursive: true, force: true })
  }
}

export function tagObserver(programs?: Programs): TagObserver {
  return {
    install: worktree => outputOf('pnpm', ['install', '--frozen-lockfile'], { cwd: worktree }, programs),
    run: (worktree) => {
      const home = mkdtempSync(path.join(tmpdir(), 'construct-run-'))
      try {
        outputOf(process.execPath, cliArgs(tagCli(worktree), ['--help']), { env: cliEnv(home) }, programs)
      }
      finally {
        rmSync(home, { recursive: true, force: true })
      }
    },
    observe: worktree => tagSurfaceReading(worktree, programs),
  }
}

export function requiredLevel(change: ChangeLevel, version: string): BumpLevel {
  const beforeOne = Number(version.split('.')[0]) === 0
  if (change === 'none')
    return 'none'
  if (change === 'additive')
    return beforeOne ? 'patch' : 'minor'
  return beforeOne ? 'minor' : 'major'
}

export function isWeaker(declared: BumpLevel, required: BumpLevel): boolean {
  return BUMP_LEVELS.indexOf(declared) < BUMP_LEVELS.indexOf(required)
}

function readingAt(root: string, ref: string, role: Role): RefReading {
  return refReading(recordAt(root, ref, SURFACE_FILE), ref, role, why => generatedFromCode(root, ref, role, why, tagObserver()))
}

function recordedReadingAt(root: string, ref: string, role: Role): RefReading {
  return refReading(recordAt(root, ref, SURFACE_FILE), ref, role, (why) => {
    throw new Unchecked(`${why}, so its code has to be checked out and installed`)
  })
}

function reachedTag(root: string): string {
  try {
    return baseTag(root)
  }
  catch (error) {
    if (NO_TAG_REACHED.test(String(error)))
      throw new Unchecked('the tree reaches no release tag')
    throw error
  }
}

function requiredLines(tag: string, reading: RefReading, head: SurfaceReading, version: string): { required: BumpLevel, lines: string[] } {
  const change = requiredChange(reading.reading, head)
  const required = requiredLevel(change.level, version)
  return {
    required,
    lines: [
      `[contract:bump] base ${tag}: ${reading.note}`,
      `required: ${required} (${change.level} surface change)`,
      ...change.reasons.map(reason => `  ${reason}`),
    ],
  }
}

function runPair(root: string, baseRef: string, headRef: string): number {
  const head = readingAt(root, headRef, 'head')
  const version = (JSON.parse(gitShow(root, headRef, 'package.json')) as { version: string }).version
  const base = readingAt(root, baseRef, 'base')
  const { lines } = requiredLines(baseRef, base, head.reading, version)
  const factory = factoryGate(baseRef, factoryAtRef(processGit, root, baseRef), factoryAtRef(processGit, root, headRef))
  const report = reportGate(baseRef, base.reading, head.reading)
  console.warn([...lines, `head ${headRef}: ${head.note}`, `head ${headRef}: the declared level is not compared for an explicit --base/--head pair`, ...factory.lines, ...report.lines].join('\n'))
  return 0
}

function run(root: string, baseReadingAt: typeof readingAt): number {
  const tag = reachedTag(root)
  const head = JSON.parse(readFileSync(path.join(root, SURFACE_FILE), 'utf8')) as Surface
  const base = baseReadingAt(root, tag, 'base')
  const { required, lines } = requiredLines(tag, base, head, headVersion(root))
  const declared = declaredLevel(root, tag)
  lines.splice(2, 0, `declared: ${declared}`)
  const factory = factoryGate(tag, factoryAtRef(processGit, root, tag), recordedFactory(root))
  const reportContract = reportGate(tag, base.reading, head)
  const verdict = bumpVerdict({ lines, weaker: weakerLine(declared, required), factory, concepts: conceptsGateAt(root), reportContract })
  if (verdict.exit !== 0) {
    console.error(verdict.report)
    return verdict.exit
  }
  console.warn(verdict.report)
  return 0
}

function weakerLine(declared: BumpLevel, required: BumpLevel): string | null {
  return isWeaker(declared, required) ? `declared ${declared} is weaker than required ${required}: add a changeset of level ${required} for mikoshi-construct` : null
}

function checkedOrUnchecked(check: () => number): number {
  try {
    return check()
  }
  catch (error) {
    if (!(error instanceof Unchecked))
      throw error
    console.error(error.message)
    return UNCHECKED_EXIT
  }
}

export function bump(args: string[], root = REPO_ROOT): number {
  const { values } = parseArgs({ args, options: { 'base': { type: 'string' }, 'head': { type: 'string' }, 'recorded-base': { type: 'boolean' } } })
  if (values.base == null && values.head == null)
    return checkedOrUnchecked(() => run(root, values['recorded-base'] === true ? recordedReadingAt : readingAt))
  if (values.base == null || values.head == null)
    throw new Error('--base and --head go together: give both or neither')
  return runPair(root, values.base, values.head)
}

if (process.argv[1]?.endsWith('bump.ts'))
  process.exit(bump(process.argv.slice(2)))
