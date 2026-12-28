import type { DatabaseSync } from 'node:sqlite'
import type { CardAutomaton } from '../../../ci/card-automaton.js'
import type { EventType } from '../../../core/events/events.js'
import type { BusQueueSource } from '../../../core/ports/bus-contract.js'
import type { NodeCandidates } from '../../../core/repositories/queue-repository.js'
import type { RejectionClass } from './store.js'
import { CARD_MOVED, lastPerCardIn, OWNER_ACTOR, unclosedOwnerWaitCardsIn } from './readings.js'
import { BusFakeStore } from './store.js'

const CARD_DEFERRED: EventType = 'card.deferred'

const FAKE_QUEUE_SOURCE_NODES = {
  noCardTree: 'answer',
  witness: 'witness',
  merge: 'merge',
  downgradeParked: 'answer',
  dueAgain: 'merge',
  update: 'update',
  causeGone: 'review',
  stopNoLongerHolds: 'answer',
  settle: 'window',
  restart: 'restart',
  answer: 'answer',
  launch: 'launch',
} as const

export type FakeQueueSources = Record<keyof typeof FAKE_QUEUE_SOURCE_NODES, BusQueueSource>

export interface FakeNamedQueueSource {
  node: string
  source: BusQueueSource
}

export function namedQueueSourcesOnFake(sources: FakeQueueSources): FakeNamedQueueSource[] {
  return Object.entries(FAKE_QUEUE_SOURCE_NODES).map(([name, node]) => ({ node, source: sources[name as keyof FakeQueueSources] }))
}

type FakeCandidatesOf = (db: DatabaseSync, ts: string) => readonly { cardId: number }[]

export interface FakeNodeCandidatesProduct {
  review: FakeCandidatesOf
  merge: FakeCandidatesOf
  close: FakeCandidatesOf
  unendedStarts: (db: DatabaseSync) => readonly { card_id: number }[]
}

function cardsDeferredIn(store: BusFakeStore): number[] {
  const moved = new Map(lastPerCardIn(store, { types: [CARD_MOVED], withCard: true }).map(event => [event.card_id, event.id]))
  return lastPerCardIn(store, { types: [CARD_DEFERRED], withCard: true }).filter(event => (moved.get(event.card_id) ?? 0) < event.id).map(event => event.card_id!)
}

export function nodeCandidatesOnFakeStore(rejection: RejectionClass, { review, merge, close, unendedStarts }: FakeNodeCandidatesProduct): (sources: readonly FakeNamedQueueSource[]) => NodeCandidates[] {
  const cardsOf = (candidates: FakeCandidatesOf): NodeCandidates['selects'] => (db, ts) => candidates(db, ts).map(task => task.cardId)
  return sources => [
    ...sources.map(({ node, source }): NodeCandidates => ({ node, selects: (db, ts) => [...(source.requeue?.(db, ts) ?? []).map(row => row.card_id), ...(source.enqueue?.(db, ts) ?? []).map(task => task.cardId)] })),
    { node: 'review', selects: cardsOf(review) },
    { node: 'merge', selects: cardsOf(merge) },
    { node: 'close', selects: cardsOf(close) },
    { node: 'supervisor', selects: db => unendedStarts(db).map(start => start.card_id) },
    { node: OWNER_ACTOR, selects: (db) => {
      const store = new BusFakeStore(db, rejection)
      return [...unclosedOwnerWaitCardsIn(store), ...cardsDeferredIn(store)]
    } },
  ]
}

const FAKE_CARD_CONDITIONS = [
  ['queued', 'admitted'],
  ['running', 'session launched'],
  ['running', 'session started by hand'],
  ['in_review', 'pull request open'],
  ['in_review', 'ci red'],
  ['changes', 'verdict changes'],
  ['ready', 'verdict pass'],
  ['merged', 'pull request merged'],
  ['fallen', 'fell'],
  ['deferred', 'deferred by the owner'],
  ['stopped', 'stopped on an owner question'],
  ['stopped', 'stopped on an agent question'],
] as const

export const CARD_AUTOMATON_ON_FAKE: CardAutomaton = {
  states: ['queued', 'running', 'in_review', 'changes', 'ready', 'merged', 'closed', 'fallen', 'stopped', 'dropped', 'deferred'],
  ends: ['closed', 'dropped'],
  conditions: FAKE_CARD_CONDITIONS.map(([state, condition]) => ({ state, condition })),
}
