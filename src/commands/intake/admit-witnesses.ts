import type { DecisionsPort, OwnerWords } from '../../../scripts/policy/decisions/decisions.js'
import type { WitnessExpectation, WitnessField } from '../../card/witness-fields.js'
import type { BaseScope } from './base-scope.js'
import type { LoweredWitness } from './downgrade-answer.js'
import type { DraftCard } from './draft.js'
import type { RepositoryFacts } from './facts.js'
import type { RecordedWitnessVerdict } from './index.js'
import { narrowsTheFilter, sameTestMoved } from '../../card/test-runner.js'
import { renderedWitness, witnessFieldsOf, witnessText } from '../../card/witness-fields.js'
import { checksOnlyCreatedPaths, unfitOnTheBase } from './base-scope.js'
import { deadAtIntake, isChangeWitness } from './check.js'
import { CHOICE_BESIDE } from './downgrade-answer.js'
import { withoutWitnessKind } from './draft.js'

const ANY_FORM_OF_FAILING_ON_MAIN = /(?:\s*[;,—–-])?\s*(?:red|non-zero) on main/i

export function witnessIdIn(admitted: readonly string[], witness: string): string {
  return renderedWitness(witness)?.id ?? `W${admitted.indexOf(witness) + 1}`
}

function witnessCore(witness: string): string {
  return withoutWitnessKind(witness).replace(ANY_FORM_OF_FAILING_ON_MAIN, '').trim()
}

type Outcome = WitnessExpectation | 'any'

interface WitnessFact { command: string, head: Outcome, base: Outcome, fromField?: boolean }

const BACKTICKED_COMMAND = /`([^`]+)`/g
const NEGATED_COMMAND = /^!\s+/
const FAILS_ON_HEAD = /\bexits 1\b(?! on (?:the )?(?:base|main)\b)|\b(?:fails|red) on (?:the )?head\b/i
const PASSES_ON_BASE = /\b(?:exits )?0 on (?:the )?(?:base|main)\b/i

function inverted(outcome: Outcome): Outcome {
  return outcome === 'pass' ? 'fail' : outcome === 'fail' ? 'pass' : outcome
}

function fieldFact(witness: string): WitnessFact | null {
  const field = renderedWitness(witness)
  if (field === null)
    return null
  const command = field.command.replace(NEGATED_COMMAND, '')
  return command === field.command
    ? { command, head: field.head, base: field.base, fromField: true }
    : { command, head: inverted(field.head), base: inverted(field.base), fromField: true }
}

function witnessFact(witness: string): WitnessFact | null {
  const field = fieldFact(witness)
  if (field !== null)
    return field
  const commands = [...witness.matchAll(BACKTICKED_COMMAND)].map(match => match[1]!.trim())
  if (commands.length !== 1)
    return null
  const wording = witness.replace(BACKTICKED_COMMAND, '')
  const head: Outcome = FAILS_ON_HEAD.test(wording) ? 'fail' : 'pass'
  const base: Outcome = isChangeWitness(witness) ? 'fail' : PASSES_ON_BASE.test(wording) ? 'pass' : 'any'
  const command = commands[0]!.replace(NEGATED_COMMAND, '')
  return command === commands[0] ? { command, head, base } : { command, head: inverted(head), base: inverted(base) }
}

function sameFact(left: WitnessFact, right: WitnessFact): boolean {
  return left.command === right.command && left.head === right.head && left.base === right.base
}

function equivalentReplacement(original: WitnessFact, replacement: WitnessFact): boolean {
  return original.head === replacement.head && original.base === replacement.base
    && (original.command === replacement.command || sameTestMoved(original.command, replacement.command))
}

function equivalentFieldReplacement(original: WitnessFact, replacement: WitnessFact): boolean {
  if (original.fromField !== true || replacement.fromField !== true || original.head !== replacement.head)
    return false
  const baseKept = original.base === replacement.base || (original.base === 'pass' && replacement.base === 'fail')
  return baseKept && (original.command === replacement.command || sameTestMoved(original.command, replacement.command) || narrowsTheFilter(original.command, replacement.command))
}

type Equivalence = (original: WitnessFact, replacement: WitnessFact) => boolean

function withoutReplaced(downgrades: readonly string[], previous: readonly string[], next: readonly string[], equivalent: Equivalence): string[] {
  const previousCores = new Set(previous.map(witnessCore))
  const replacements = next.filter(witness => !previousCores.has(witnessCore(witness))).flatMap(witness => witnessFact(witness) ?? [])
  return downgrades.filter((witness) => {
    const fact = witnessFact(witness)
    return fact === null || !replacements.some(replacement => equivalent(fact, replacement))
  })
}

export function unreplacedDowngrades(downgrades: readonly string[], previous: readonly string[], next: readonly string[]): string[] {
  return withoutReplaced(downgrades, previous, next, equivalentReplacement)
}

export function unreplacedFieldDowngrades(downgrades: readonly string[], previous: readonly string[], next: readonly string[]): string[] {
  return withoutReplaced(downgrades, previous, next, equivalentFieldReplacement)
}

export function witnessDowngrades(previous: readonly string[], next: readonly string[]): string[] {
  const acceptanceByCore = new Map(next.map(witness => [witnessCore(witness), isChangeWitness(witness)]))
  const nextFacts = next.flatMap(witness => witnessFact(witness) ?? [])
  return previous.filter((witness) => {
    const acceptance = acceptanceByCore.get(witnessCore(witness))
    if (acceptance !== undefined && !(isChangeWitness(witness) && !acceptance))
      return false
    const fact = witnessFact(witness)
    return fact === null || !nextFacts.some(other => sameFact(fact, other))
  })
}

export function writtenByTheOwner(decisions: DecisionsPort): OwnerWords[] {
  return decisions.inForce().filter(decision => decision.written).map(decision => ({ ...decision, words: decision.words.split(CHOICE_BESIDE)[0]! }))
}

export const WITNESS_TRANSFER_IS_NO_DOWNGRADE = 'перенос свидетеля в другую карту'

export function witnessTransferIsNoDowngrade(decisions: DecisionsPort): boolean {
  return writtenByTheOwner(decisions)
    .some(decision => decision.cards.length === 0 && decision.words.toLowerCase().includes(WITNESS_TRANSFER_IS_NO_DOWNGRADE))
}

export function untransferred(downgrades: readonly string[], previousText: string, held: readonly Pick<WitnessField, 'run' | 'test'>[]): string[] {
  const fields = witnessFieldsOf(previousText) ?? []
  return downgrades.filter((witness) => {
    const field = fields.find(each => witnessText(each) === witness)
    return field === undefined || !held.some(other => other.run === field.run && other.test === field.test)
  })
}

const EXIT_ON_THE_BASE = /^ exits (\d+) on the (?:clean )?base /
const NO_TEST_ON_THE_BASE = /^ matched no test on the base /
const NO_TEST = 'no test'

function baseReadingOf(record: RecordedWitnessVerdict, witness: string): typeof NO_TEST | number | null | undefined {
  if (record.verdict === 'unfit')
    return record.detail.includes(`witness "${witness}" `) ? NO_TEST : undefined
  const opening = ['witness', 'invariant'].map(label => `P7: ${label} "${witness}"`).find(start => record.verdict === 'red' && record.detail.startsWith(start))
  if (opening === undefined)
    return undefined
  const rest = record.detail.slice(opening.length)
  if (NO_TEST_ON_THE_BASE.test(rest))
    return NO_TEST
  const status = EXIT_ON_THE_BASE.exec(rest)?.[1]
  return status === undefined ? null : Number(status)
}

function meets(declared: WitnessExpectation, status: number): boolean {
  if (declared === 'pass')
    return status === 0
  if (declared === 'fail')
    return status !== 0
  return declared === `exit:${status}`
}

export function deadOnTheBase(witness: string, records: readonly RecordedWitnessVerdict[]): boolean {
  const declared = renderedWitness(witness)?.base ?? null
  for (const record of [...records].reverse()) {
    if (record.verdict === 'green')
      return false
    const reading = baseReadingOf(record, witness)
    if (reading !== undefined)
      return reading === NO_TEST || (reading !== null && declared !== null && !meets(declared, reading))
  }
  return false
}

export function withoutDead(downgrades: readonly string[], records: readonly RecordedWitnessVerdict[], admitted: DraftCard | null, repository: RepositoryFacts): string[] {
  return downgrades.filter(witness => !deadOnTheBase(witness, records) && !(admitted !== null && deadAtIntake(admitted, witness, repository)))
}

export const CREATED_PATHS_ARE_THE_CHANGE = 'a witness that checks paths the card itself creates is a witness of the change'

export function createdPathsAreTheChange(decisions: DecisionsPort): boolean {
  return writtenByTheOwner(decisions)
    .some(decision => decision.cards.length === 0 && decision.words.toLowerCase().includes(CREATED_PATHS_ARE_THE_CHANGE))
}

function refinable(fact: WitnessFact, scope: BaseScope): boolean {
  return unfitOnTheBase(fact.command, scope) || (scope.createdAreTheChange && checksOnlyCreatedPaths(fact.command, scope))
}

function redOnMain(fact: WitnessFact, scope: BaseScope): boolean {
  return fact.head === 'pass' && fact.base === 'fail' && !unfitOnTheBase(fact.command, scope)
}

export function withoutRefinements(downgrades: readonly string[], previous: readonly string[], next: readonly string[], scope: BaseScope): string[] {
  const previousCores = new Set(previous.map(witnessCore))
  const strictIds = new Set(next
    .filter(witness => !previousCores.has(witnessCore(witness)))
    .filter((witness) => {
      const fact = witnessFact(witness)
      return fact !== null && redOnMain(fact, scope)
    })
    .map(witness => witnessIdIn(next, witness)))
  return downgrades.filter((witness) => {
    const fact = witnessFact(witness)
    return fact === null || !strictIds.has(witnessIdIn(previous, witness)) || !refinable(fact, scope)
  })
}

export function loweredWitness(witness: string, previous: readonly string[], next: readonly string[], scope: BaseScope): LoweredWitness {
  const [id, core, cores, fact] = [witnessIdIn(previous, witness), witnessCore(witness), previous.map(witnessCore), witnessFact(witness)]
  const weaker = next.find(each => witnessCore(each) === core) ?? next.find(each => !cores.includes(witnessCore(each)) && witnessIdIn(next, each) === id) ?? null
  return { id, old: witness, weaker, unfit: fact !== null && unfitOnTheBase(fact.command, scope) }
}
