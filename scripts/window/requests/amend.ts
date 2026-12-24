import type { CardBusEvent } from '../../core/card-reads.js'
import type { WitnessQuery } from '../../quality/witness-records.js'
import type { ArchivedCardEvents, RequestContext, RequestExecutor, WindowRequestBus } from './context.js'
import type { AdmitResult, AmendedStop, AmendFlags, CardAdmissionsPort, CardEventPort } from './reach.js'
import type { Executed, RequestPayload } from './request.js'
import type { CarriedTouches } from './widened-touches.js'
import { existsSync } from 'node:fs'
import path from 'node:path'
import * as prs from '../../core/pr-readings.js'
import { cardHeadOf } from '../../ports/witnesses.js'
import { withWitnessRecords, witnessRecordsOf } from '../../quality/witness-records.js'
import { ADD, answerToResumeAfterAmend, appendCardEvent, bodyNotFoldedYet, BusDecisions, CARD_ADMITTED, CARD_VERIFIED, cardBodyText, cardIdOf, CLOSED_CARD, correctionText, DROPPED_CARD, INTAKE_ACTOR_PREFIX, JOURNAL_MERGE, laid, launchWaitsOf, layLanes, MERGE_DONE, MERGED_CARD, PR_CLOSED, queueAgainOn, REMOVE, repositoryLanes, runAmend, SCOPE_WIDENED, STOPPED_CARD } from './reach.js'
import { messageOf, text } from './request.js'
import { carriedTouches, createsNoLongerCarried } from './widened-touches.js'

const HELD_WITHOUT_STATE = 'held'
const MERGED_PR = 'merged'
const REVIVABLE: ReadonlySet<string | null | undefined> = new Set([STOPPED_CARD, CLOSED_CARD, DROPPED_CARD])

function heldCardStates(context: RequestContext): Map<number, string | null> {
  const held = new Map<number, string | null>(context.cards.cardsWithAState())
  for (const card of context.port.cardIdsInEvents(context.db)) {
    if (!held.has(card))
      held.set(card, null)
  }
  return held
}

function newestIntakeAdmission(events: readonly CardBusEvent[]): CardBusEvent | null {
  return events.filter(row => typeof row.data?.card === 'string').at(0) ?? null
}

function liveIntakeAdmission({ port, db }: RequestContext, cardId: number): CardBusEvent | null {
  return newestIntakeAdmission(port.events(db, { types: [CARD_ADMITTED], card: cardId, actorPrefix: INTAKE_ACTOR_PREFIX, present: ['bodySha'], newestFirst: true }))
}

function archivedIntakeAdmission(archived: ArchivedCardEvents | null): CardBusEvent | null {
  const admissions = archived?.events.filter(row => row.type === CARD_ADMITTED && row.actor?.startsWith(INTAKE_ACTOR_PREFIX) === true && typeof row.data?.bodySha === 'string') ?? []
  return newestIntakeAdmission(admissions.reverse())
}

function latestAdmissionOf(context: RequestContext, archived: ArchivedCardEvents | null): CardAdmissionsPort {
  const { port, db } = context
  const beforeTheArchive = archivedIntakeAdmission(archived)
  const witnessEvents = (query: WitnessQuery): CardBusEvent[] => [...(archived?.events.filter(row => query.types.includes(row.type) && row.card_id === query.card) ?? []), ...port.events(db, query)]
  return (cardId) => {
    const live = liveIntakeAdmission(context, cardId)
    const row = beforeTheArchive !== null && (live === null || live.id <= beforeTheArchive.id) ? beforeTheArchive : live
    if (row === null)
      return null
    const { card, bodySha, confirmation, source } = row.data as { card: string, bodySha: unknown, confirmation: unknown, source: unknown }
    const body = row === beforeTheArchive ? text(row.data?.text) : cardBodyText(db, cardId)
    const admission = { card, bodySha, ts: row.ts, confirmation, source, event: row.id }
    return withWitnessRecords(body === null ? admission : { ...admission, text: body }, witnessRecordsOf(witnessEvents, cardId))
  }
}

function textList(value: unknown): string[] | undefined {
  return Array.isArray(value) ? value.filter(entry => typeof entry === 'string') : undefined
}

function amendFlagsOf(payload: RequestPayload): AmendFlags {
  const flags = { touches: text(payload.touches), depends: text(payload.depends), ownerWords: typeof payload.owner_words === 'string' ? payload.owner_words : null, addWitnesses: textList(payload.add_witness), removeWitnesses: textList(payload.remove_witness), priority: text(payload.priority), clearUnclear: textList(payload.clear_unclear), revive: payload.revive === true ? true : undefined }
  return Object.fromEntries(Object.entries(flags).filter(([, value]) => value !== null && value !== undefined))
}

interface AmendedPaths extends CarriedTouches {
  creates: string | undefined
}

function pathsIn(widenings: readonly CardBusEvent[]): string[] {
  return widenings.flatMap(row => textList(row.data?.paths) ?? [])
}

function createsFlagOf(repository: string, carried: readonly string[], dropped: readonly string[]): string | undefined {
  const created = carried.filter(file => !existsSync(path.join(repository, file)))
  const edits = [...dropped.map(file => `${REMOVE}${file}`), ...created.map(file => `${ADD}${file}`)]
  return edits.length === 0 ? undefined : edits.join(',')
}

function amendedPaths(context: RequestContext, cardId: number, flags: AmendFlags): AmendedPaths {
  const replaced = context.cards.admittedBodyOf(cardId)
  if (replaced === null || Object.keys(flags).length === 0)
    return { touches: flags.touches, creates: undefined, carried: [], narrowed: [] }
  const widenings = context.port.events(context.db, { types: [SCOPE_WIDENED], card: cardId })
  const onTheReplaced = flags.revive === true ? [] : widenings.filter(row => row.data?.admission === replaced.admission_event_id)
  const carriedOver = carriedTouches(pathsIn(onTheReplaced), textList(replaced.touches) ?? [], flags.touches)
  const dropped = createsNoLongerCarried(pathsIn(widenings), textList(replaced.creates) ?? [], flags.touches)
  return { ...carriedOver, creates: createsFlagOf(context.repository, carriedOver.carried, dropped) }
}

function withAmendedPaths(flags: AmendFlags, { touches, creates }: AmendedPaths): AmendFlags {
  return { ...flags, ...(touches === undefined ? {} : { touches }), ...(creates === undefined ? {} : { creates }) }
}

function withCarriedNamed(answered: Executed, { carried, narrowed }: CarriedTouches): Executed {
  if (!answered.done)
    return answered
  const named = [
    ...(carried.length === 0 ? [] : [`carried over the widened ${carried.join(', ')}`]),
    ...(narrowed.length === 0 ? [] : [`no longer widened to ${narrowed.join(', ')}`]),
  ]
  return { ...answered, why: [answered.why, ...named].join('; ') }
}

function mergedPrOf(context: RequestContext, cardId: number, archived: ArchivedCardEvents | null): number | null {
  const merged = prs.ofCard(context.db, cardId).find(row => row.state === MERGED_PR)
  return merged?.pr ?? archived?.events.find(row => row.type === MERGE_DONE || (row.type === PR_CLOSED && row.data?.merged === true))?.pr ?? null
}

function deliveredBy(context: RequestContext, cardId: number, archived: ArchivedCardEvents | null): string | null {
  const { port, db } = context
  const merged = mergedPrOf(context, cardId, archived)
  if (merged !== null)
    return `its PR #${merged} is merged`
  const verified = [...(archived?.events.filter(row => row.type === CARD_VERIFIED) ?? []), ...port.events(db, { types: [CARD_VERIFIED], card: cardId })]
  const shared = verified.find(row => typeof row.data?.sharedBy === 'string')
  if (shared !== undefined)
    return `merged PR #${shared.pr} delivered it`
  return port.latest(db, { types: [JOURNAL_MERGE], card: cardId, legacy: true }) === null ? null : 'the journal holds its merge'
}

function archivedCardToRevive(context: RequestContext, cardId: number): ArchivedCardEvents | null {
  return (context.heldCard(cardId)?.state ?? null) === null ? context.port.archivedCardOf(context.db, cardId) : null
}

function reviveRefusal(context: RequestContext, cardId: number, stop: AmendedStop | undefined, archived: ArchivedCardEvents | null): string | null {
  const state = archived?.state ?? context.heldCard(cardId)?.state
  const delivered = state === MERGED_CARD ? 'it is merged' : deliveredBy(context, cardId, archived)
  if (delivered !== null)
    return `#${cardId} is not revived: ${delivered}, and delivered work is not started again; new work takes a new card`
  if (!REVIVABLE.has(state))
    return `#${cardId} is not revived: it is ${state ?? 'without a state'}, and --revive takes only a card that is ${[...REVIVABLE].join(', ')}`
  return stop === undefined ? null : `#${cardId} is not revived: its stop ${stop.id} waits for the owner's answer, and that answer puts it back to work`
}

function amendAnswer(cardId: number, result: AdmitResult, lane: string | null): Executed {
  if (result.status === 'admitted' && result.source === 'revive')
    return { done: true, why: `#${cardId} revived: queued again under its own number, in ${lane ?? 'the lane the mode lays'}` }
  if (result.status === 'admitted' || result.status === 'alreadyAdmitted')
    return { done: true, why: `#${cardId} ${result.status === 'admitted' ? 'amended' : 'already holds this body'}, in ${lane ?? 'the lane the mode lays'}` }
  if (result.status === 'refused')
    return { done: false, why: result.why }
  if (result.status === 'invalidTestPattern' || result.status === 'sharedCodeMask')
    return { done: false, why: `#${cardId}: ${result.reasons.join('; ')}` }
  if (result.status === 'ownerWait')
    return { done: false, why: `#${cardId}: a weaker witness waits for the owner: ${result.actions.join('; ')}` }
  if (result.status === 'awaiting')
    return { done: false, why: `#${cardId}: the amend changes what intake corrects, and nothing was admitted: ${result.card.corrections.map(correctionText).join('; ')}; ask again with --auto-confirm once they are read` }
  return { done: false, why: `#${cardId}: the amend ended ${result.status}; nothing was admitted` }
}

function amendEvents(context: RequestContext, bus: WindowRequestBus, request: number, narrows: boolean): CardEventPort {
  const actor = `${INTAKE_ACTOR_PREFIX}request-${request}`
  return asked => bus.inTransaction(context.db, () => {
    const event = narrows && asked.type === CARD_ADMITTED ? { ...asked, ts: context.now(), dedupeKey: `${asked.dedupeKey}:request-${request}` } : asked
    if (event.type !== CARD_ADMITTED) {
      appendCardEvent(bus, context.db, actor, event)
      return
    }
    appendCardEvent(bus, context.db, actor, laid(context.db, event))
    layLanes(bus.launch.launches(context.db), repositoryLanes(context.repository)(), event.ts, actor, event.cardId)
  })
}

function resumeAfterAmend(context: RequestContext, request: number, cardId: number, stop: AmendedStop, payload: RequestPayload): string {
  const task = answerToResumeAfterAmend(context.port, context.db, cardId, stop, text(payload.touches))
  try {
    if (typeof task !== 'string')
      context.port.inTransaction(context.db, () => queueAgainOn(context.holds(), context.now(), task, request, `request-${request}`))
    return typeof task === 'string' ? task : `the stop ${stop.id} is settled: its answer ${task.task_key} queued again`
  }
  catch (error) {
    return `the stop ${stop.id} is settled but its answer stays: ${messageOf(error)}; card #${cardId} waits for the window's takeover`
  }
}

export const execute: RequestExecutor = (context, request, payload) => {
  const { db, bus } = context
  const cardId = cardIdOf(payload.card)
  if (cardId === null)
    return { done: false, why: 'amend names no card' }
  if (bus === null)
    return { done: false, why: `#${cardId}: this request runner was composed without the bus contract; amend runs only under bus:run` }
  if (bodyNotFoldedYet(bus, db, cardId))
    return { done: false, why: `#${cardId}: the bus has not folded its latest body yet; ask again on the next tick` }
  const lane = context.cards.bodyLineOf(cardId)?.lane ?? null
  const stop = context.openOwnerStop(cardId)
  const archived = payload.revive === true ? archivedCardToRevive(context, cardId) : null
  const unrevivable = payload.revive === true ? reviveRefusal(context, cardId, stop, archived) : null
  if (unrevivable !== null)
    return { done: false, why: unrevivable }
  const cardStates = (): Map<string, string> => new Map([...heldCardStates(context)].map(([card, state]) => [String(card), state ?? HELD_WITHOUT_STATE]))
  const flags = amendFlagsOf(payload)
  const paths = amendedPaths(context, cardId, flags)
  const result = runAmend({ card: `#${cardId}`, flags: withAmendedPaths(flags, paths), dir: context.repository, dryRun: false, autoConfirm: payload.auto_confirm === true, events: amendEvents(context, bus, request, paths.narrowed.length > 0), admissions: Object.assign(latestAdmissionOf(context, archived), { archivedCards: () => bus.launch.archivedInState(db), baseWitnesses: bus.baseWitnesses, closedPaths: bus.closedPaths }), decisions: new BusDecisions(db), cardStates, cardWaits: launchWaitsOf(bus.launch.launches(db), context.repository), cardHead: cardHeadOf(context.repository, { prHead: card => prs.ofCard(db, card).filter(row => row.state === 'open').at(-1)?.head ?? null, body: card => cardBodyText(db, card) }) }, context.clock)
  const answered = withCarriedNamed(amendAnswer(cardId, result, lane), paths)
  return stop === undefined || result.status !== 'admitted' ? answered : { done: true, why: `${answered.why}; ${resumeAfterAmend(context, request, cardId, stop, payload)}` }
}
