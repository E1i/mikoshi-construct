import type { ClosedPull, MergedMutations, StoredArtifact } from '../../ports/ci-reading.js'
import type { Git } from '../select.js'
import type { MutantGenerator } from './generate.js'
import type { MutatedProject } from './project.js'
import type { NightMutant, SurvivingMutant } from './survivors.js'
import { messageOf } from '../../core/layout/errors.js'
import { mutationIdOf } from '../../core/quality/mutation-record.js'
import { changedCode, filesOfChange } from './ci-run.js'
import { NIGHT_ARTIFACT, nightOfRun, survivorOf, SURVIVORS_ARTIFACT, survivorsOfRun } from './survivors.js'

export interface LeftMutant extends NightMutant {
  nights: number
}

export interface Backlog {
  taken: number[]
  left: LeftMutant[]
}

export interface TakenIn extends Backlog {
  lines: string[]
}

export interface PullRange {
  from: number
  to: number
}

export interface MergedChange {
  read: Git
  generator: Pick<MutantGenerator, 'mutantsOf'>
  project: Pick<MutatedProject, 'isMutated'>
}

const RANGE = /^#?([1-9]\d*)(?:\s*-\s*#?([1-9]\d*))?$/
const MS_IN_A_DAY = 86_400_000

export function rangeOf(text: string): PullRange | null {
  const asked = text.trim()
  if (asked === '')
    return null
  const [, first, last = first] = RANGE.exec(asked) ?? []
  const range = { from: Number(first), to: Number(last) }
  if (first === undefined || range.from > range.to)
    throw new Error(`the range of pull requests is not <first>-<last>: ${text}`)
  return range
}

function placed({ file, line, operator, source, replacement }: SurvivingMutant, pr: number, nights: number): LeftMutant {
  return { file, line, operator, source, replacement, pr, nights }
}

export function withoutRepeats(left: readonly LeftMutant[]): LeftMutant[] {
  const kept = new Map<string, LeftMutant>()
  for (const mutant of left) {
    const id = `${mutant.pr}:${mutationIdOf(mutant)}`
    if (!kept.has(id))
      kept.set(id, mutant)
  }
  return [...kept.values()]
}

export function lastNight(ci: MergedMutations): Backlog {
  const stored = ci.artifactsStored(NIGHT_ARTIFACT)
  if (stored.kind === 'failed')
    throw new Error(`the artifacts of the nights before are not known, so this night writes none that would hide them: ${stored.reason}`)
  const last = stored.value.find(({ fromMain }) => fromMain)
  if (last === undefined)
    return { taken: [], left: [] }
  const night = nightOfRun((run, artifact) => ci.downloadArtifact(run, artifact), last.run)
  if (night.kind !== 'read')
    throw new Error(`${night.why}. This night writes no artifact that would hide it, and the next one reads it again. When it can never be read, delete it: the night goes on from the one before it`)
  return { taken: night.taken, left: night.unchecked.map(mutant => placed(mutant, mutant.pr, mutant.nights)) }
}

function newestOfEachHead(stored: readonly StoredArtifact[]): Map<string, StoredArtifact> {
  const newest = new Map<string, StoredArtifact>()
  for (const artifact of stored) {
    if (!newest.has(artifact.head))
      newest.set(artifact.head, artifact)
  }
  return newest
}

export function takenFromArtifacts(ci: MergedMutations, before: ReadonlySet<number>): TakenIn {
  const takenIn: TakenIn = { taken: [], left: [], lines: [] }
  const unread = (reason: string): TakenIn => ({ ...takenIn, lines: [`the merged pull requests are taken in by the next night: ${reason}`] })
  const stored = ci.artifactsStored(SURVIVORS_ARTIFACT)
  if (stored.kind === 'failed')
    return unread(stored.reason)
  if (stored.value.length === 0)
    return takenIn
  const oldest = Math.min(...stored.value.map(({ createdAt }) => Date.parse(createdAt))) - MS_IN_A_DAY
  const pulls = ci.closedPulls('updated', ({ updatedAt }) => Date.parse(updatedAt) < oldest)
  if (pulls.kind === 'failed')
    return unread(pulls.reason)
  const artifacts = newestOfEachHead(stored.value)
  const due = new Map(pulls.value.filter(({ number, merge, head }) => merge !== null && !before.has(number) && artifacts.has(head)).map(pull => [pull.number, pull]))
  for (const { number, head } of [...due.values()].sort((a, b) => a.number - b.number)) {
    const artifact = survivorsOfRun((run, asked) => ci.downloadArtifact(run, asked), artifacts.get(head)!.run, head)
    if (artifact.kind !== 'read') {
      takenIn.lines.push(`pull request #${number} is tried again the next night: ${artifact.why}`)
      continue
    }
    if (artifact.unnamed > 0) {
      takenIn.lines.push(`pull request #${number} left ${artifact.unnamed} unchecked mutations that its artifact does not name: run this workflow by hand with the range ${number}-${number}`)
      continue
    }
    takenIn.taken.push(number)
    takenIn.left.push(...artifact.unchecked.map(mutant => placed(mutant, number, 0)))
    takenIn.lines.push(`pull request #${number} is taken in with ${artifact.unchecked.length} unchecked mutations`)
  }
  return takenIn
}

function mutationsOfMerge(merge: string, { read, generator, project }: MergedChange): SurvivingMutant[] {
  const base = `${merge}^1`
  const changed = changedCode(filesOfChange(read, base, merge).filter(project.isMutated), base, read, merge)
  return [...changed].filter(([, lines]) => lines.size > 0).flatMap(([file, lines]) => {
    const text = read(['show', `${merge}:${file}`])
    return generator.mutantsOf(text, lines, file).map(mutant => survivorOf(file, text, mutant))
  })
}

function mergedIn(ci: MergedMutations, { from, to }: PullRange): ClosedPull[] {
  const pulls = ci.closedPulls('created', ({ number }) => number <= from)
  if (pulls.kind === 'failed')
    throw new Error(`the pull requests of the range ${from}-${to} are not known: ${pulls.reason}`)
  const merged = pulls.value.filter(({ number, merge }) => merge !== null && number >= from && number <= to)
  return [...new Map(merged.map(pull => [pull.number, pull])).values()].sort((a, b) => a.number - b.number)
}

export function takenFromRange(ci: MergedMutations, range: PullRange, change: MergedChange): TakenIn {
  const takenIn: TakenIn = { taken: [], left: [], lines: [] }
  for (const { number, merge } of mergedIn(ci, range)) {
    try {
      const mutants = mutationsOfMerge(merge!, change)
      takenIn.taken.push(number)
      takenIn.left.push(...mutants.map(mutant => placed(mutant, number, 0)))
      takenIn.lines.push(`pull request #${number} is taken in with ${mutants.length} mutations of its merge commit`)
    }
    catch (error) {
      takenIn.lines.push(`pull request #${number} is not taken in, ask for it again by the range ${number}-${number}: ${messageOf(error)}`)
    }
  }
  takenIn.lines.push(`the range ${range.from}-${range.to} holds ${takenIn.taken.length} pull requests taken in`)
  return takenIn
}
