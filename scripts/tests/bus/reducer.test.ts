import type { BusEvent } from '../../core/db.js'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { BUS_CONTRACT } from '../../core/bus-adapter.js'
import { ghostLines, ghostLinesText } from '../../core/bus-history.js'
import { appendedOnCard } from '../../core/card-automaton.js'
import { appendEvent, openBus, openWordedWait as openBusWait } from '../../core/db.js'
import { BOARD_ALARM, CARD_DEFERRED, CARD_WAITING, DECISIONS_IMPORTED, MAIN_ADVANCED, OWNER_WAIT_CLOSED, OWNER_WAIT_OPENED, REJECTED, RELEASE_RUN, WITNESS_DOWNGRADE } from '../../core/events.js'
import { ANSWER_SOURCE } from '../../core/inbox.js'
import { ladderBusAt } from '../../core/journal.js'
import { RED_CI } from '../../core/order/turn.js'
import { linkRefusalOn } from '../../core/pr-folds.js'
import { DIRTY_ROWS, projectionDump, reduce, REDUCE_BATCH, reducedThrough, SNAPSHOT } from '../../core/reducer.js'
import { WATERMARKS } from '../../core/watermark.js'
import { fallRecorder } from '../../ladder/supervise.js'
import { laneOverlapRecorder } from '../../nodes/launch/lane-assign.js'
import { launchCandidates } from '../../nodes/launch/launch-candidates.js'
import { shiftWaitAsk } from '../../nodes/launch/tree-pr-process.js'
import { sayToOwnerChannel } from '../../owner/channel.js'
import { allowLiveCommand } from '../../policy/live-decision.js'
import { cardDecisionCommand } from '../../policy/shards.js'
import { cardIdOfDescription } from '../../ports/identifier-shapes.js'
import { HEAL_FLAG, healWaitAsk } from '../../supervisor/bus-heal.js'
import { closeWaitsOfEndedCardsOn } from '../../supervisor/card-waits.js'
import { busProjections, cardBusOfTheBus, cardReadsOfTheBus, LAUNCH_BUS, openComposedBus, recordDecision, releaseWaitsOfTheBus, waitLiftParts, windowRequestBus } from '../../supervisor/composition.js'
import { DEAD_END_ACTOR, deadEndWaitAsk } from '../../supervisor/dead-ends.js'
import { lostRecutWaitText } from '../../supervisor/derive-queues.js'
import { openRedMainWaits, openReleaseWaits, RED_RELEASE } from '../../supervisor/release-waits.js'
import { WaitLifts } from '../../supervisor/wait-lifts.js'
import { requestFromWindow, WindowRequests } from '../../window/window-requests.js'
import { openOwnerWaitInWords as openOwnerWait } from './worded-wait.js'

const HEAD = '0123456789abcdef0123456789abcdef01234567'
const NEXT_HEAD = '89abcdef0123456789abcdef0123456789abcdef'
const MAIN = 'fedcba9876543210fedcba9876543210fedcba98'
const roots: string[] = []
let sequence = 0

afterEach(() => {
  for (const root of roots.splice(0))
    rmSync(root, { recursive: true, force: true })
})

function newBus(): ReturnType<typeof openBus> {
  const root = mkdtempSync(path.join(tmpdir(), 'bus-reducer-'))
  roots.push(root)
  return openComposedBus(path.join(root, 'bus.db'))
}

function ownerChannelWith(...words: string[]): string {
  const root = mkdtempSync(path.join(tmpdir(), 'bus-reducer-channel-'))
  roots.push(root)
  const channel = path.join(root, 'owner-answers')
  for (const said of words)
    sayToOwnerChannel(channel, said, new Date('2026-10-09T12:00:00.000Z'))
  return channel
}

function event(type: string, fields: Partial<BusEvent>): BusEvent {
  sequence += 1
  return {
    ts: '2026-10-09T12:00:00.000Z',
    type,
    actor: 'netwatch',
    cardId: null,
    pr: null,
    head: null,
    dedupeKey: `${type}:${sequence}`,
    payload: {},
    legacy: false,
    ...fields,
  }
}

function observed(pr: number, cardId: number | null, overrides: Record<string, unknown> = {}): BusEvent {
  const payload = { base: 'main', head: HEAD, mergeable: 'clean', ci: 'green', auto_merge: false, draft: false, ...overrides }
  return event('pr.observed', { pr, cardId, head: payload.head as string, payload })
}

function closed(pr: number, merged: boolean): BusEvent {
  return event('pr.closed', { pr, payload: merged ? { merged, commit: MAIN } : { merged } })
}

function opened(cardId: number, pr: number): BusEvent {
  return event('pr.opened', { actor: 'worker:launch:s1', cardId, payload: { pr } })
}

function admitted(cardId: number): BusEvent {
  return event('card.admitted', { actor: 'reducer', cardId, payload: { lane: 'lane-1', decision: 'auto', contour: 'cheap', depends: [] } })
}

function dependent(cardId: number, parent: number): BusEvent {
  return event('card.admitted', { actor: 'reducer', cardId, payload: { lane: 'lane-1', decision: 'auto', contour: 'cheap', depends: [parent] } })
}

function launchPass(db: ReturnType<typeof openBus>): void {
  reduce(db, 'pending', busProjections())
  launchCandidates(LAUNCH_BUS.launches(db), () => false, Date.now, laneOverlapRecorder(LAUNCH_BUS.launches(db), '2026-10-09T12:00:00.000Z', 'worker:launch:s1'))
}

function dependencyAlarms(db: ReturnType<typeof openBus>): { card: unknown, reason: string, detail: string }[] {
  return (db.prepare('SELECT card_id, payload FROM events WHERE type = ? ORDER BY id').all(BOARD_ALARM) as { card_id: number, payload: string }[])
    .map(row => ({ card: row.card_id, ...JSON.parse(row.payload) as { reason: string, detail: string } }))
    .filter(alarm => alarm.reason.startsWith('dependency_'))
}

function started(cardId: number): BusEvent {
  return event('card.started', { actor: 'worker:launch:s1', cardId, payload: { session: 's1' } })
}

function busWith(...events: BusEvent[]): ReturnType<typeof openBus> {
  const db = newBus()
  for (const each of events)
    appendEvent(db, each)
  return db
}

function prs(db: ReturnType<typeof openBus>): Record<string, unknown>[] {
  return db.prepare('SELECT pr, card_id, head, state, mergeable, ci FROM prs ORDER BY pr').all() as Record<string, unknown>[]
}

function cards(db: ReturnType<typeof openBus>): Record<string, unknown>[] {
  return db.prepare('SELECT * FROM cards ORDER BY card_id').all() as Record<string, unknown>[]
}

function rejections(db: ReturnType<typeof openBus>): Record<string, unknown>[] {
  return (db.prepare('SELECT actor, card_id, pr, payload FROM events WHERE type = ? ORDER BY id').all(REJECTED) as Record<string, unknown>[])
    .map(row => ({ ...row, payload: JSON.parse(row.payload as string) as unknown }))
}

describe('the reducer of the prs projection', () => {
  it('pr.observed writes the pr as open with the observed fields', () => {
    const db = busWith(observed(800, 793))
    expect(reduce(db, 'pending', busProjections())).toEqual({ applied: 1, rejected: 0 })
    expect(prs(db)).toEqual([{ pr: 800, card_id: 793, head: HEAD, state: 'open', mergeable: 'clean', ci: 'green' }])
    db.close()
  })

  it('a later pr.observed with a new head replaces the earlier reading', () => {
    const db = busWith(observed(800, 793), observed(800, null, { head: NEXT_HEAD, ci: 'pending' }))
    reduce(db, 'pending', busProjections())
    expect(prs(db)).toEqual([{ pr: 800, card_id: 793, head: NEXT_HEAD, state: 'open', mergeable: 'clean', ci: 'pending' }])
    db.close()
  })

  it('pr.closed with merged moves the pr projection to merged', () => {
    const db = busWith(observed(800, 793), closed(800, true))
    expect(reduce(db, 'pending', busProjections())).toEqual({ applied: 2, rejected: 0 })
    expect(prs(db)).toEqual([{ pr: 800, card_id: 793, head: HEAD, state: 'merged', mergeable: 'clean', ci: 'green' }])
    db.close()
  })

  it('pr.closed without merged moves the pr to closed, and a later observation reopens it', () => {
    const db = busWith(observed(800, 793), closed(800, false))
    reduce(db, 'pending', busProjections())
    expect(prs(db)[0]?.state).toBe('closed')
    appendEvent(db, observed(800, 793, { head: NEXT_HEAD }))
    reduce(db, 'pending', busProjections())
    expect(prs(db)[0]?.state).toBe('open')
    db.close()
  })

  it('main.advanced keeps the mergeable reading of every open pr until a new observation replaces it', () => {
    const db = busWith(observed(800, 793, { mergeable: 'behind' }), observed(801, 794, { base: 'release' }), observed(802, 795), closed(802, true))
    appendEvent(db, event('main.advanced', { payload: { sha: MAIN, touches_mechanics: false } }))
    reduce(db, 'pending', busProjections())
    expect(prs(db).map(row => [row.pr, row.state, row.mergeable])).toEqual([[800, 'open', 'behind'], [801, 'open', 'clean'], [802, 'merged', 'clean']])
    db.close()
  })

  it('rejects an invalid pr event with reducer.rejected and leaves the projection as it was', () => {
    const db = busWith(
      observed(800, 793),
      closed(801, true),
      observed(800, 793, { mergeable: 'maybe' }),
      closed(800, true),
      observed(800, 793, { head: NEXT_HEAD }),
      event('main.advanced', { payload: { sha: 'abc', touches_mechanics: false } }),
    )
    expect(reduce(db, 'pending', busProjections())).toEqual({ applied: 2, rejected: 4 })
    expect(prs(db)).toEqual([{ pr: 800, card_id: 793, head: HEAD, state: 'merged', mergeable: 'clean', ci: 'green' }])
    expect(rejections(db).map(row => (row.payload as { reason: string }).reason)).toEqual([
      'pr 801 was never observed',
      'mergeable is not one of clean | behind | dirty | blocked',
      'pr 800 is merged',
      'sha is not a full sha',
    ])
    expect(rejections(db).every(row => row.actor === 'reducer')).toBe(true)
    db.close()
  })

  it('reducing again folds nothing new, a rebuild gives the same projections, and no rejection is recorded twice', () => {
    const db = busWith(observed(800, 793), closed(801, true), closed(800, true))
    reduce(db, 'pending', busProjections())
    const first = { prs: prs(db), cards: cards(db) }
    expect(reduce(db, 'pending', busProjections())).toEqual({ applied: 0, rejected: 0 })
    expect({ prs: prs(db), cards: cards(db) }).toEqual(first)
    expect(reduce(db, 'rebuild', busProjections())).toEqual({ applied: 2, rejected: 1 })
    expect({ prs: prs(db), cards: cards(db) }).toEqual(first)
    expect(rejections(db)).toHaveLength(1)
    db.close()
  })

  it('events past one batch fold in batches to the projections a rebuild gives, and a later reduce folds only the new ones', () => {
    const pulls = REDUCE_BATCH
    const db = busWith(observed(800, 793))
    expect(reduce(db, 'pending', busProjections())).toEqual({ applied: 1, rejected: 0 })
    for (let n = 0; n < pulls; n += 1) {
      appendEvent(db, observed(1000 + n, null))
      appendEvent(db, closed(1000 + n, n % 2 === 0))
    }
    expect(reduce(db, 'pending', busProjections())).toEqual({ applied: 2 * pulls, rejected: 0 })
    expect(reducedThrough(db)).toBe(2 * pulls + 2)
    const batched = projectionDump(db)
    appendEvent(db, closed(800, true))
    expect(reduce(db, 'pending', busProjections())).toEqual({ applied: 1, rejected: 0 })
    const incremental = projectionDump(db)
    expect(incremental).not.toBe(batched)
    reduce(db, 'rebuild', busProjections())
    expect(projectionDump(db)).toBe(incremental)
    db.close()
  })

  it('a bus reduced before the snapshot existed builds it within one reduce, one batch per write transaction beside the live projections, to what a rebuild gives', () => {
    const pulls = REDUCE_BATCH
    const db = busWith(observed(800, 793))
    for (let n = 0; n < pulls; n += 1) {
      appendEvent(db, observed(1000 + n, null))
      appendEvent(db, closed(1000 + n, true))
    }
    reduce(db, 'rebuild', busProjections())
    db.prepare(`DELETE FROM ${WATERMARKS} WHERE projection = ?`).run(SNAPSHOT)
    appendEvent(db, closed(800, true))
    const exec = vi.spyOn(db, 'exec')

    expect(reduce(db, 'pending', busProjections())).toEqual({ applied: 2 * pulls + 2, rejected: 0 })
    const writes = exec.mock.calls.filter(([sql]) => sql === 'BEGIN IMMEDIATE').length
    exec.mockRestore()
    expect(writes).toBeGreaterThan(Math.ceil((2 * pulls + 2) / REDUCE_BATCH))
    expect(reducedThrough(db)).toBe(2 * pulls + 3)
    expect(prs(db).find(row => row.pr === 800)).toMatchObject({ state: 'merged' })
    expect(db.prepare(`SELECT name FROM sqlite_temp_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'`).all()).toEqual([])
    const built = projectionDump(db)
    reduce(db, 'rebuild', busProjections())
    expect(projectionDump(db)).toBe(built)
    db.close()
  })

  it('a row another writer folded on append before the reduce is restored from the snapshot and folded again in event order, as a rebuild folds it', () => {
    const db = busWith(admitted(793))
    reduce(db, 'pending', busProjections())
    appendEvent(db, started(793))
    expect(appendedOnCard(BUS_CONTRACT, db, event('card.stopped', { actor: 'worker:answer:a1', cardId: 793, payload: { reason: 'review', detail: 'x' } }))).toBe(true)
    appendEvent(db, admitted(794))
    expect(db.prepare(`SELECT tbl, k1 FROM ${DIRTY_ROWS}`).all()).toEqual([{ tbl: 'cards', k1: 793 }])

    reduce(db, 'pending', busProjections())
    expect(db.prepare(`SELECT count(*) AS n FROM ${DIRTY_ROWS}`).get()).toEqual({ n: 0 })
    const incremental = projectionDump(db)
    expect(cards(db).map(row => [row.card_id, row.state])).toEqual([[793, 'stopped'], [794, 'queued']])
    expect(rejections(db)).toEqual([])
    reduce(db, 'rebuild', busProjections())
    expect(projectionDump(db)).toBe(incremental)
    db.close()
  })

  it('ignores legacy events and event types no fold reads', () => {
    const db = busWith(
      { ...observed(800, 793), actor: null, legacy: true },
      event('card.noted', { actor: 'worker:launch:s1', cardId: 793, payload: { from: 'lane-1', to: 'lane-2' } }),
    )
    expect(reduce(db, 'pending', busProjections())).toEqual({ applied: 0, rejected: 0 })
    expect(prs(db)).toEqual([])
    expect(cards(db)).toEqual([])
    db.close()
  })
})

describe('the card automaton', () => {
  it('the cards projection links each card to its pr', () => {
    const db = busWith(
      opened(793, 800),
      observed(800, 793),
      event('card.started', { actor: 'worker:launch:s1', cardId: 793, payload: { session: 's1' } }),
      observed(801, 794),
      closed(801, true),
    )
    reduce(db, 'pending', busProjections())
    expect(cards(db)).toEqual([
      { card_id: 793, state: 'in_review', pr: 800, event_id: 1 },
      { card_id: 794, state: 'merged', pr: 801, event_id: 5 },
    ])
    db.close()
  })

  it('an invalid card transition writes reducer.rejected and leaves the card unchanged', () => {
    const db = busWith(observed(800, 793), opened(793, 805), observed(806, 793, { head: NEXT_HEAD }), started(793), event('card.closed', { actor: 'worker:close:s1', cardId: 793, payload: { verification: 'run' } }))
    reduce(db, 'pending', busProjections())
    expect(cards(db)).toEqual([{ card_id: 793, state: 'in_review', pr: 800, event_id: 1 }])
    expect(prs(db).map(row => row.pr)).toEqual([800])
    expect(rejections(db)).toEqual([
      { actor: 'reducer', card_id: 793, pr: null, payload: { event_id: 2, type: 'pr.opened', reason: 'card 793 is linked to pr 800, which is still open' } },
      { actor: 'reducer', card_id: 793, pr: 806, payload: { event_id: 3, type: 'pr.observed', reason: 'card 793 is linked to pr 800, which is still open' } },
      { actor: 'reducer', card_id: 793, pr: null, payload: { event_id: 4, type: 'card.started', reason: 'card 793 is in_review, and card.started moves only a card that is queued' } },
      { actor: 'reducer', card_id: 793, pr: null, payload: { event_id: 5, type: 'card.closed', reason: 'card 793 is in_review and its pull request is not merged, and card.closed closes only a merged card' } },
    ])
    db.close()
  })

  it('the port form refuses a link to a pr with no row, to an open one and to a merged one, and lets a closed one go', () => {
    const rows = new Map<number, { card_id: number | null, state: string | null }>([[801, { card_id: 793, state: 'open' }], [802, { card_id: 794, state: 'merged' }], [803, { card_id: 795, state: 'closed' }]])
    const bus = { linkedPrs: () => new Map([[792, 800], [793, 801], [794, 802], [795, 803]]), prOf: (pr: number) => rows.get(pr) ?? null }
    expect([792, 793, 794, 795, 796].map(card => linkRefusalOn(bus, card))).toEqual([
      'card 792 is linked to pr 800, which is still open',
      'card 793 is linked to pr 801, which is still open',
      'card 794 is linked to pr 802, which is merged',
      null,
      null,
    ])
  })

  it('a card whose pr closed unmerged links to its next pr, and a card whose pr merged does not', () => {
    const db = busWith(observed(800, 793), closed(800, false), opened(793, 805), observed(810, 794), closed(810, true), opened(794, 811))
    reduce(db, 'pending', busProjections())
    expect(cards(db).map(row => [row.card_id, row.pr])).toEqual([[793, 805], [794, 810]])
    expect(rejections(db).map(row => (row.payload as { reason: string }).reason)).toEqual(['card 794 is linked to pr 810, which is merged'])
    db.close()
  })

  it('a pr observed under one card is not claimed by another', () => {
    const db = busWith(observed(800, 793), observed(800, 794, { ci: 'red' }))
    reduce(db, 'pending', busProjections())
    expect(prs(db)).toEqual([{ pr: 800, card_id: 793, head: HEAD, state: 'open', mergeable: 'clean', ci: 'green' }])
    expect(cards(db).map(row => row.card_id)).toEqual([793])
    expect(rejections(db).map(row => (row.payload as { reason: string }).reason)).toEqual(['pr 800 belongs to card 793, not 794'])
    db.close()
  })

  it('a pull request is linked to its card whether body line 1 carries the card prefix or only the number', () => {
    const db = busWith(
      observed(753, cardIdOfDescription('card: #764 lane-guard [implement/bus/S/cheap/auto]\nbranch: feat/x')),
      observed(754, cardIdOfDescription('#765 lane-guard [implement/bus/S/cheap/auto]')),
    )
    reduce(db, 'pending', busProjections())
    expect(cards(db).map(row => [row.card_id, row.pr])).toEqual([[764, 753], [765, 754]])
    expect(prs(db).map(row => [row.pr, row.card_id])).toEqual([[753, 764], [754, 765]])
    db.close()
  })

  it('card.admitted queues a card, card.started runs it and pr.opened puts it in review', () => {
    const db = busWith(admitted(793))
    const states: unknown[] = []
    for (const next of [started(793), opened(793, 800)]) {
      reduce(db, 'pending', busProjections())
      states.push(cards(db)[0]?.state)
      appendEvent(db, next)
    }
    reduce(db, 'pending', busProjections())
    states.push(cards(db)[0]?.state)
    expect(states).toEqual(['queued', 'running', 'in_review'])
    expect(rejections(db)).toEqual([])
    db.close()
  })

  it('review, merge and close move the card on from review, and a fall or a stop comes back through admission and answer', () => {
    const review = (verdict: string): BusEvent => event('review.recorded', { actor: 'worker:review:r1', cardId: 793, pr: 800, head: HEAD, payload: { head: HEAD, verdict, reviewer_session: 'r1' } })
    const steps: [BusEvent, string][] = [
      [admitted(793), 'queued'],
      [started(793), 'running'],
      [event('card.fell', { actor: 'worker:launch:s1', cardId: 793, payload: { kind: 'session' } }), 'fallen'],
      [admitted(793), 'queued'],
      [started(793), 'running'],
      [opened(793, 800), 'in_review'],
      [observed(800, null), 'in_review'],
      [review('changes'), 'changes'],
      [event('card.stopped', { actor: 'worker:answer:a1', cardId: 793, payload: { reason: 'review', detail: 'x' } }), 'stopped'],
      [event('card.answered', { actor: 'worker:answer:a1', cardId: 793, payload: { session: 'a1' } }), 'in_review'],
      [review('pass'), 'ready'],
      [event('merge.done', { actor: 'worker:merge:m1', cardId: 793, pr: 800, head: HEAD, payload: { commit: MAIN, rule: 'auto' } }), 'merged'],
      [closed(800, true), 'merged'],
      [event('card.closed', { actor: 'worker:close:c1', cardId: 793, payload: { verification: 'run' } }), 'closed'],
    ]
    const db = newBus()
    const states = steps.map(([next]) => {
      appendEvent(db, next)
      reduce(db, 'pending', busProjections())
      return cards(db)[0]?.state
    })
    expect(states).toEqual(steps.map(([, state]) => state))
    expect(rejections(db)).toEqual([])
    db.close()
  })

  it('card.closed without a pull request closes a card verified by a report and rejects a card verified without one', () => {
    const verifiedBy = (cardId: number, payload: Record<string, unknown>): BusEvent => event('card.verified', { actor: 'worker:task-close:window', cardId, payload })
    const closing = (cardId: number): BusEvent => event('card.closed', { actor: 'worker:close:c1', cardId, payload: { verification: 'run' } })
    const db = busWith(admitted(793), started(793), verifiedBy(793, { verification: 'run', report: '/shift/report-793.md' }), closing(793), admitted(794), started(794), verifiedBy(794, { verification: 'run' }), closing(794))
    expect(reduce(db, 'pending', busProjections()).rejected).toBe(1)
    expect(cards(db).map(row => [row.card_id, row.state])).toEqual([[793, 'closed'], [794, 'running']])
  })

  it('card.closed carrying a pull request is rejected for a card only verified by a report', () => {
    const db = busWith(admitted(795), started(795), event('card.verified', { actor: 'worker:task-close:window', cardId: 795, payload: { verification: 'run', report: '/shift/report-795.md' } }), event('card.closed', { actor: 'worker:close:c1', cardId: 795, pr: 820, payload: { verification: 'run' } }))
    expect(reduce(db, 'pending', busProjections()).rejected).toBe(1)
    expect(cards(db).map(row => [row.card_id, row.state])).toEqual([[795, 'running']])
  })

  it('a pull request netwatch links never leaves its card state null', () => {
    const db = busWith(observed(800, 793), observed(801, 794), closed(801, true), observed(802, cardIdOfDescription('#795 x [implement/bus/S/cheap/auto]')))
    reduce(db, 'pending', busProjections())
    expect(cards(db).map(row => [row.card_id, row.state])).toEqual([[793, 'in_review'], [794, 'merged'], [795, 'in_review']])
    expect(db.prepare('SELECT count(*) AS n FROM cards WHERE state IS NULL').get()).toEqual({ n: 0 })
    db.close()
  })

  it('pr.opened from a worker links card and pull request without parsing the body', () => {
    const db = busWith(opened(793, 800), observed(800, null))
    expect(reduce(db, 'pending', busProjections())).toEqual({ applied: 2, rejected: 0 })
    expect(cards(db)).toEqual([{ card_id: 793, state: 'in_review', pr: 800, event_id: 1 }])
    expect(prs(db)).toEqual([{ pr: 800, card_id: 793, head: HEAD, state: 'open', mergeable: 'clean', ci: 'green' }])
    db.close()
  })

  it('an admission of a card the journal merged before it leaves the card merged, and of a card never merged queues it', () => {
    const journalMerge = event('merge', { actor: null as unknown as string, cardId: 795, dedupeKey: 'legacy:1:merge', payload: { event: 'merge', task: '795', by: 'owner' }, legacy: true })
    const admission = (cardId: number): BusEvent => event('card.admitted', { actor: 'reducer', cardId, payload: { lane: 'archive', depends: [], admission: `legacy:${cardId}:sha` } })
    const db = busWith(journalMerge, admission(795), admission(796))
    expect(reduce(db, 'pending', busProjections())).toEqual({ applied: 2, rejected: 0 })
    expect(cards(db).map(row => [row.card_id, row.state])).toEqual([[795, 'merged'], [796, 'queued']])
    db.close()
  })

  it('a fall written by the ladder reaches the card as card.fell', async () => {
    const root = mkdtempSync(path.join(tmpdir(), 'bus-ladder-fall-'))
    roots.push(root)
    const file = path.join(root, 'bus.db')
    const before = openBus(file)
    appendEvent(before, admitted(890))
    appendEvent(before, started(890))
    before.close()
    fallRecorder(ladderBusAt(file, BUS_CONTRACT, ghostLinesText))(890, 'ladder-not-done', 's890')
    const db = openBus(file)
    reduce(db, 'pending', busProjections())
    expect(cards(db).map(row => [row.card_id, row.state])).toEqual([[890, 'fallen']])
    expect(db.prepare(`SELECT actor, json_extract(payload, '$.kind') AS kind FROM events WHERE type = 'card.fell'`).all()).toEqual([{ actor: 'worker:ladder:s890', kind: 'ladder-not-done' }])
    expect(rejections(db)).toEqual([])
    expect(ghostLines(file)).toMatchObject([{ event: 'fall', card: 890, kind: 'ladder-not-done' }])
    db.close()
  })

  it('a started card moved to dropped through the intake port is dropped', () => {
    const db = busWith(admitted(916), started(916), event('card.moved', { actor: 'worker:intake:by-hand', cardId: 916, payload: { lane: 'dropped' } }))
    reduce(db, 'pending', busProjections())
    expect(cards(db).map(row => [row.card_id, row.state])).toEqual([[916, 'dropped']])
    expect(rejections(db)).toEqual([])
    db.close()
  })

  it('card.dropped moves the automaton to dropped from a started card, a queued card and a card the bus never admitted, and leaves a merged card merged', () => {
    const dropped = (cardId: number): BusEvent => event('card.dropped', { actor: 'worker:intake:by-hand', cardId, payload: { lane: 'dropped' } })
    const db = busWith(admitted(930), started(930), dropped(930), admitted(931), dropped(931), dropped(932), admitted(933), event('merge.done', { actor: 'worker:merge:s1', cardId: 933, pr: 933, payload: {} }), dropped(933))
    reduce(db, 'pending', busProjections())
    expect(cards(db).map(row => [row.card_id, row.state])).toEqual([[930, 'dropped'], [931, 'dropped'], [932, 'dropped'], [933, 'merged']])
    expect(rejections(db)).toEqual([])
    db.close()
  })

  it('a sliced parent dropped naming its children ends dropped, and a drop naming children badly or without a reason is rejected', () => {
    const dropped = (cardId: number, payload: Record<string, unknown>): BusEvent => event('card.dropped', { actor: 'worker:intake:by-hand', cardId, payload: { lane: 'sliced', ...payload } })
    const db = busWith(
      admitted(934),
      dropped(934, { children: [935, 936], reason: 'sliced into #935, #936' }),
      admitted(937),
      dropped(937, { children: [938] }),
      dropped(937, { children: [937], reason: 'sliced into #937' }),
      dropped(937, { children: ['938'], reason: 'sliced into #938' }),
      dropped(937, { children: [], reason: 'sliced into nothing' }),
    )
    reduce(db, 'pending', busProjections())
    expect(cards(db).map(row => [row.card_id, row.state])).toEqual([[934, 'dropped'], [937, 'queued']])
    expect(rejections(db)).toHaveLength(4)
    db.close()
  })

  it.each(['archive', 'dropped', 'superseded'])('a queued card moved into %s ends dropped, as does a backfilled card without state', (lane) => {
    const backfilled = event('card.admitted', { actor: 'worker:backfill:window', cardId: 918, payload: { source: 'backfill' } })
    const moved = (cardId: number): BusEvent => event('card.moved', { actor: 'worker:intake:by-hand', cardId, payload: { lane } })
    const db = busWith(admitted(917), moved(917), backfilled, moved(918))
    reduce(db, 'pending', busProjections())
    expect(cards(db).map(row => [row.card_id, row.state])).toEqual([[917, 'dropped'], [918, 'dropped']])
    expect(rejections(db)).toEqual([])
    db.close()
  })

  it('a move into a terminal folder keeps a merged card merged, and a repeated move makes no new transition', () => {
    const db = busWith(admitted(919), event('merge.done', { actor: 'worker:merge:s1', cardId: 919, pr: 919, payload: {} }), event('card.moved', { actor: 'worker:intake:by-hand', cardId: 919, payload: { lane: 'archive' } }), admitted(920), event('card.moved', { actor: 'worker:intake:by-hand', cardId: 920, payload: { lane: 'archive' } }))
    reduce(db, 'pending', busProjections())
    const once = cards(db)
    appendEvent(db, event('card.moved', { actor: 'worker:intake:by-hand', cardId: 920, payload: { lane: 'archive' } }))
    reduce(db, 'pending', busProjections())
    expect(once.map(row => [row.card_id, row.state])).toEqual([[919, 'merged'], [920, 'dropped']])
    expect(cards(db)).toEqual(once)
    expect(rejections(db)).toEqual([])
    db.close()
  })

  it('a move into a lane or the root changes no state', () => {
    const db = busWith(admitted(921), event('card.moved', { actor: 'worker:intake:by-hand', cardId: 921, payload: { lane: 'lane-2' } }), event('card.moved', { actor: 'worker:intake:by-hand', cardId: 921, payload: { lane: 'parking' } }))
    reduce(db, 'pending', busProjections())
    expect(cards(db).map(row => [row.card_id, row.state])).toEqual([[921, 'queued']])
    db.close()
  })

  it('a fall written after the card was dropped leaves it dropped without a rejection', () => {
    const db = busWith(admitted(916), started(916), event('card.moved', { actor: 'worker:intake:by-hand', cardId: 916, payload: { lane: 'dropped' } }), event('card.fell', { actor: 'worker:ladder:s916', cardId: 916, payload: { kind: 'ladder-not-done' } }))
    reduce(db, 'pending', busProjections())
    expect(cards(db).map(row => [row.card_id, row.state])).toEqual([[916, 'dropped']])
    expect(rejections(db)).toEqual([])
    db.close()
  })

  it('facts imported after the card moved on are folded without a rejection', () => {
    const db = busWith(observed(800, 793), closed(800, true), event('card.closed', { actor: 'worker:close:c1', cardId: 793, payload: { verification: 'run' } }), admitted(793), event('review.recorded', { actor: 'worker:review:r1', cardId: 794, payload: { verdict: 'pass' } }))
    expect(reduce(db, 'pending', busProjections())).toEqual({ applied: 5, rejected: 0 })
    expect(cards(db).map(row => [row.card_id, row.state])).toEqual([[793, 'queued']])
    db.close()
  })
})

describe('the reducer of the owner_waits projection', () => {
  function waits(db: ReturnType<typeof openBus>): Record<string, unknown>[] {
    return (db.prepare('SELECT id, need, command, card_id, pr, state, answer FROM owner_waits ORDER BY id').all() as Record<string, unknown>[]).map(row => ({ ...row }))
  }

  it('a recorded decision closes the owner wait it answers', () => {
    const db = newBus()
    const ts = '2026-10-09T12:00:00.000Z'
    const live = openBusWait(db, cardReadsOfTheBus(db).closedWaitIds(), ts, 'policy', { need: 'command', text: 'the merge queue merges unswitched', command: allowLiveCommand('merge') })
    const question = openOwnerWait(db, ts, 'policy', { need: 'decision', text: 'which path?', card: 1213, request: 7 })
    const other = openOwnerWait(db, ts, 'policy', { need: 'decision', text: 'which name?', card: 1214, request: 8 })
    expect(openBusWait(db, cardReadsOfTheBus(db).closedWaitIds(), ts, 'policy', { need: 'command', text: 'again', command: allowLiveCommand('merge') })).toBe(live)
    recordDecision(db, { ts, decisionId: 900, text: '[owner] allow-live merge', cards: [] })
    recordDecision(db, { ts, decisionId: 901, text: '[owner] the first path', cards: [1213] })
    expect(reduce(db, 'pending', busProjections())).toEqual({ applied: 5, rejected: 0 })
    expect(waits(db)).toEqual([
      { id: live, need: 'command', command: 'construct-answer Q1 "…"', card_id: null, pr: null, state: 'closed', answer: 'D-900' },
      { id: question, need: 'decision', command: 'construct-answer Q2 "…"', card_id: 1213, pr: null, state: 'closed', answer: 'D-901' },
      { id: other, need: 'decision', command: 'construct-answer Q3 "…"', card_id: 1214, pr: null, state: 'open', answer: null },
    ])
    expect([live, question, other]).toEqual(['Q1', 'Q2', 'Q3'])
    db.close()
  })

  it('a bare-text allow-live decision closes the wait the merge executor opened', () => {
    const db = newBus()
    const ts = '2026-10-09T12:00:00.000Z'
    const live = openBusWait(db, cardReadsOfTheBus(db).closedWaitIds(), ts, 'policy', { need: 'command', text: 'the merge queue merges unswitched', command: allowLiveCommand('merge') })
    const review = openBusWait(db, cardReadsOfTheBus(db).closedWaitIds(), ts, 'policy', { need: 'command', text: 'the review queue runs unswitched', command: allowLiveCommand('review') })
    recordDecision(db, { ts, decisionId: 902, text: '  allow-live merge ', cards: [] })
    reduce(db, 'pending', busProjections())
    expect(waits(db).map(wait => [wait.id, wait.state, wait.answer])).toEqual([[live, 'closed', 'D-902'], [review, 'open', null]])
    db.close()
  })

  it('an allow-live wait opened before the cut-over with the checkout\'s decisions:add line closes on an allow-live decision when the projections are rebuilt', () => {
    const db = newBus()
    const ts = '2026-10-09T12:00:00.000Z'
    const legacy = openBusWait(db, cardReadsOfTheBus(db).closedWaitIds(), ts, 'policy', { need: 'command', text: 'the merge queue merges unswitched', command: 'pnpm decisions:add "[owner] allow-live merge"' })
    recordDecision(db, { ts, decisionId: 906, text: '[owner] allow-live merge', cards: [] })
    reduce(db, 'rebuild', busProjections())
    expect(waits(db).map(wait => [wait.id, wait.state, wait.answer])).toEqual([[legacy, 'closed', 'D-906']])
    db.close()
  })

  it('a decision whose text ends in regex syntax folds and closes no wait', () => {
    const db = newBus()
    const ts = '2026-10-09T12:00:00.000Z'
    const live = openBusWait(db, cardReadsOfTheBus(db).closedWaitIds(), ts, 'policy', { need: 'command', text: 'the merge queue merges unswitched', command: allowLiveCommand('merge') })
    recordDecision(db, { ts, decisionId: 903, text: '[owner] see (', cards: [] })
    recordDecision(db, { ts, decisionId: 904, text: '[owner] tags: [a', cards: [] })
    expect(reduce(db, 'pending', busProjections())).toEqual({ applied: 3, rejected: 0 })
    expect(waits(db).map(wait => [wait.id, wait.state, wait.answer])).toEqual([[live, 'open', null]])
    db.close()
  })

  it('a finding with no owner action is not an owner wait', () => {
    const finding = event(OWNER_WAIT_OPENED, { actor: 'policy', payload: { id: 'Q1', need: 'decision', text: 'main went red after PR #900' } })
    const unnamedMerge = event(OWNER_WAIT_OPENED, { actor: 'policy', payload: { id: 'Q2', need: 'merge', text: 'the owner merges something' } })
    const db = busWith(finding, unnamedMerge)
    expect(reduce(db, 'pending', busProjections())).toEqual({ applied: 0, rejected: 2 })
    expect(waits(db)).toEqual([])
    expect(rejections(db).map(row => (row.payload as { reason?: string }).reason)).toEqual([
      'Q1 is refused: the bus names no owner action for this decision: a finding for the backlog, not an owner wait',
      'Q2 is refused: the bus names no owner action for this merge: a finding for the backlog, not an owner wait',
    ])
    db.close()
  })

  it('a closed pull request closes the merge wait the owner-merges boundary opened', () => {
    const db = busWith(observed(800, 793))
    const id = openBusWait(db, cardReadsOfTheBus(db).closedWaitIds(), '2026-10-09T12:00:00.000Z', 'policy', { need: 'merge', text: 'changes architecture/security-invariants.md', card: 793, pr: 800 })
    appendEvent(db, closed(800, true))
    reduce(db, 'pending', busProjections())
    expect(waits(db)).toEqual([{ id, need: 'merge', command: 'merge PR #800 (owner)', card_id: 793, pr: 800, state: 'closed', answer: 'PR #800 merged' }])
    db.close()
  })

  it('a held witness downgrade opens a decision wait on its card, which a decision scoped to the card after the cut-over leaves open', () => {
    const downgrade = event(CARD_WAITING, { actor: 'worker:intake:s1', cardId: 1216, payload: { reason: WITNESS_DOWNGRADE, witnesses: ['w; red on main'], actions: ['разрешить понижение свидетеля w; red on main у #1216'] } })
    const depends = event(CARD_WAITING, { actor: 'worker:intake:s1', cardId: 1217, payload: { depends: [1216] } })
    const db = busWith(downgrade, depends)
    const ts = '2026-10-09T12:00:00.000Z'
    expect(reduce(db, 'pending', busProjections())).toEqual({ applied: 2, rejected: 0 })
    const id = waits(db)[0]!.id as string
    expect(waits(db)).toEqual([{ id: expect.stringMatching(/^W\d+$/), need: 'decision', command: `construct-answer ${id} "…"`, card_id: 1216, pr: null, state: 'open', answer: null }])
    expect(openOwnerWait(db, ts, 'policy', { need: 'decision', text: 'which path?', card: 1300, request: 7 })).toBe('Q1')
    recordDecision(db, { ts, decisionId: 905, text: '[owner] разрешить понижение свидетеля w; red on main у #1216', cards: [1216] })
    reduce(db, 'pending', busProjections())
    expect(waits(db).map(wait => [wait.id, wait.state, wait.answer])).toEqual([['Q1', 'open', null], [id, 'open', null]])
    db.close()
  })

  function twoQuestionsOnAStoppedCard(cardId: number): { db: ReturnType<typeof openBus>, first: string, second: string } {
    const db = busWith(admitted(cardId), started(cardId), event('card.stopped', { actor: 'worker:launch:s1', cardId, payload: { reason: 'question.owner', detail: 'which path, which name?' } }))
    const ts = '2026-10-09T12:00:00.000Z'
    const first = openOwnerWait(db, ts, 'policy', { need: 'decision', text: 'which path?', card: cardId, request: 7 })
    const second = openOwnerWait(db, ts, 'policy', { need: 'decision', text: 'which name?', card: cardId, request: 8 })
    return { db, first, second }
  }

  function cardState(db: ReturnType<typeof openBus>, cardId: number): unknown {
    return cards(db).find(card => card.card_id === cardId)?.state
  }

  it('a decision naming one wait of a card closes that wait and leaves the other wait of the card open', () => {
    const { db, first, second } = twoQuestionsOnAStoppedCard(1400)
    recordDecision(db, { ts: '2026-10-09T12:00:00.000Z', decisionId: 910, text: `[owner] ${first}: the first path`, cards: [1400] })
    reduce(db, 'pending', busProjections())
    expect(waits(db).map(wait => [wait.id, wait.state, wait.answer])).toEqual([[first, 'closed', 'D-910'], [second, 'open', null]])
    db.close()
  })

  it('a decision before the cut-over closes the wait it names, and one after it closes nothing', () => {
    const { db, first, second } = twoQuestionsOnAStoppedCard(1401)
    const ts = '2026-10-09T12:00:00.000Z'
    recordDecision(db, { ts, decisionId: 911, text: `[owner] ${first}: the first path`, cards: [1401] })
    reduce(db, 'pending', busProjections())
    expect(cardState(db, 1401)).toBe('stopped')
    recordDecision(db, { ts, decisionId: 912, text: `[owner] ${second}: the short name`, cards: [1401] })
    reduce(db, 'pending', busProjections())
    expect(waits(db).map(wait => [wait.id, wait.state, wait.answer])).toEqual([[first, 'closed', 'D-911'], [second, 'open', null]])
    db.close()
  })

  it('a decision naming every open wait of a card closes them and releases the card', () => {
    const { db, first, second } = twoQuestionsOnAStoppedCard(1402)
    recordDecision(db, { ts: '2026-10-09T12:00:00.000Z', decisionId: 913, text: `[owner] ${first} and ${second}: both as proposed`, cards: [1402] })
    reduce(db, 'pending', busProjections())
    expect(waits(db).map(wait => [wait.id, wait.state])).toEqual([[first, 'closed'], [second, 'closed']])
    expect(cardState(db, 1402)).not.toBe('stopped')
    db.close()
  })

  it('a decision naming no wait closes every wait of its scope and releases the card', () => {
    const { db, first, second } = twoQuestionsOnAStoppedCard(1403)
    recordDecision(db, { ts: '2026-10-09T12:00:00.000Z', decisionId: 914, text: '[owner] both as proposed', cards: [1403] })
    reduce(db, 'pending', busProjections())
    expect(waits(db).map(wait => [wait.id, wait.state, wait.answer])).toEqual([[first, 'closed', 'D-914'], [second, 'closed', 'D-914']])
    expect(cardState(db, 1403)).not.toBe('stopped')
    db.close()
  })

  it('a decision naming a wait outside its scope closes neither that wait nor those of its scope', () => {
    const { db, first, second } = twoQuestionsOnAStoppedCard(1404)
    const ts = '2026-10-09T12:00:00.000Z'
    const elsewhere = openOwnerWait(db, ts, 'policy', { need: 'decision', text: 'which lane?', card: 1405, request: 9 })
    recordDecision(db, { ts, decisionId: 915, text: `[owner] ${elsewhere}: the first lane`, cards: [1404] })
    reduce(db, 'pending', busProjections())
    expect(waits(db).map(wait => [wait.id, wait.state])).toEqual([[first, 'open'], [second, 'open'], [elsewhere, 'open']])
    expect(cardState(db, 1404)).toBe('stopped')
    db.close()
  })

  it('a decision after the cut-over naming a witness id closes no wait of its scope', () => {
    const witnessNoWaitIsNamedAfter = 'W999999'
    const db = busWith(downgradeOf(1406))
    reduce(db, 'pending', busProjections())
    recordDecision(db, { ts: '2026-10-09T12:00:00.000Z', decisionId: 916, text: `[owner] разрешить понижение свидетеля ${witnessNoWaitIsNamedAfter} у #1406`, cards: [1406] })
    reduce(db, 'pending', busProjections())
    expect(waits(db).map(wait => [wait.card_id, wait.state, wait.answer])).toEqual([[1406, 'open', null]])
    db.close()
  })

  it('an imported decision after the cut-over naming a downgrade wait by its id closes nothing', () => {
    const { db, first, second } = twoQuestionsOnAStoppedCard(1407)
    appendEvent(db, downgradeOf(1407))
    reduce(db, 'pending', busProjections())
    const downgrade = waits(db).find(wait => wait.need === 'decision' && wait.id !== first && wait.id !== second)!.id as string
    appendEvent(db, event(DECISIONS_IMPORTED, { payload: { decisions: [{ decision_id: 917, text: `[owner] ${downgrade}: allowed`, scope: [1407] }] } }))
    reduce(db, 'pending', busProjections())
    expect(waits(db).map(wait => [wait.id, wait.state, wait.answer])).toEqual([[first, 'open', null], [second, 'open', null], [downgrade, 'open', null]])
    expect(cardState(db, 1407)).toBe('stopped')
    db.close()
  })

  function downgradeOf(cardId: number): BusEvent {
    return event(CARD_WAITING, { actor: 'worker:intake:s1', cardId, payload: { reason: WITNESS_DOWNGRADE, witnesses: ['w; red on main'], actions: [`разрешить понижение свидетеля w; red on main у #${cardId}`] } })
  }

  it('a dropped card closes its owner waits on the next tick', () => {
    const ts = '2026-10-09T12:00:00.000Z'
    const db = busWith(admitted(1262), downgradeOf(1262))
    const question = openOwnerWait(db, ts, 'policy', { need: 'decision', text: 'which path?', card: 1262, request: 7 })
    const other = openOwnerWait(db, ts, 'policy', { need: 'decision', text: 'which path?', card: 1263, request: 8 })
    reduce(db, 'pending', busProjections())
    expect(waits(db).filter(wait => wait.state === 'open')).toHaveLength(3)
    appendEvent(db, event('card.dropped', { actor: 'owner', cardId: 1262, payload: { replaced_by: 1263 } }))
    reduce(db, 'pending', busProjections())
    expect(waits(db).map(wait => [wait.id, wait.card_id, wait.state, wait.answer])).toEqual([
      [question, 1262, 'closed', 'card #1262 dropped'],
      [other, 1263, 'open', null],
      [expect.stringMatching(/^W\d+$/), 1262, 'closed', 'card #1262 dropped'],
    ])
    db.close()
  })

  it('a dropped card closes its open owner waits, the card.waiting kind included', () => {
    const ts = '2026-10-09T12:00:00.000Z'
    const db = busWith(admitted(1262))
    const question = openOwnerWait(db, ts, 'policy', { need: 'decision', text: 'which path?', card: 1262, request: 7 })
    appendEvent(db, event('card.dropped', { actor: 'owner', cardId: 1262, payload: { replaced_by: 1263 } }))
    appendEvent(db, downgradeOf(1262))
    reduce(db, 'pending', busProjections())
    expect(waits(db).map(wait => [wait.id, wait.state, wait.answer])).toEqual([
      [question, 'closed', 'card #1262 dropped'],
      [expect.stringMatching(/^W\d+$/), 'closed', 'card #1262 dropped'],
    ])
    db.close()
  })

  it('a closed card closes a witness-downgrade wait that arrives after it', () => {
    const db = busWith(admitted(1274), started(1274), opened(1274, 903), observed(903, 1274), closed(903, true), event('card.closed', { actor: 'owner', cardId: 1274, pr: 903 }), downgradeOf(1274))
    reduce(db, 'pending', busProjections())
    expect(waits(db).map(wait => [wait.card_id, wait.state, wait.answer])).toEqual([[1274, 'closed', 'card #1274 closed']])
    db.close()
  })

  it('a merged card closes its witness-downgrade wait', () => {
    const db = busWith(admitted(1216), started(1216), opened(1216, 900), observed(900, 1216), downgradeOf(1216))
    reduce(db, 'pending', busProjections())
    expect(waits(db).map(wait => wait.state)).toEqual(['open'])
    appendEvent(db, closed(900, true))
    reduce(db, 'pending', busProjections())
    expect(waits(db).map(wait => [wait.card_id, wait.state, wait.answer])).toEqual([[1216, 'closed', 'card #1216 merged']])
    db.close()
  })

  function openWaitOn(db: ReturnType<typeof openBus>, cardId: number, request: number): string {
    return openOwnerWait(db, '2026-10-09T12:00:00.000Z', 'policy', { need: 'decision', text: 'which path?', card: cardId, request })
  }

  it('a merge.done with no pr.closed closes the owner waits of its card', () => {
    const db = busWith(admitted(1264), started(1264), opened(1264, 901))
    const wait = openOwnerWait(db, '2026-10-09T12:00:00.000Z', 'policy', { need: 'command', text: 'run the release check', command: 'pnpm release:verify', card: 1264, request: 9 })
    reduce(db, 'pending', busProjections())
    appendEvent(db, event('merge.done', { actor: 'worker:merge:s1', cardId: 1264, pr: 901, head: HEAD, payload: { commit: MAIN, rule: 'auto' } }))
    reduce(db, 'pending', busProjections())
    expect(waits(db).map(each => [each.id, each.state, each.answer])).toEqual([[wait, 'closed', 'card #1264 merged']])
    db.close()
  })

  it('a decision wait closes when its card is merged', () => {
    const db = busWith(admitted(1274), started(1274), opened(1274, 903), observed(903, 1274))
    const question = openWaitOn(db, 1274, 13)
    reduce(db, 'pending', busProjections())
    appendEvent(db, closed(903, true))
    appendEvent(db, event('merge.done', { actor: 'worker:merge:s1', cardId: 1274, pr: 903, head: HEAD, payload: { commit: MAIN, rule: 'auto' } }))
    reduce(db, 'pending', busProjections())
    expect(waits(db).map(each => [each.id, each.need, each.state, each.answer])).toEqual([[question, 'decision', 'closed', 'card #1274 merged']])
    db.close()
  })

  it('the tick closes a decision wait opened on a card that is already merged', () => {
    const db = busWith(admitted(1265), started(1265), opened(1265, 902), event('merge.done', { actor: 'worker:merge:s1', cardId: 1265, pr: 902, head: HEAD, payload: { commit: MAIN, rule: 'auto' } }))
    reduce(db, 'pending', busProjections())
    const wait = openWaitOn(db, 1265, 10)
    reduce(db, 'pending', busProjections())
    expect(closeWaitsOfEndedCardsOn(cardBusOfTheBus(db), '2026-10-09T12:01:00.000Z')).toEqual([wait])
    reduce(db, 'pending', busProjections())
    expect(waits(db).map(each => [each.id, each.state, each.answer])).toEqual([[wait, 'closed', 'card #1265 merged']])
    db.close()
  })

  it('a done owner.wait.close closes the W wait', () => {
    const db = busWith(admitted(1280), downgradeOf(1280))
    reduce(db, 'pending', busProjections())
    const id = waits(db)[0]!.id as string
    expect(id).toMatch(/^W\d+$/)
    const refuse = (): never => {
      throw new Error('closing a wait uses no tool')
    }
    const channel = ownerChannelWith(`${id}: the downgrade is withdrawn`)
    requestFromWindow(windowRequestBus(), db, '2026-10-09T12:00:00.000Z', 'test', { kind: 'owner.wait.close', id, answer: 'the downgrade is withdrawn' })
    requestFromWindow(windowRequestBus(), db, '2026-10-09T12:00:00.000Z', 'test', { kind: 'owner.wait.close', id, answer: 'the downgrade is withdrawn', from: ANSWER_SOURCE })
    const tools = { treeOf: refuse, exists: refuse, cutTree: refuse, dryRunOf: refuse, addDecision: refuse, causeHolds: refuse, closePr: refuse, closeDropped: () => [] }
    expect(new WindowRequests(db, () => new Date('2026-10-09T12:00:00.000Z'), tools, windowRequestBus(), channel).run()).toMatchObject([{ kind: 'refused' }, { kind: 'done' }])
    expect(reduce(db, 'pending', busProjections()).rejected).toBe(0)
    expect(waits(db).map(each => [each.id, each.state, each.answer])).toEqual([[id, 'closed', 'the downgrade is withdrawn']])
    db.close()
  })

  it('a done owner.wait.close leaves the W wait closed in the owner_waits projection', () => {
    const db = busWith(admitted(1262), downgradeOf(1262))
    reduce(db, 'pending', busProjections())
    const id = waits(db)[0]!.id as string
    appendEvent(db, event(OWNER_WAIT_CLOSED, { actor: null, legacy: true, dedupeKey: `${OWNER_WAIT_CLOSED}:${id}`, payload: { id, answer: 'a close the projection never applied' } }))
    reduce(db, 'pending', busProjections())
    expect(waits(db).map(each => each.state)).toEqual(['open'])
    const refuse = (): never => {
      throw new Error('closing a wait uses no tool')
    }
    const tools = { treeOf: refuse, exists: refuse, cutTree: refuse, dryRunOf: refuse, addDecision: refuse, causeHolds: refuse, closePr: refuse, closeDropped: () => [] }
    const channel = ownerChannelWith(`${id}: card #1262 dropped, the wait is void`)
    const requests = new WindowRequests(db, () => new Date('2026-10-09T12:00:00.000Z'), tools, windowRequestBus(), channel)
    requestFromWindow(windowRequestBus(), db, '2026-10-09T12:00:00.000Z', 'test', { kind: 'owner.wait.close', id, answer: 'card #1262 dropped, the wait is void', from: ANSWER_SOURCE })
    requestFromWindow(windowRequestBus(), db, '2026-10-09T12:00:01.000Z', 'test', { kind: 'owner.wait.close', id, answer: 'the same close again', from: ANSWER_SOURCE })
    expect(requests.run().map(outcome => outcome.kind)).toEqual(['done', 'refused'])
    expect(reduce(db, 'pending', busProjections()).rejected).toBe(0)
    expect(waits(db).map(each => [each.id, each.state, each.answer])).toEqual([[id, 'closed', 'card #1262 dropped, the wait is void']])
    db.close()
  })

  it('the round limit wait of a lost re-cut is opened, not rejected', () => {
    const db = newBus()
    const id = openOwnerWait(db, '2026-10-09T12:00:00.000Z', 'policy', { need: 'decision', text: lostRecutWaitText(1290, 904), card: 1290, pr: 904 })
    expect(reduce(db, 'pending', busProjections())).toEqual({ applied: 1, rejected: 0 })
    expect(waits(db)).toEqual([{ id, need: 'decision', command: `construct-answer ${id} "…"`, card_id: 1290, pr: 904, state: 'open', answer: null }])
    db.close()
  })

  it('a card.closed closes an owner wait opened on its card after the merge', () => {
    const db = busWith(admitted(1265), started(1265), opened(1265, 902), event('merge.done', { actor: 'worker:merge:s1', cardId: 1265, pr: 902, head: HEAD, payload: { commit: MAIN, rule: 'auto' } }))
    reduce(db, 'pending', busProjections())
    const wait = openWaitOn(db, 1265, 10)
    reduce(db, 'pending', busProjections())
    expect(waits(db).map(each => each.state)).toEqual(['open'])
    appendEvent(db, event('card.closed', { actor: 'owner', cardId: 1265, pr: 902 }))
    reduce(db, 'pending', busProjections())
    expect(waits(db).map(each => [each.id, each.state, each.answer])).toEqual([[wait, 'closed', 'card #1265 closed']])
    db.close()
  })

  it('a card.moved to a terminal lane closes the owner waits of its card, and a move to a working lane closes none', () => {
    const db = busWith(admitted(1266), admitted(1267))
    const kept = openWaitOn(db, 1266, 11)
    const ended = openWaitOn(db, 1267, 12)
    reduce(db, 'pending', busProjections())
    appendEvent(db, event('card.moved', { actor: 'owner', cardId: 1266, payload: { lane: 'lane-2' } }))
    appendEvent(db, event('card.moved', { actor: 'owner', cardId: 1267, payload: { lane: 'archive' } }))
    reduce(db, 'pending', busProjections())
    expect(waits(db).map(each => [each.id, each.state, each.answer])).toEqual([[kept, 'open', null], [ended, 'closed', 'card #1267 dropped']])
    db.close()
  })

  it('a card admitted after its held downgrade closes the downgrade wait as admitted, and a later downgrade opens a new one', () => {
    const db = busWith(admitted(1216), downgradeOf(1216), admitted(1216))
    reduce(db, 'pending', busProjections())
    expect(waits(db).map(wait => [wait.state, wait.answer])).toEqual([['closed', 'card #1216 admitted']])
    appendEvent(db, downgradeOf(1216))
    reduce(db, 'pending', busProjections())
    expect(waits(db).map(wait => wait.state)).toEqual(['closed', 'open'])
    db.close()
  })

  it('a witness downgrade that names no action for the owner is rejected', () => {
    const db = busWith(event(CARD_WAITING, { cardId: 1216, payload: { reason: WITNESS_DOWNGRADE, actions: [] } }), event(CARD_WAITING, { payload: { reason: WITNESS_DOWNGRADE, actions: ['a'] } }))
    expect(reduce(db, 'pending', busProjections())).toEqual({ applied: 0, rejected: 2 })
    expect(waits(db)).toEqual([])
    db.close()
  })

  it('an owner wait opened for a deferred card is either reduced into owner_waits or refused with a rejected event naming it', () => {
    const db = busWith(event(CARD_DEFERRED, { cardId: 2196, actor: 'owner', payload: {} }))
    const ts = '2026-10-09T12:00:00.000Z'
    const lift = { on: ['decision', 'amend'] as const }
    const named = openOwnerWait(db, ts, 'policy', { need: 'decision', text: 'route the deferred card', command: 'construct-answer #2196 "…"', card: 2196, lift })
    const unnamed = openOwnerWait(db, ts, 'policy', { need: 'decision', text: 'card #2196 is at a dead end', card: 2196, lift })
    reduce(db, 'pending', busProjections())

    for (const id of [named, unnamed]) {
      const reduced = waits(db).some(wait => wait.id === id)
      const refused = rejections(db).some(row => String((row.payload as { reason?: string }).reason).startsWith(`${id} is refused: `))
      expect([id, reduced || refused]).toEqual([id, true])
    }
    expect(waits(db).map(wait => [wait.id, wait.state])).toEqual([[named, 'open']])

    const closed = new WaitLifts(() => new Date(ts), waitLiftParts(db, () => new Date(ts))).step()
    expect(closed).toEqual([expect.stringMatching(new RegExp(`^${unnamed} #2196 refused by the reducer: ${unnamed} is refused: the bus names no owner action`))])
    expect(reduce(db, 'pending', busProjections())).toEqual({ applied: 1, rejected: 0 })
    expect(openBusWait(db, cardReadsOfTheBus(db).closedWaitIds(), ts, 'policy', { need: 'decision', text: 'card #2196 is at a dead end', card: 2196, lift })).not.toBe(unnamed)
    db.close()
  })

  it('a bus wait is never answered by a wait the reducer refused, even before the sweep closes it', () => {
    const db = busWith(event(CARD_DEFERRED, { cardId: 2196, actor: 'owner', payload: {} }))
    const ts = '2026-10-09T12:00:00.000Z'
    const ask = { need: 'decision' as const, text: 'card #2196 is at a dead end', card: 2196, lift: { on: ['decision', 'amend'] as const } }
    const refused = openOwnerWait(db, ts, 'policy', ask)
    reduce(db, 'pending', busProjections())
    expect(rejections(db).some(row => String((row.payload as { reason?: string }).reason).startsWith(`${refused} is refused: `))).toBe(true)

    expect(openBusWait(db, cardReadsOfTheBus(db).closedWaitIds(), ts, 'policy', ask)).not.toBe(refused)
    db.close()
  })

  it('every producer of an owner wait names an owner action the reducer accepts', () => {
    const redRelease = event(RELEASE_RUN, { payload: { run_id: 41, sha: MAIN, conclusion: 'failure', failed_step: 'publish', verdict: RED_RELEASE, steps: [] } })
    const db = busWith(redRelease, event(MAIN_ADVANCED, { payload: { sha: MAIN, ci: RED_CI } }), dependent(2449, 2450), event('card.dropped', { actor: 'owner', cardId: 2450, payload: { lane: 'dropped' } }))
    const ts = '2026-10-09T12:00:00.000Z'
    const released = [...openReleaseWaits(releaseWaitsOfTheBus(db), ts), ...openRedMainWaits(releaseWaitsOfTheBus(db), ts)].map(line => line.slice(0, line.indexOf(':')))
    launchPass(db)
    expect(dependencyAlarms(db)).toEqual([expect.objectContaining({ card: 2449, reason: 'dependency_dropped' })])
    const opened = [
      ...released,
      openOwnerWait(db, ts, 'policy', healWaitAsk('the bus was not healed', path.join('bus', HEAL_FLAG))),
      openOwnerWait(db, ts, 'worker:shift:1', shiftWaitAsk(2448, 'the derived growth of pull request #2063')),
      openOwnerWait(db, ts, 'worker:shift:1', shiftWaitAsk(null, 'the derived growth of a tree with no card')),
      openOwnerWait(db, ts, DEAD_END_ACTOR, deadEndWaitAsk(2451, null, 'card #2451 is at a dead end', cardDecisionCommand(2451))),
      openOwnerWait(db, ts, DEAD_END_ACTOR, deadEndWaitAsk(2452, 905, 'card #2452 is at a dead end', cardDecisionCommand(2452))),
    ]
    reduce(db, 'pending', busProjections())

    expect(released).toHaveLength(2)
    expect(waits(db).filter(wait => wait.card_id === 2449)).toEqual([])
    expect(rejections(db).map(row => String((row.payload as { reason?: string }).reason)).filter(reason => reason.includes('names no owner action'))).toEqual([])
    expect(opened.filter(id => !waits(db).some(wait => wait.id === id))).toEqual([])
    db.close()
  })
})

describe('the launch pass over a queued card whose parent never merges', () => {
  it('a queued card whose parent has no body in the bus raises one dependency_absent alarm that names both', () => {
    const db = busWith(dependent(2449, 2450))
    launchPass(db)
    launchPass(db)

    expect(dependencyAlarms(db)).toEqual([{ card: 2449, reason: 'dependency_absent', detail: expect.stringMatching(/#2449 depends on #2450, .*amend --card 2449 --depends -#2450/) }])
    db.close()
  })

  it('a parent admitted only in the legacy journal is not absent', () => {
    const db = busWith({ ...admitted(2450), legacy: true }, dependent(2449, 2450))
    launchPass(db)

    expect(dependencyAlarms(db)).toEqual([])
    db.close()
  })

  it('a parent the bus admitted, merged or observed merged is not absent', () => {
    const db = busWith(admitted(2450), dependent(2449, 2450), observed(900, 2452), closed(900, true), dependent(2451, 2452))
    launchPass(db)

    expect(dependencyAlarms(db)).toEqual([])
    db.close()
  })
})

describe('the plan journal', () => {
  const plan = (type: string, payload: Record<string, unknown>, actor = 'owner'): BusEvent => event(type, { actor, payload })
  const opening = plan('plan.opened', { id: 'p-045', title: 'Plan 0.45', goal: 'explicit journals', plan_file: '/plans/0.45.md' })

  it('plan events build the plans and plan_items projections, and a replay rebuilds the same rows', () => {
    const db = busWith(
      opening,
      plan('plan.item.added', { plan: 'p-045', item: 'S1', title: 'slice one' }),
      plan('plan.item.added', { plan: 'p-045', item: 'S2', title: 'slice two' }),
      plan('plan.item.added', { plan: 'p-045', item: 'S3', title: 'slice three' }),
      plan('plan.item.linked', { plan: 'p-045', item: 'S1', card: 901 }),
      plan('plan.item.linked', { plan: 'p-045', item: 'S1', card: 902 }),
      plan('plan.item.removed', { plan: 'p-045', item: 'S3' }),
    )
    expect(reduce(db, 'pending', busProjections())).toEqual({ applied: 7, rejected: 0 })
    const rows = (): unknown => [db.prepare('SELECT plan_id, title, goal, plan_file, state FROM plans').all(), db.prepare('SELECT plan_id, item_id, title, cards FROM plan_items ORDER BY item_id').all()]
    expect(rows()).toEqual([
      [{ plan_id: 'p-045', title: 'Plan 0.45', goal: 'explicit journals', plan_file: '/plans/0.45.md', state: 'open' }],
      [{ plan_id: 'p-045', item_id: 'S1', title: 'slice one', cards: '[901,902]' }, { plan_id: 'p-045', item_id: 'S2', title: 'slice two', cards: '[]' }],
    ])
    const first = rows()
    reduce(db, 'pending', busProjections())
    expect(rows()).toEqual(first)
    db.close()
  })

  it('a plan event from anyone but the owner, on a closed plan, on an unknown item or linking a card twice is rejected', () => {
    const db = busWith(
      plan('plan.opened', { id: 'p-x', title: 'X', goal: 'g', plan_file: '/plans/x.md' }, 'netwatch'),
      opening,
      plan('plan.opened', { id: 'p-045', title: 'again', goal: 'g', plan_file: '/plans/0.45.md' }),
      plan('plan.item.linked', { plan: 'p-045', item: 'S9', card: 901 }),
      plan('plan.item.added', { plan: 'p-045', item: 'S1', title: 'slice one' }),
      plan('plan.item.linked', { plan: 'p-045', item: 'S1', card: 901 }),
      plan('plan.item.linked', { plan: 'p-045', item: 'S1', card: 901 }),
      plan('plan.closed', { plan: 'p-045' }),
      plan('plan.item.added', { plan: 'p-045', item: 'S2', title: 'late' }),
      plan('plan.closed', { plan: 'p-045' }),
    )
    expect(reduce(db, 'pending', busProjections())).toEqual({ applied: 4, rejected: 6 })
    expect(rejections(db).map(row => (row.payload as { reason: string }).reason)).toEqual([
      'plan.opened is the owner\'s, not netwatch\'s',
      'plan p-045 was opened before',
      'plan p-045 has no item S9',
      'card 901 is already linked to item S1',
      'plan p-045 is not open',
      'plan p-045 is not open',
    ])
    expect(db.prepare('SELECT state FROM plans').all()).toEqual([{ state: 'closed' }])
    db.close()
  })

  it('card.planned and card.unplanned move one card into and out of an open release, and a replay rebuilds the same rows', () => {
    const db = busWith(
      plan('plan.opened', { id: 'p-045', title: 'Plan 0.45', goal: 'g', plan_file: '/plans/0.45.md', gate: 'VEDETIRUN' }),
      event('card.planned', { actor: 'owner', cardId: 901, payload: { release: 'p-045', card: 901 } }),
      event('card.planned', { actor: 'owner', cardId: 902, payload: { release: 'p-045', card: 902 } }),
      event('card.planned', { actor: 'owner', cardId: 902, payload: { release: 'p-045', card: 902 } }),
      event('card.planned', { actor: 'owner', cardId: 903, payload: { release: 'p-999', card: 903 } }),
      event('card.planned', { actor: 'netwatch', cardId: 904, payload: { release: 'p-045', card: 904 } }),
      event('card.unplanned', { actor: 'owner', cardId: 902, payload: { card: 902 } }),
      event('card.unplanned', { actor: 'owner', cardId: 902, payload: { card: 902 } }),
    )
    expect(reduce(db, 'pending', busProjections())).toEqual({ applied: 4, rejected: 4 })
    expect(rejections(db).map(row => (row.payload as { reason: string }).reason)).toEqual([
      'card 902 is already in release p-045',
      'plan p-999 is not open',
      'card.planned is the owner\'s, not netwatch\'s',
      'card 902 is in no release',
    ])
    const rows = (): unknown => [db.prepare('SELECT plan_id, gate FROM plans').all(), db.prepare('SELECT card_id, release FROM card_releases ORDER BY card_id').all()]
    expect(rows()).toEqual([[{ plan_id: 'p-045', gate: 'VEDETIRUN' }], [{ card_id: 901, release: 'p-045' }]])
    const first = rows()
    reduce(db, 'pending', busProjections())
    expect(rows()).toEqual(first)
    db.close()
  })
})
