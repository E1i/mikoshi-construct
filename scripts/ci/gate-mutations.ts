import type { Graph } from './layers.js'
import type { Mutant, MutantGenerator } from './mutants/generate.js'
import type { MutantResult, MutantTask } from './mutants/run.js'
import type { SurvivingMutant, UncheckedMutant } from './mutants/survivors.js'
import type { TestWeights } from './shard.js'
import { FACTORY_FOLDERS, FACTORY_ROOT } from '../core/factory-paths.js'
import { generatorOf } from '../core/generated-files.js'
import { isTest, reverseGraph } from './layers.js'
import { applied, DROP_BRANCH, DROP_OPTIONAL_GROUP } from './mutants/generate.js'
import { survivorOf } from './mutants/survivors.js'
import { weightOf } from './shard.js'

export const UNCHECKED = 'mutations unchecked'
export const TIME_RAN_OUT = 'the time of the run ended before it was judged'
export const NO_REASON_GIVEN = 'it was not judged and gave no reason'
export const SURVIVED_HEADER = 'mutations survived — no test file that imports the changed code kills them. They hold no merge: the bus records each of them after it.'

export type ChangedCode = ReadonlyMap<string, ReadonlySet<number>>

export interface MutationGateParts {
  changed: ChangedCode
  read: (file: string) => string
  generator: Pick<MutantGenerator, 'mutantsOf'>
  testsOf: (file: string) => readonly string[]
  weights: TestWeights
  run: (tasks: readonly MutantTask[]) => Promise<MutantResult[]>
}

export interface MutationReading {
  judged: number
  survivors: SurvivingMutant[]
  unchecked: UncheckedMutant[]
  lines: string[]
}

interface Candidate { file: string, mutant: Mutant, tests: readonly string[] }
interface Judged { candidate: Candidate, result: MutantResult }

const MUTATED_CODE = new RegExp(`^(?:${FACTORY_ROOT}|src)/.+\\.[cm]?[jt]s$`)
const DECLARATIONS_ONLY = /\.d\.[cm]?ts$/
const CODE_RANK = 0
const REGEX_RANK = 1
const SHOWN_CHARACTERS = 80
const REGEX_LOSSES: Readonly<Record<string, string>> = { [DROP_BRANCH]: 'the branches', [DROP_OPTIONAL_GROUP]: 'the optional groups' }

export function isMutated(file: string): boolean {
  return MUTATED_CODE.test(file) && !DECLARATIONS_ONLY.test(file) && !isTest(file) && !file.startsWith(`${FACTORY_FOLDERS.tests[0]}/`) && generatorOf(file) === null
}

export function testsOfChange(graph: Graph): MutationGateParts['testsOf'] {
  const importers = reverseGraph(graph)
  return file => [...new Set(importers.get(file))].filter(isTest).sort()
}

function clipped(text: string): string {
  const line = text.replaceAll(/\s+/g, ' ').trim()
  return line.length > SHOWN_CHARACTERS ? `${line.slice(0, SHOWN_CHARACTERS)}…` : line
}

function placeOf({ file, mutant }: Candidate): string {
  return `${file}:${mutant.line} ${mutant.operator}`
}

function gapOf({ file, mutant }: Candidate): string {
  return `${file}:${mutant.gap.start}-${mutant.gap.end}`
}

function lossesOf(candidates: readonly Candidate[]): string {
  const regex = Object.entries(REGEX_LOSSES).flatMap(([operator, name]) => {
    const lost = candidates.filter(({ mutant }) => mutant.operator === operator).map(({ mutant }) => clipped(mutant.was.replace(/^\||\|$/, '')))
    return lost.length === 0 ? [] : [`${name} ${lost.join(' ¦ ')}`]
  })
  const code = candidates.filter(({ mutant }) => REGEX_LOSSES[mutant.operator] === undefined).map(({ mutant }) => `${mutant.operator} (${clipped(mutant.was)} → ${clipped(mutant.text)})`)
  return [...(regex.length === 0 ? [] : [`the regular expression without ${regex.join(' and ')}`]), ...code].join('; ')
}

function survivedLines(survived: readonly Candidate[]): string[] {
  const gaps = new Map<string, Candidate[]>()
  for (const candidate of survived)
    gaps.set(gapOf(candidate), [...gaps.get(gapOf(candidate)) ?? [], candidate])
  return [...gaps.values()].map(gap => `survived: ${gap[0]!.file}:${Math.min(...gap.map(({ mutant }) => mutant.line))} ${lossesOf(gap)}`)
}

function rankOf({ mutant }: Candidate): number {
  return mutant.kind === 'code' ? CODE_RANK : REGEX_RANK
}

function generated(parts: MutationGateParts): Candidate[] {
  const candidates = [...parts.changed].flatMap(([file, lines]) => {
    const tests = parts.testsOf(file)
    return parts.generator.mutantsOf(parts.read(file), lines).map((mutant): Candidate => ({ file, mutant, tests }))
  })
  return candidates.sort((a, b) => rankOf(a) - rankOf(b))
}

function taskOf(candidate: Candidate, parts: MutationGateParts): MutantTask {
  const { file, mutant, tests } = candidate
  return { file, code: applied(parts.read(file), mutant), gap: gapOf(candidate), rank: rankOf(candidate), cost: tests.reduce((sum, test) => sum + weightOf(test, parts.weights), 0), screen: [], confirm: tests }
}

function reasonOf({ why }: MutantResult): string {
  if (why === null)
    return TIME_RAN_OUT
  return why === '' ? NO_REASON_GIVEN : why
}

export async function mutationGate(parts: MutationGateParts): Promise<MutationReading> {
  const candidates = generated(parts)
  const results = await parts.run(candidates.map(candidate => taskOf(candidate, parts)))
  const judged = candidates.map((candidate, at): Judged => ({ candidate, result: results[at]! }))
  const survived = judged.filter(({ result }) => result.outcome === 'survived').map(({ candidate }) => candidate)
  const unchecked = judged.filter(({ result }) => result.outcome === 'unchecked')
  const leftOf = ({ file, mutant }: Candidate): SurvivingMutant => survivorOf(file, parts.read(file), mutant)
  return {
    judged: judged.length - unchecked.length,
    survivors: survived.map(leftOf),
    unchecked: unchecked.map(({ candidate, result }) => ({ ...leftOf(candidate), reason: reasonOf(result) })),
    lines: [
      ...(survived.length === 0 ? [] : [SURVIVED_HEADER, ...survivedLines(survived)]),
      ...(unchecked.length === 0 ? [] : [`${UNCHECKED}: ${unchecked.length}`, ...unchecked.map(({ candidate, result }) => `${placeOf(candidate)}${result.why === null ? '' : ` — ${result.why}`}`)]),
    ],
  }
}
