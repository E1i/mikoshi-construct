import type { MergedMutations } from '../../ports/ci-reading.js'
import type { MutantProcess } from '../../ports/mutant-process.js'
import type { FoundMutant } from '../gate-mutations.js'
import type { MutationHost } from './ci-run.js'
import type { Mutant, MutantGenerator } from './generate.js'
import type { LeftMutant, PullRange } from './night-backlog.js'
import type { MutantResult } from './run.js'
import type { NightMutant, NightReport } from './survivors.js'
import { existsSync, readFileSync } from 'node:fs'
import path from 'node:path'
import process from 'node:process'
import { mutationIdOf } from '../../core/quality/mutation-record.js'
import { GhCiRuns } from '../../ports/ci-reading.js'
import { processGit } from '../../ports/git.js'
import { judgeMutants, reasonOf } from '../gate-mutations.js'
import { REPO_ROOT } from '../test-command.js'
import { generatorFor, judgeParts, minutesSince, MS_IN_A_SECOND, SECONDS_IN_A_MINUTE, writeReport } from './ci-run.js'
import { everyLine } from './generate.js'
import { lastNight, rangeOf, takenFromArtifacts, takenFromRange, withoutRepeats } from './night-backlog.js'
import { thisRepository } from './project.js'
import { mutantChild } from './run.js'
import { NIGHT_FILE, nightText, survivorOf } from './survivors.js'

export const NIGHT_MINUTES = 300
export const NO_LONGER_MADE = 'its text is on main, but the generator no longer makes this mutation of it'
export const TOKENS_GH_READS = ['GH_TOKEN', 'GITHUB_TOKEN', 'GH_ENTERPRISE_TOKEN', 'GITHUB_ENTERPRISE_TOKEN'] as const

export interface NightHost extends MutationHost {
  ci: MergedMutations
  range: PullRange | null
}

interface Located {
  left: LeftMutant
  mutants: readonly Mutant[] | null
}

class CodeOnMain {
  private readonly texts = new Map<string, string | null>()
  private readonly made = new Map<string, Map<string, Mutant[]>>()

  constructor(private readonly root: string, private readonly generator: Pick<MutantGenerator, 'mutantsOf'>) {}

  locate(left: LeftMutant): Located {
    const text = this.textOf(left.file)
    if (text === null || !`\n${text}\n`.includes(`\n${left.source}\n`))
      return { left, mutants: null }
    return { left, mutants: this.madeOf(left.file, text).get(mutationIdOf(left)) ?? [] }
  }

  private textOf(file: string): string | null {
    const known = this.texts.get(file)
    if (known !== undefined)
      return known
    const at = path.join(this.root, file)
    const text = existsSync(at) ? readFileSync(at, 'utf8') : null
    this.texts.set(file, text)
    return text
  }

  private madeOf(file: string, text: string): Map<string, Mutant[]> {
    const known = this.made.get(file)
    if (known !== undefined)
      return known
    const made = new Map<string, Mutant[]>()
    for (const mutant of this.generator.mutantsOf(text, everyLine(text), file)) {
      const id = mutationIdOf(survivorOf(file, text, mutant))
      made.set(id, [...made.get(id) ?? [], mutant])
    }
    this.made.set(file, made)
    return made
  }
}

function foundIn(located: readonly Located[]): FoundMutant[] {
  const found = new Map<Mutant, FoundMutant>()
  for (const { left: { file, nights }, mutants } of located) {
    for (const mutant of mutants ?? [])
      found.set(mutant, { file, mutant, nights: Math.max(nights, found.get(mutant)?.nights ?? 0) })
  }
  return [...found.values()]
}

async function resultsOf(found: readonly FoundMutant[], host: NightHost, until: number): Promise<Map<Mutant, MutantResult>> {
  if (found.length === 0)
    return new Map()
  const judged = await judgeMutants(found, await judgeParts(host, until))
  return new Map(judged.map(({ candidate, result }) => [candidate.mutant, result]))
}

function sortedOut(located: readonly Located[], results: ReadonlyMap<Mutant, MutantResult>): Omit<NightReport, 'head' | 'taken'> {
  const report: Omit<NightReport, 'head' | 'taken'> = { survivors: [], killed: [], gone: [], unchecked: [] }
  for (const { left: { nights, ...mutation }, mutants } of located) {
    const outcomes = (mutants ?? []).map(mutant => results.get(mutant)!)
    const unchecked = outcomes.find(({ outcome }) => outcome === 'unchecked')
    if (mutants === null)
      report.gone.push(mutation)
    else if (outcomes.some(({ outcome }) => outcome === 'survived'))
      report.survivors.push(mutation)
    else if (outcomes.length > 0 && unchecked === undefined)
      report.killed.push(mutation)
    else
      report.unchecked.push({ ...mutation, reason: unchecked === undefined ? NO_LONGER_MADE : reasonOf(unchecked), nights: nights + 1 })
  }
  return report
}

function survivedLine({ file, operator, source, replacement, pr }: NightMutant): string {
  return `survived: ${file} ${operator} of pull request #${pr}: ${source.trim()} → ${replacement.trim()}`
}

function carriedLines(unchecked: NightReport['unchecked']): string[] {
  const counts = new Map<string, number>()
  for (const { reason } of unchecked)
    counts.set(reason, (counts.get(reason) ?? 0) + 1)
  return [...counts].map(([reason, count]) => `carried to the next night: ${count} — ${reason}`)
}

export async function runTheNight(host: NightHost): Promise<void> {
  const started = Date.now()
  const { ci, range, read, project, log, out, seconds = NIGHT_MINUTES * SECONDS_IN_A_MINUTE } = host
  const generator = await generatorFor(project)
  const head = read(['rev-parse', 'HEAD']).trim()
  const before = lastNight(ci)
  const asked = range === null ? { taken: [], left: [], lines: [] } : takenFromRange(ci, range, { read, generator, project })
  const merged = takenFromArtifacts(ci, new Set([...before.taken, ...asked.taken]))
  for (const line of [...asked.lines, ...merged.lines])
    log(line)
  const code = new CodeOnMain(project.root, generator)
  const located = withoutRepeats([...before.left, ...asked.left, ...merged.left]).map(left => code.locate(left))
  const outcomes = sortedOut(located, await resultsOf(foundIn(located), host, started + seconds * MS_IN_A_SECOND))
  const { survivors, killed, gone, unchecked } = outcomes
  for (const line of [...survivors.map(survivedLine), ...carriedLines(unchecked)])
    log(line)
  log(`the night on ${head}: ${located.length} mutations, ${killed.length} killed, ${survivors.length} survived, ${gone.length} gone, ${unchecked.length} unchecked, in ${minutesSince(started)} minutes`)
  const taken = [...new Set([...before.taken, ...asked.taken, ...merged.taken])].sort((a, b) => a - b)
  writeReport(out, nightText({ head, taken, ...outcomes }))
}

export function mutantChildWithoutTheToken(root: string): MutantProcess {
  for (const name of TOKENS_GH_READS)
    delete process.env[name]
  return mutantChild(root)
}

if (process.argv[1] === import.meta.filename) {
  const [directory, range = ''] = process.argv.slice(2)
  if (directory === undefined)
    throw new Error('name the directory the night is written to')
  await runTheNight({ ci: new GhCiRuns(), start: () => mutantChildWithoutTheToken(REPO_ROOT), range: rangeOf(range), read: args => processGit.read(REPO_ROOT, args), project: thisRepository(), log: line => console.log(line), out: path.join(directory, NIGHT_FILE) })
}
