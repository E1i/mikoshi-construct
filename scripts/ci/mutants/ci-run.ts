import type { MutantProcess } from '../../ports/mutant-process.js'
import type { ChangedCode, JudgeParts, MutationReading } from '../gate-mutations.js'
import type { Git } from '../select.js'
import type { MutatedProject } from './project.js'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import process from 'node:process'
import { processGit } from '../../ports/git.js'
import { mutationGate, testsOfChange } from '../gate-mutations.js'
import { REPO_ROOT } from '../test-command.js'
import { changedLines, MutantGenerator } from './generate.js'
import { judgePacks } from './packs.js'
import { thisRepository } from './project.js'
import { mutantChild, runMutants } from './run.js'
import { SURVIVORS_FILE, survivorsText } from './survivors.js'

export const MUTATION_MINUTES = 15
export const MERGE_BASE = 'HEAD^1'
export const PULL_REQUEST_HEAD = 'HEAD^2'
export const SECONDS_IN_A_MINUTE = 60
export const MS_IN_A_SECOND = 1000

const HEAD = 'HEAD'

export interface MutationHost {
  read: Git
  project: MutatedProject
  log: (line: string) => void
  out: string
  start?: () => MutantProcess
  seconds?: number
}

export function changedCode(files: readonly string[], base: string, read: Git, head = HEAD): ChangedCode {
  return new Map(files.map(file => [file, changedLines(read(['diff', '--no-ext-diff', '--no-renames', '-U0', base, head, '--', file]))]))
}

export function filesOfChange(read: Git, base = MERGE_BASE, head = HEAD): string[] {
  return read(['diff', '--name-only', '--no-renames', '-z', base, head]).split('\0').filter(file => file !== '')
}

export async function generatorFor(project: MutatedProject): Promise<MutantGenerator> {
  project.requireVitest()
  return MutantGenerator.load(project.typescript)
}

export async function judgeParts({ project, start = () => mutantChild(project.root) }: MutationHost, until: number): Promise<JudgeParts> {
  const texts = new Map<string, string>()
  return {
    read: (file) => {
      const text = texts.get(file) ?? readFileSync(path.join(project.root, file), 'utf8')
      texts.set(file, text)
      return text
    },
    testsOf: testsOfChange(await project.graph(), project.isTest),
    weights: project.weights(),
    run: tasks => runMutants(tasks, { start, seconds: (until - Date.now()) / MS_IN_A_SECOND }),
  }
}

export function minutesSince(started: number): string {
  return ((Date.now() - started) / MS_IN_A_SECOND / SECONDS_IN_A_MINUTE).toFixed(1)
}

export function writeReport(out: string, text: string): void {
  mkdirSync(path.dirname(out), { recursive: true })
  writeFileSync(out, text)
}

async function readingOf(files: readonly string[], generator: MutantGenerator, host: MutationHost, until: number): Promise<MutationReading> {
  if (files.length === 0)
    return { judged: 0, survivors: [], unchecked: [], lines: [] }
  return mutationGate({ changed: changedCode(files, MERGE_BASE, host.read), generator, ...await judgeParts(host, until) })
}

export async function runMutationsInCi(host: MutationHost): Promise<void> {
  const started = Date.now()
  const { read, project, log, out, start = () => mutantChild(project.root), seconds = MUTATION_MINUTES * SECONDS_IN_A_MINUTE } = host
  const until = started + seconds * MS_IN_A_SECOND
  const generator = await generatorFor(project)
  const head = read(['rev-parse', PULL_REQUEST_HEAD]).trim()
  const changed = filesOfChange(read)
  const packs = await judgePacks(changed, { read, project, generator, start, until, log })
  const files = changed.filter(file => project.isMutated(file) && existsSync(path.join(project.root, file)))
  const { judged, survivors, unchecked, lines } = await readingOf(files, generator, host, until)
  lines.forEach(line => log(line))
  log(`mutations on ${head}: ${files.length} changed files, ${judged} judged, ${survivors.length} survived, ${unchecked.length} unchecked, in ${minutesSince(started)} minutes`)
  writeReport(out, survivorsText(head, unchecked, survivors, packs))
}

if (process.argv[1] === import.meta.filename) {
  const directory = process.argv[2]
  if (directory === undefined)
    throw new Error('name the directory the survivors are written to')
  await runMutationsInCi({ read: args => processGit.read(REPO_ROOT, args), project: thisRepository(), log: line => console.log(line), out: path.join(directory, SURVIVORS_FILE) })
}
