import type { WitnessExpectation, WitnessField } from '../../src/card/witness-fields.js'
import type { CardBodyRepository, CardWitnessReads } from '../core/repositories/card-body-repository.js'
import type { CardWitnesses } from '../policy/witness-denial.js'
import type { CardFields } from './card-contract.js'
import { RUNS_PREFIX, runsOf, WITNESSES_HEADING } from '../../src/card/grammar.js'
import { textSha } from '../../src/card/text-sha.js'
import { parseWitnessList, runsFieldLine, witnessesOf, witnessFieldRefusals, witnessFieldsOf } from '../../src/card/witness-fields.js'
import { withoutWitnessKind } from '../../src/commands/intake/draft.js'
import { WITNESS_FIELDS_BACKFILLED } from '../core/events/events.js'
import { cardWitnessesOf } from '../policy/witness-denial.js'

const BACKFILL_ACTOR = 'worker:witness-backfill:by-hand'
const NAMED_TEST = /^(.*\bvitest\b.*) -t '([^']+)'$/
const BACKTICKED = /`[^`]*`/g
const WHITESPACE_RUN = /\s+/g
const RUNS_SEPARATOR = ','

export type BackfillReads = Pick<CardWitnessReads, 'witnessFieldsBackfill'>
export type BackfillRepository = BackfillReads & Pick<CardBodyRepository, 'texts' | 'append'>
export type WitnessReads = Pick<CardWitnessReads, 'witnessesOn'>

export interface CardWitnessFields {
  witnesses: WitnessField[]
  runs: string[]
}

export interface WitnessRecordOnHead {
  verdict: string
  detail: string
}

export interface WitnessTable extends CardWitnessFields {
  record: WitnessRecordOnHead | null
}

export interface BackfilledCard extends CardWitnessFields {
  source: string
}

export interface UnparsedLine {
  card: number
  line: string
}

export interface WitnessFieldsBackfill {
  cards: Record<string, BackfilledCard>
  unparsed: UnparsedLine[]
}

type JudgedWitness = CardWitnesses['acceptance'][number]

function proseSource(text: string): string {
  return textSha(JSON.stringify([witnessesOf(text), runsOf(text)]))
}

function provesOf(criterion: string): string {
  const wording = withoutWitnessKind(criterion)
  const withoutCommand = wording.replace(BACKTICKED, ' ').replace(WHITESPACE_RUN, ' ').trim()
  return withoutCommand === '' ? wording : withoutCommand
}

function fieldOf(witness: JudgedWitness, index: number, base: WitnessExpectation): WitnessField {
  const named = NAMED_TEST.exec(witness.command)
  return { id: `W${index + 1}`, run: named?.[1] ?? witness.command, test: named?.[2] ?? null, head: 'pass', base, proves: provesOf(witness.criterion) }
}

function fieldsOf(judged: CardWitnesses): { witness: JudgedWitness, field: WitnessField }[] {
  const expected: [JudgedWitness, WitnessExpectation][] = [
    ...judged.acceptance.map((witness): [JudgedWitness, WitnessExpectation] => [witness, 'fail']),
    ...judged.invariants.map((witness): [JudgedWitness, WitnessExpectation] => [witness, 'pass']),
  ]
  return expected.map(([witness, base], index) => ({ witness, field: fieldOf(witness, index, base) }))
}

function isRunsLine(line: string): boolean {
  return line.startsWith(RUNS_PREFIX)
}

function entriesOfRunsLine(line: string): string[] {
  return line.slice(RUNS_PREFIX.length).split(RUNS_SEPARATOR).map(entry => entry.trim()).filter(entry => entry !== '')
}

function unparsedRuns(text: string, runs: readonly string[]): string[] {
  return text.split('\n').map(line => line.trim()).filter(isRunsLine).filter(line =>
    entriesOfRunsLine(line).some(entry => !runs.includes(entry) || witnessFieldRefusals(runsFieldLine([entry])).length > 0),
  )
}

function holdsProseWitnesses(text: string): boolean {
  return witnessFieldsOf(text) === null && text.split('\n').some(line => line.trim() === WITNESSES_HEADING)
}

function unparsedLinesOf(text: string, parts: { witness: JudgedWitness, field: WitnessField }[], runs: readonly string[]): string[] {
  const items = witnessesOf(text)
  if (items.length === 0)
    return [WITNESSES_HEADING]
  const judged = new Set(parts.map(part => part.witness.criterion))
  const refused = parts.filter(part => parseWitnessList([part.field]).kind === 'refused').map(part => part.witness.criterion)
  return [...new Set([...items.filter(item => !judged.has(item)), ...refused, ...unparsedRuns(text, runs)])]
}

export function witnessFieldsBackfillOf(rows: readonly { card: number, text: string }[]): WitnessFieldsBackfill {
  const backfill: WitnessFieldsBackfill = { cards: {}, unparsed: [] }
  for (const { card, text } of rows.filter(row => holdsProseWitnesses(row.text))) {
    const parts = fieldsOf(cardWitnessesOf(text))
    const runs = runsOf(text)
    const unparsed = unparsedLinesOf(text, parts, runs)
    if (unparsed.length > 0)
      backfill.unparsed.push(...unparsed.map(line => ({ card, line })))
    else
      backfill.cards[String(card)] = { source: proseSource(text), witnesses: parts.map(part => part.field), runs }
  }
  return backfill
}

export function recordedWitnessFieldsBackfill(repository: BackfillReads): WitnessFieldsBackfill | null {
  return repository.witnessFieldsBackfill() as WitnessFieldsBackfill | null
}

export function backfillWitnessFields(repository: BackfillRepository, ts: string): { recorded: boolean, backfill: WitnessFieldsBackfill } {
  const recorded = recordedWitnessFieldsBackfill(repository)
  if (recorded !== null)
    return { recorded: false, backfill: recorded }
  const backfill = witnessFieldsBackfillOf(repository.texts())
  repository.append({ ts, type: WITNESS_FIELDS_BACKFILLED, actor: BACKFILL_ACTOR, cardId: null, pr: null, head: null, dedupeKey: WITNESS_FIELDS_BACKFILLED, payload: { ...backfill }, legacy: false })
  return { recorded: true, backfill }
}

export function witnessFieldsOfCard(card: Pick<CardFields, 'id' | 'witnessFields' | 'runs' | 'text'>, backfill: WitnessFieldsBackfill | null): CardWitnessFields | null {
  if (card.witnessFields.length > 0)
    return { witnesses: card.witnessFields, runs: card.runs }
  const entry = backfill?.cards[String(card.id)]
  return entry?.source === proseSource(card.text) ? entry : null
}

export type HeadOfPr = (pr: number) => string | null

function witnessRecordOnHead(repository: WitnessReads, pr: number | null, headOf: HeadOfPr): WitnessRecordOnHead | null {
  const head = pr === null ? null : headOf(pr)
  const record = pr === null || head === null ? undefined : repository.witnessesOn(pr, head).at(-1)
  return record === undefined ? null : { verdict: record.data?.verdict ?? null, detail: record.data?.detail ?? null } as WitnessRecordOnHead
}

export function witnessTableOf(repository: WitnessReads, card: CardFields | null, pr: number | null, headOf: HeadOfPr, backfill: WitnessFieldsBackfill | null): WitnessTable | null {
  const fields = card === null ? null : witnessFieldsOfCard(card, backfill)
  return fields === null ? null : { ...fields, record: witnessRecordOnHead(repository, pr, headOf) }
}
