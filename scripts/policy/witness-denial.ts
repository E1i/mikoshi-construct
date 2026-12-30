import type { CardEventRules, WitnessRecordRules } from '../core/decisions/rule-reads.js'
import type { BusEventDraft } from '../core/ports/bus-contract.js'
import type { Witness } from '../ports/witnesses.js'
import { isChangeWitness, judgedFieldWitnessesOf, witnessesOf } from '../../src/card/witness-fields.js'
import { CARD_ADMITTED, POLICY_DENIED, WITNESS_RECORDED } from '../core/events/events.js'
import { createdPaths } from './touch-scope.js'

export const WITNESS_REASON = 'witness'
export const ABSORBED_CLOSE = 'close-absorbed'
export const WITNESS_RUN_ASKED = 'the witness node is asked to run them on that head, so close again once they are green'
export const GREEN = 'green'
export const RED = 'red'
export const UNCHECKED = 'unchecked'

const CREATES_LINE = /^creates:(.*)$/m
const BACKTICKED = /`([^`]+)`/g
const EXITS_ONE_ON_HEAD_ZERO_ON_BASE = /\bexits 1 on (?:the )?head,? and (?:exits )?0 on (?:the )?(?:base|main)\b/i
const NEGATION = /^!\s+/

export type WitnessVerdict = typeof GREEN | typeof RED | typeof UNCHECKED

const STORED_VERDICTS: ReadonlySet<unknown> = new Set([GREEN, RED, UNCHECKED])

function storedVerdict(stored: unknown): WitnessVerdict {
  return STORED_VERDICTS.has(stored) ? stored as WitnessVerdict : RED
}

export interface CardWitnesses {
  acceptance: Witness[]
  invariants: Witness[]
}

export interface WitnessSubject extends CardWitnesses {
  cardId: number
  cardBody: string
  creates: string[]
}

export function cardCreatesOf(body: string): string[] {
  return createdPaths((CREATES_LINE.exec(body)?.[1] ?? '').split(',').map(entry => entry.trim()).filter(entry => entry !== ''))
}

export interface WitnessRecord {
  verdict: WitnessVerdict
  base: string
  detail: string
}

function commandsOf(item: string): string[] {
  return [...item.matchAll(BACKTICKED)].map(match => match[1]!.trim()).filter(command => command !== '')
}

function failsOnHeadPassesOnBase(item: string): boolean {
  return EXITS_ONE_ON_HEAD_ZERO_ON_BASE.test(item.replace(BACKTICKED, ''))
}

function negated(commands: readonly string[]): string {
  const [only] = commands
  if (commands.length === 1 && NEGATION.test(only!))
    return only!.replace(NEGATION, '')
  return commands.length === 1 ? `! ${only!}` : `! { ${commands.join(' && ')}; }`
}

export function cardWitnessesOf(body: string): CardWitnesses {
  const judged = judgedFieldWitnessesOf(body)
  if (judged !== null)
    return judged
  const items = witnessesOf(body).filter(item => commandsOf(item).length > 0)
  const byExit = items.filter(failsOnHeadPassesOnBase)
  const rest = items.filter(item => !byExit.includes(item))
  return {
    acceptance: [
      ...rest.filter(isChangeWitness).map(item => ({ criterion: item, command: commandsOf(item).join(' && ') })),
      ...byExit.map(item => ({ criterion: item, command: negated(commandsOf(item)) })),
    ],
    invariants: rest.filter(item => !isChangeWitness(item)).flatMap(item => commandsOf(item).map(command => ({ criterion: item, command }))),
  }
}

function latestAdmissionWithText(reads: CardEventRules, cardId: number): { bodySha: string, text: string } | null {
  for (const { data } of reads.ofCard(cardId, { types: [CARD_ADMITTED], newestFirst: true })) {
    if (typeof data?.bodySha === 'string' && typeof data.text === 'string')
      return { bodySha: data.bodySha, text: data.text }
  }
  return null
}

export function witnessSubjectOf(reads: CardEventRules, cardId: number): WitnessSubject | null {
  const admission = latestAdmissionWithText(reads, cardId)
  if (admission === null)
    return null
  const witnesses = cardWitnessesOf(admission.text)
  return witnesses.acceptance.length + witnesses.invariants.length === 0 ? null : { cardId, cardBody: admission.bodySha, creates: cardCreatesOf(admission.text), ...witnesses }
}

export function cardWitnessRunsOf(reads: CardEventRules, cardId: number): string[] {
  const subject = witnessSubjectOf(reads, cardId)
  return subject === null ? [] : [...subject.acceptance, ...subject.invariants].map(witness => witness.command)
}

export interface WitnessDenial {
  detail: string
  base: string | null
}

export function witnessRecordOf(reads: CardEventRules, cardId: number, head: string, base: string | null, cardBody: string): WitnessRecord | null {
  const payload = reads.ofCard(cardId, { types: [WITNESS_RECORDED], head, newestFirst: true })
    .map(row => row.data ?? {})
    .find(data => data.cardBody === cardBody && (base === null || data.base === base))
  if (payload === undefined)
    return null
  return { verdict: storedVerdict(payload.verdict), base: String(payload.base ?? ''), detail: String(payload.detail ?? '') }
}

function recordDenial(reads: CardEventRules, subject: WitnessSubject, head: string, base: string | null): WitnessDenial | null {
  const record = witnessRecordOf(reads, subject.cardId, head, base, subject.cardBody)
  const where = base === null ? '' : ` on the base ${base}`
  if (record === null)
    return { detail: `no ${WITNESS_RECORDED} for card #${subject.cardId} at head ${head}${where} under card body ${subject.cardBody}: the witness node has not run every card witness red on the base and green on this head`, base }
  if (record.verdict === UNCHECKED)
    return { detail: `the ${WITNESS_RECORDED} for card #${subject.cardId} at head ${head} on the base ${record.base} under card body ${subject.cardBody} could not check, so nothing passed: ${record.detail}`, base }
  if (record.verdict !== GREEN)
    return { detail: `the ${WITNESS_RECORDED} for card #${subject.cardId} at head ${head} on the base ${record.base} under card body ${subject.cardBody} is red: ${record.detail}`, base }
  return null
}

function noHeld(cardId: number, what: 'head' | 'base'): WitnessDenial {
  return { detail: `card #${cardId} declares witnesses and the task names no ${what} to hold a witness record for`, base: null }
}

export function witnessDenial(reads: CardEventRules, cardId: number, head: string | null, base: string | null): WitnessDenial | null {
  const subject = witnessSubjectOf(reads, cardId)
  if (subject === null)
    return null
  if (head === null)
    return noHeld(cardId, 'head')
  if (base === null)
    return noHeld(cardId, 'base')
  return recordDenial(reads, subject, head, base)
}

export function closeWitnessDenial(reads: WitnessRecordRules, cardId: number, pr: number | null, head: string | null, absorbed = false): WitnessDenial | null {
  const subject = witnessSubjectOf(reads, cardId)
  if (subject === null)
    return null
  if (head === null)
    return noHeld(cardId, 'head')
  const merge = pr === null ? null : reads.mergeRecordOf(pr)
  if (typeof merge?.witnessBase === 'string')
    return recordDenial(reads, subject, head, merge.witnessBase)
  return merge === null || absorbed ? recordDenial(reads, subject, head, null) : null
}

export interface AbsorbedDenial extends WitnessDenial {
  head: string | null
  unrun: boolean
}

export function absorbedWitnessDenial(reads: WitnessRecordRules, cardId: number, pr: number, head: string | null): AbsorbedDenial | null {
  const denial = closeWitnessDenial(reads, cardId, pr, head, true)
  const subject = witnessSubjectOf(reads, cardId)
  if (denial === null || subject === null)
    return null
  return { ...denial, head, unrun: head !== null && witnessRecordOf(reads, cardId, head, denial.base, subject.cardBody) === null }
}

export function witnessRunAsk(ts: string, cardId: number, pr: number, { head, base, detail, unrun }: AbsorbedDenial): BusEventDraft | null {
  if (!unrun)
    return null
  return { ts, type: POLICY_DENIED, actor: 'policy', cardId, pr, head, dedupeKey: `${POLICY_DENIED}:${ABSORBED_CLOSE}:${cardId}:${pr}:${head}:${base ?? 'any-base'}`, payload: { command: ABSORBED_CLOSE, kind: 'technical', reason: WITNESS_REASON, detail, ...(base === null ? {} : { base }) }, legacy: false }
}
