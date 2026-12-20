import type { StoredEvent } from '../../core/stored-event.js'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, describe, expect, it } from 'vitest'
import { registerCardFunctions } from '../../../src/card/grammar.js'
import { textSha } from '../../../src/card/text-sha.js'
import { appendCardEvent, backfillPendingSliceParents, backfillSliceParents, foldCardBody, SLICE_PARENTS_BUS_ACTOR } from '../../core/card-bodies.js'
import { CARD_ADMITTED, SLICE_PARENTS_BACKFILLED } from '../../core/events.js'
import { CARD_BLOCKS, ownerQuestionAnsweredOn } from '../../core/inbox.js'
import { mainsSinceLastMechanics, mergedCards, ofPr as pullOf, all as pullRequests, ofCard as pullsOfCard } from '../../core/pr-readings.js'
import { Rejection } from '../../core/stored-event.js'
import { launchSource } from '../../nodes/launch/launch-candidates.js'
import { mergeSource } from '../../nodes/merge/merge-candidates.js'
import { withDecisionsHeldAt } from '../../policy/shards.js'
import { derivedQueues } from '../../supervisor/derive-queues.js'
import { busOnFakeStore, composeBusOnFakeStore, FAKE_LATER_SHARDS, registerFakeQueueFunctions, sliceParentsOnceOnFakeStore } from '../bus/bus-fake.js'
import { BUS_CONTRACT, cardBusOnTheFake, LAUNCH_BUS } from '../bus/merge-bench.js'
import { contract, decisionsAt, QUEUES, RULES } from '../bus/merge-detection.js'

const { openBus } = busOnFakeStore(DatabaseSync, Rejection)
const sliceParentsOnce = sliceParentsOnceOnFakeStore(Rejection, contract, backfillPendingSliceParents)
const composeBus = composeBusOnFakeStore({
  cardFunctions: (db) => {
    registerCardFunctions(db, CARD_BLOCKS)
    registerFakeQueueFunctions(Rejection, db, mergedCards)
  },
  questionAnswered: (db, stop) => ownerQuestionAnsweredOn(cardBusOnTheFake(db), stop, cardId => pullsOfCard(db, cardId).filter(row => row.state === 'merged').map(row => row.event_id)),
})
const PRS = { all: pullRequests, ofPr: pullOf, mainsSinceLastMechanics }
const COMPOSITION = readFileSync(path.resolve(import.meta.dirname, '../../supervisor/composition.ts'), 'utf8')
const ROOT_BACKFILLS_BEFORE_IT_DERIVES = 'export function deriveQueuesOfTheBus(db: DatabaseSync, ts: string): Derived {\n  sliceParentsOnce(db, ts)\n  return derivedQueues(db, ts, queuePass())\n}'

function deriveQueuesOfTheBus(db: DatabaseSync, ts: string): void {
  sliceParentsOnce(db, ts)
  derivedQueues(db, ts, { queues: QUEUES, prs: PRS, sources: [mergeSource({ rules: RULES, laterShards: FAKE_LATER_SHARDS }), launchSource(LAUNCH_BUS)], mayRequeue: RULES.mayRequeue, decisionsAt, held: (bus, at, work) => withDecisionsHeldAt(bus, new Date(at), work), cardBus: cardBusOnTheFake })
}

const TS = '2026-11-17T09:00:00.000Z'
const LATER = '2026-11-17T10:00:00.000Z'
const roots: string[] = []

afterEach(() => {
  for (const root of roots.splice(0))
    rmSync(root, { recursive: true, force: true })
})

function bus(): DatabaseSync {
  const root = mkdtempSync(path.join(tmpdir(), 'slice-parent-backfill-step-'))
  roots.push(root)
  return composeBus(openBus(path.join(root, 'bus.db')))
}

function admitBeforeTheField(db: DatabaseSync, id: number, name: string): void {
  const text = `card: #${id} ${name} [implement/runner/S/cheap/owner] · depends — · blocks —\nbranch: feat/${name}\ntouches: src/a.ts\ncontinue: stop\nwho: shift\n\nDo the thing.\n`
  appendCardEvent(BUS_CONTRACT, db, 'worker:intake:test', { type: CARD_ADMITTED, cardId: id, ts: TS, dedupeKey: `${CARD_ADMITTED}:${id}`, payload: { text, textSha: textSha(text) } })
  foldCardBody(db, db.prepare('SELECT * FROM events WHERE card_id = ? ORDER BY id DESC LIMIT 1').get(id) as unknown as StoredEvent)
}

function backfills(db: DatabaseSync): { actor: string, payload: string }[] {
  return db.prepare('SELECT actor, payload FROM events WHERE type = ?').all(SLICE_PARENTS_BACKFILLED) as { actor: string, payload: string }[]
}

describe('the bus runs the slice-parent backfill once', () => {
  it('a bus with slice cards and no slice.parents.backfilled event gets exactly one on the first run, and a second run writes nothing', () => {
    expect(COMPOSITION).toContain(ROOT_BACKFILLS_BEFORE_IT_DERIVES)
    const db = bus()
    try {
      admitBeforeTheField(db, 60, 'shredded-slice-1')
      admitBeforeTheField(db, 61, 'shredded-slice-2')
      admitBeforeTheField(db, 80, 'whole-card')
      deriveQueuesOfTheBus(db, TS)
      const first = backfills(db)
      expect(first).toHaveLength(1)
      expect(first[0]!.actor).toBe(SLICE_PARENTS_BUS_ACTOR)
      expect(JSON.parse(first[0]!.payload)).toEqual({ cards: { 60: { card: 60, part: 1, of: 2 }, 61: { card: 60, part: 2, of: 2 } }, unread: [] })
      admitBeforeTheField(db, 62, 'later-slice-1')
      deriveQueuesOfTheBus(db, LATER)
      expect(backfills(db)).toEqual(first)
    }
    finally {
      db.close()
    }
  })

  it('the step skips outright once a slice.parents.backfilled event exists, whoever wrote it', () => {
    const db = bus()
    try {
      admitBeforeTheField(db, 60, 'shredded-slice-1')
      admitBeforeTheField(db, 61, 'shredded-slice-2')
      expect(backfillSliceParents(BUS_CONTRACT, db, TS).recorded).toBe(true)
      admitBeforeTheField(db, 62, 'later-slice-1')
      expect(sliceParentsOnce(db, LATER)).toBeNull()
      expect(backfills(db)).toHaveLength(1)
    }
    finally {
      db.close()
    }
  })

  it('a bus whose cards carry no slice without a parent gets no event', () => {
    const db = bus()
    try {
      admitBeforeTheField(db, 80, 'whole-card')
      deriveQueuesOfTheBus(db, TS)
      expect(backfills(db)).toEqual([])
    }
    finally {
      db.close()
    }
  })
})
