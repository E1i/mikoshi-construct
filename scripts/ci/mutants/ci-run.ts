import type { MutantProcess } from '../../ports/mutant-process.js'
import type { ChangedCode, JudgeParts, MutationReading } from '../gate-mutations.js'
import type { Graph } from '../layers.js'
import type { Git } from '../select.js'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import process from 'node:process'
import { processGit } from '../../ports/git.js'
import { isMutated, mutationGate, testsOfChange } from '../gate-mutations.js'
import { cruise, readTestWeights } from '../select.js'
import { REPO_ROOT } from '../test-command.js'
import { changedLines, MutantGenerator } from './generate.js'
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
  root: string
  graph: () => Graph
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

export function judgeParts({ root, graph, start = () => mutantChild(root) }: MutationHost, until: number): JudgeParts {
  const texts = new Map<string, string>()
  return {
    read: (file) => {
      const text = texts.get(file) ?? readFileSync(path.join(root, file), 'utf8')
      texts.set(file, text)
      return text
    },
    testsOf: testsOfChange(graph()),
    weights: readTestWeights(root),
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

async function readingOf(files: readonly string[], host: MutationHost, until: number): Promise<MutationReading> {
  if (files.length === 0)
    return { judged: 0, survivors: [], unchecked: [], lines: [] }
  return mutationGate({ changed: changedCode(files, MERGE_BASE, host.read), generator: await MutantGenerator.load(), ...judgeParts(host, until) })
}

export async function runMutationsInCi(host: MutationHost): Promise<void> {
  const started = Date.now()
  const { read, root, log, out, seconds = MUTATION_MINUTES * SECONDS_IN_A_MINUTE } = host
  const head = read(['rev-parse', PULL_REQUEST_HEAD]).trim()
  const files = filesOfChange(read).filter(file => isMutated(file) && existsSync(path.join(root, file)))
  const { judged, survivors, unchecked, lines } = await readingOf(files, host, started + seconds * MS_IN_A_SECOND)
  lines.forEach(line => log(line))
  log(`mutations on ${head}: ${files.length} changed files, ${judged} judged, ${survivors.length} survived, ${unchecked.length} unchecked, in ${minutesSince(started)} minutes`)
  writeReport(out, survivorsText(head, unchecked, survivors))
}

if (process.argv[1] === import.meta.filename) {
  const directory = process.argv[2]
  if (directory === undefined)
    throw new Error('name the directory the survivors are written to')
  await runMutationsInCi({ read: args => processGit.read(REPO_ROOT, args), root: REPO_ROOT, graph: cruise, log: line => console.log(line), out: path.join(directory, SURVIVORS_FILE) })
}
