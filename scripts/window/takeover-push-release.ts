import type { DatabaseSync } from 'node:sqlite'
import type { HoldBus, StoredEvent } from './requests/reach.js'
import { answersWithdrawnByAClosedHoldOn, CARD_HELD, CARD_RELEASED, holdLayersOn, PR_OBSERVED, QUEUE_ACTOR, queueAgainOn } from './requests/reach.js'

export const TAKEOVER_PUSH = 'takeover-push'

export type PushFold = (db: DatabaseSync, event: StoredEvent) => void

export interface HeldSlice {
  id: number
  head: string | null
  fields: { readonly request?: unknown }
}

export interface CardSlices {
  slice: ((type: typeof CARD_HELD, fields: readonly 'request'[]) => HeldSlice[]) & ((type: typeof PR_OBSERVED, fields: readonly never[]) => HeldSlice[])
}

export interface HoldReader {
  where: (filter: { card: number, from?: number }) => CardSlices
}

export type HoldReaderOf = (db: DatabaseSync) => HoldReader

export type HoldBusOf = (db: DatabaseSync) => HoldBus

function headBefore(read: HoldReader, cardId: number, before: number): string | null {
  return read.where({ card: cardId }).slice(PR_OBSERVED, []).filter(seen => seen.id < before && seen.head !== null).at(-1)?.head ?? null
}

function takeoverHold(read: HoldReader, cardId: number, heldId: number): HeldSlice | undefined {
  return read.where({ card: cardId, from: heldId }).slice(CARD_HELD, ['request']).find(held => held.id === heldId)
}

function takeoverIsTheLatestHold(holds: HoldBus, cardId: number): number | null {
  const { owner, takeover } = holdLayersOn(holds, cardId)
  if (takeover === null || (owner !== null && owner.id > takeover.id))
    return null
  return takeover.id
}

export function releaseTakeoverOnPush(holds: HoldBus, read: HoldReader, event: StoredEvent): string[] {
  if (event.card_id === null || event.head === null)
    return []
  const cardId = Number(event.card_id)
  const heldId = takeoverIsTheLatestHold(holds, cardId)
  if (heldId === null || event.id <= heldId)
    return []
  const hold = takeoverHold(read, cardId, heldId)
  if (hold === undefined || event.head === (hold.head ?? headBefore(read, cardId, heldId)))
    return []
  const request = typeof hold.fields.request === 'number' ? hold.fields.request : null
  const opened = holdLayersOn(holds, cardId).opened
  const dedupeKey = `${CARD_RELEASED}:${TAKEOVER_PUSH}-${heldId}`
  const released = holds.append({ ts: event.ts, type: CARD_RELEASED, actor: QUEUE_ACTOR, cardId, pr: event.pr, head: event.head, dedupeKey, payload: { ...(request === null ? {} : { request }), reason: `takeover pushed ${event.head}`, takeover: true }, legacy: false })
  if (!released)
    return []
  const withdrawn = answersWithdrawnByAClosedHoldOn(holds, cardId, opened)
  withdrawn.forEach(task => queueAgainOn(holds, event.ts, task, request, `${TAKEOVER_PUSH}-${heldId}`))
  return withdrawn.map(task => task.task_key)
}

function releasingAfter(fold: PushFold | undefined, readerOf: HoldReaderOf, holdsOf: HoldBusOf): PushFold {
  return (db, event) => {
    fold?.(db, event)
    releaseTakeoverOnPush(holdsOf(db), readerOf(db), event)
  }
}

export function releasingTakeoverOnPush<F extends PushFold>(folds: Readonly<Record<string, F>>, pushes: readonly string[], readerOf: HoldReaderOf, holdsOf: HoldBusOf): Record<string, PushFold> {
  return { ...folds, ...Object.fromEntries(pushes.map(type => [type, releasingAfter(folds[type], readerOf, holdsOf)])) }
}
