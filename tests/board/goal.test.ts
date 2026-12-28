import type { RatchetReading } from '../../src/commands/board/goal.js'
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import process from 'node:process'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, describe, expect, it } from 'vitest'
import { OWNER } from '../../scripts/core/decisions/inbox.js'
import { CARD_ADMITTED, CARD_MOVED, CARD_PLANNED, CARD_UNPLANNED, EVENT_PAYLOADS, PLAN_CLOSED, PLAN_OPENED } from '../../scripts/core/events/events.js'
import { payloadOf, Rejection } from '../../scripts/core/events/stored-event.js'
import { planRepositoryOf } from '../../scripts/core/repositories/plan-repository.js'
import { RECUT_ACTOR } from '../../scripts/policy/round-limit-decision.js'
import { BOARD_PAGE_BUS } from '../../scripts/tests/bus/board-on-fake.js'
import { busOnFakeStore, sessionBusOnFakeStore } from '../../scripts/tests/bus/bus-fake.js'
import { BUS_CONTRACT } from '../../scripts/tests/bus/merge-bench.js'
import { foldPlanEvent } from '../../scripts/window/plan-folds.js'
import { busReaderAt } from '../../src/commands/board/bus.js'
import { droppedLine, goalOf, planLine, RATCHET_FILE, ratchetAt } from '../../src/commands/board/goal.js'
import { readBoard } from '../../src/commands/board/index.js'
import { goalLines } from '../../src/commands/board/screens.js'
import { LORE, PLAIN_LORE } from '../../src/ui/lore/index.js'

const { board: BOARD_BUS } = BOARD_PAGE_BUS
const { byId } = BUS_CONTRACT
const { storedByKey } = sessionBusOnFakeStore(DatabaseSync, Rejection, EVENT_PAYLOADS)
const { appendEvent, openBus } = busOnFakeStore(DatabaseSync, Rejection)

const NOW = new Date('2026-10-22T12:00:00.000Z')
const HOUR = 3_600_000
const PLAN = 'p-045'
const AT_ZERO: RatchetReading = { status: 'read', rows: { 'threshold': 800, 'lines-scope:non-test-code-in-scripts-and-src': 120000, 'gate:bus': 0 } }
const ABOVE_ZERO: RatchetReading = { status: 'read', rows: { 'threshold': 800, 'gate:bus': 3, 'overlaps:bus-read': 0, 'lines-scope:non-test-code-in-scripts-and-src': 120000, 'lines:scripts/cli/board-page.ts': 1900, 'parts-undeclared': 2 } }

function repositoryWith(ratchet: string | null): string {
  const root = mkdtempSync(path.join(tmpdir(), 'construct-board-ratchet-'))
  if (ratchet !== null) {
    mkdirSync(path.join(root, 'contract'))
    writeFileSync(path.join(root, RATCHET_FILE), ratchet)
  }
  return root
}

interface SeedCard {
  state: string | null
  at?: string
  pr?: { pr: number, state: string, at?: string }
  queue?: string
  lane?: string | null
}

const opened: DatabaseSync[] = []

afterEach(() => {
  for (const db of opened.splice(0))
    db.close()
})

function ago(milliseconds: number): string {
  return new Date(NOW.getTime() - milliseconds).toISOString()
}

class Bench {
  readonly file = path.join(mkdtempSync(path.join(tmpdir(), 'construct-board-goal-')), 'bus.db')
  readonly db = openBus(this.file)
  private sequence = 0

  constructor() {
    opened.push(this.db)
  }

  event(type: string, ts: string, payload: Record<string, unknown> = {}, actor = 'netwatch', cardId: number | null = null): number {
    this.sequence += 1
    const dedupeKey = `${type}:${this.sequence}`
    appendEvent(this.db, { ts, type, actor, cardId, pr: null, head: null, dedupeKey, payload, legacy: false })
    return storedByKey(this.db, dedupeKey).id
  }

  plan(type: string, payload: Record<string, unknown>, cardId: number | null = null): this {
    const id = this.event(type, NOW.toISOString(), payload, OWNER, cardId)
    foldPlanEvent(planRepositoryOf(this.db, { byId }), byId(this.db, id)!, { owner: OWNER, recut: RECUT_ACTOR, payloadOf })
    return this
  }

  open(gate?: string): this {
    return this.plan(PLAN_OPENED, { id: PLAN, title: 'Plan 0.45', goal: 'explicit journals', plan_file: '/plans/0.45.md', ...(gate === undefined ? {} : { gate }) })
  }

  planned(...cards: number[]): this {
    for (const card of cards)
      this.plan(CARD_PLANNED, { release: PLAN }, card)
    return this
  }

  card(id: number, seed: SeedCard): this {
    const eventId = this.event('card.state', seed.at ?? ago(48 * HOUR))
    this.db.prepare('INSERT INTO cards (card_id, state, pr, event_id) VALUES (?, ?, ?, ?)').run(id, seed.state, seed.pr?.pr ?? null, eventId)
    this.db.prepare('INSERT INTO card_bodies (card_id, admission_event_id, text, text_sha, lane) VALUES (?, ?, ?, ?, ?)').run(id, eventId, `card ${id}`, `sha-${id}`, seed.lane ?? null)
    if (seed.pr !== undefined)
      this.db.prepare('INSERT INTO prs (pr, card_id, state, event_id) VALUES (?, ?, ?, ?)').run(seed.pr.pr, id, seed.pr.state, this.event('pr.closed', seed.pr.at ?? seed.at ?? ago(48 * HOUR)))
    if (seed.queue !== undefined)
      this.db.prepare('INSERT INTO tasks (task_key, queue, card_id, state, event_id) VALUES (?, ?, ?, ?, ?)').run(`${seed.queue}:${id}`, seed.queue, id, 'leased', eventId)
    return this
  }

  goal(ratchet: RatchetReading = AT_ZERO): NonNullable<ReturnType<typeof goalOf>> {
    const goal = goalOf(this.db, NOW, { ...BOARD_BUS, ratchet: () => ratchet })
    expect(goal).not.toBeNull()
    return goal!
  }
}

describe('the release on the board', () => {
  it('an open release with no card reads merged 0 of 0 with nothing left', () => {
    const goal = new Bench().card(1, { state: 'queued' }).open().goal()
    expect(goal.plans[0]).toMatchObject({ delivered: 0, total: 0, remainder: 0, cards: [] })
    expect(goal.backlog).toBe(1)
  })

  it('three cards, two merged and one in work, leave a remainder of one', () => {
    const bench = new Bench()
      .card(1, { state: 'merged' })
      .card(2, { state: 'closed', pr: { pr: 20, state: 'merged' } })
      .card(3, { state: 'running' })
    const goal = bench.open().planned(1, 2, 3).goal()
    expect(goal.plans[0]).toMatchObject({ delivered: 2, total: 3, remainder: 1, stages: { in_progress: 1, delivered: 2 } })
  })

  it('a dropped card does not grow the total and shows on its own line', () => {
    const goal = new Bench().card(1, { state: 'dropped' }).card(2, { state: 'merged' }).card(3, { state: 'queued', lane: 'archive' }).open().planned(1, 2, 3).goal()
    expect(goal.plans[0]).toMatchObject({ delivered: 1, total: 1, remainder: 0 })
    expect(droppedLine(goal.plans[0]!, PLAIN_LORE)).toBe('dropped 2: #1, #3')
    expect(droppedLine(goal.plans[0]!, LORE)).toBe('dropped 2: #1, #3')
  })

  it('a card with no release is only in the backlog, and plan remove returns it there', () => {
    const bench = new Bench().card(1, { state: 'running' }).card(2, { state: 'queued' }).card(3, { state: 'merged' }).card(4, { state: 'queued', lane: 'archive' })
    expect(bench.open().planned(1).goal()).toMatchObject({ plans: [{ total: 1 }], backlog: 1 })
    bench.plan(CARD_UNPLANNED, {}, 1)
    expect(bench.goal()).toMatchObject({ plans: [{ total: 0 }], backlog: 2 })
  })

  it('plan.closed leaves no bar', () => {
    const bench = new Bench().card(1, { state: 'merged' }).open().planned(1)
    expect(bench.goal().plans).toHaveLength(1)
    bench.plan(PLAN_CLOSED, { plan: PLAN })
    expect(goalOf(bench.db, NOW, BOARD_BUS)).toBeNull()
    expect(goalLines({ at: NOW.toISOString(), goal: goalOf(bench.db, NOW, BOARD_BUS), waits: [], pulse: null, slots: [], cards: [], services: [], matrices: [], failure: null, reviewQueue: 0 }, PLAIN_LORE)).toEqual([])
    expect(bench.db.prepare('SELECT plan_id, state FROM plans').all()).toEqual([{ plan_id: PLAN, state: 'closed' }])
  })

  it('the line reads merged of total, by stage, the remainder, the gate, merged in 24 h and the backlog', () => {
    const bench = new Bench()
      .card(1, { state: 'merged', at: ago(HOUR) })
      .card(2, { state: null, pr: { pr: 20, state: 'merged' }, at: ago(30 * HOUR) })
      .card(3, { state: 'in_review' })
      .card(4, { state: 'queued', queue: 'review' })
      .card(5, { state: 'queued' })
      .card(6, { state: 'changes' })
      .card(9, { state: 'queued' })
    const goal = bench.open('VEDETIRUN').planned(1, 2, 3, 4, 5, 6).goal()
    expect(planLine(goal.plans[0]!, goal.backlog)).toBe('Plan 0.45: merged 2 of 6 · in work 1 · review 2 · queue 1 · remainder 4 · gate VEDETIRUN: open · ratchet: every row 0 · +1 in 24 h · backlog: 1')
  })

  it('plan line lists every ratchet violation row above zero and leaves threshold and lines-scope out', () => {
    const goal = new Bench().card(1, { state: 'merged' }).open('RATCHET').planned(1).goal(ABOVE_ZERO)
    expect(goal.plans[0]!.gate).toEqual({ word: 'RATCHET', status: 'open', ratchet: { status: 'read', violations: [{ row: 'gate:bus', value: 3 }, { row: 'lines:scripts/cli/board-page.ts', value: 1900 }, { row: 'parts-undeclared', value: 2 }] } })
    expect(planLine(goal.plans[0]!, goal.backlog)).toBe('Plan 0.45: merged 1 of 1 · in work 0 · review 0 · queue 0 · remainder 0 · gate RATCHET: open · ratchet: gate:bus 3, lines:scripts/cli/board-page.ts 1900, parts-undeclared 2 · +0 in 24 h · backlog: 0')
  })

  it('the gate is due only when no card is left and every violation row is 0', () => {
    const merged = new Bench().card(1, { state: 'merged' }).open('RATCHET').planned(1)
    expect(merged.goal(AT_ZERO).plans[0]!.gate?.status).toBe('due')
    expect(merged.goal(ABOVE_ZERO).plans[0]!.gate?.status).toBe('open')
    const left = new Bench().card(1, { state: 'running' }).open('RATCHET').planned(1)
    expect(left.goal(AT_ZERO).plans[0]!.gate?.status).toBe('open')
  })

  it('a missing or unreadable ratchet reads as such on the line and the gate stays open', () => {
    const bench = new Bench().card(1, { state: 'merged' }).open('RATCHET').planned(1)
    const absent = bench.goal(ratchetAt(repositoryWith(null)))
    expect(absent.plans[0]!.gate?.status).toBe('open')
    expect(planLine(absent.plans[0]!, absent.backlog)).toContain('gate RATCHET: open · ratchet: contract/ratchet.json absent · ')
    const broken = bench.goal(ratchetAt(repositoryWith('{ not json')))
    expect(broken.plans[0]!.gate?.status).toBe('open')
    expect(planLine(broken.plans[0]!, broken.backlog)).toMatch(/gate RATCHET: open · ratchet: contract\/ratchet\.json unreadable \(.+\) · /)
    expect(ratchetAt(repositoryWith('[1, 2]'))).toEqual({ status: 'unreadable', reason: 'not an object of rows' })
    expect(ratchetAt(repositoryWith('{"gate:bus": "3"}'))).toEqual({ status: 'unreadable', reason: 'row gate:bus is not a number' })
    expect(ratchetAt(repositoryWith('{"threshold": 800, "gate:bus": 0}'))).toEqual({ status: 'read', rows: { 'threshold': 800, 'gate:bus': 0 } })
  })

  it('a plan with no gate word reads gate not set and reads no ratchet', () => {
    const bench = new Bench().card(1, { state: 'merged' }).open().planned(1)
    const unread = (): RatchetReading => {
      throw new Error('the ratchet is read for no gate')
    }
    const goal = goalOf(bench.db, NOW, { ...BOARD_BUS, ratchet: unread })!
    expect(planLine(goal.plans[0]!, goal.backlog)).toContain('· gate: not set ·')
  })

  it('the board reads the ratchet of the repository it reads, not of the folder it runs in', () => {
    const bench = new Bench().card(1, { state: 'merged' }).open('RATCHET').planned(1)
    const repository = repositoryWith('{"threshold": 800, "lines-scope:all": 9, "gate:bus": 0, "overlaps:bus-read": 4}')
    const reading = readBoard(repository, BOARD_BUS, { all: false, staleHours: 4, prs: undefined, readStdin: () => '', now: NOW, bus: busReaderAt(bench.file, () => NOW) })
    expect(reading.bus?.status).toBe('read')
    const goal = reading.bus?.status === 'read' ? reading.bus.facts.goal : null
    expect(goal?.plans[0]?.gate).toEqual({ word: 'RATCHET', status: 'open', ratchet: { status: 'read', violations: [{ row: 'overlaps:bus-read', value: 4 }] } })
    expect(BOARD_BUS.ratchet?.()).toEqual(ratchetAt(process.cwd()))
  })

  it('the ratchet is read once for every open plan', () => {
    const bench = new Bench().card(1, { state: 'merged' }).card(2, { state: 'merged' })
    bench.plan(PLAN_OPENED, { id: 'p-044', title: 'Plan 0.44', goal: 'earlier', plan_file: '/plans/0.44.md', gate: 'FIRST' })
    bench.plan(CARD_PLANNED, { release: 'p-044' }, 2)
    let reads = 0
    const counted = (): RatchetReading => {
      reads += 1
      return AT_ZERO
    }
    const goal = goalOf(bench.open('SECOND').planned(1).db, NOW, { ...BOARD_BUS, ratchet: counted })!
    expect(goal.plans.map(plan => plan.gate?.status)).toEqual(['due', 'due'])
    expect(reads).toBe(1)
  })

  it('a bus without the release tables has no goal', () => {
    const bench = new Bench()
    bench.db.exec('DROP TABLE card_releases;')
    expect(goalOf(bench.db, NOW, BOARD_BUS)).toBeNull()
  })

  it('a bus with an open plan but only one of the two release tables has no goal', () => {
    const bench = new Bench().card(1, { state: 'queued' }).open()
    bench.db.exec('DROP TABLE card_releases;')
    expect(goalOf(bench.db, NOW, BOARD_BUS)).toBeNull()
  })

  it('a card whose pull request merged in the last 24 h counts by the merge, not by its own older state event', () => {
    const bench = new Bench().card(1, { state: 'closed', pr: { pr: 10, state: 'merged', at: ago(HOUR) }, at: ago(48 * HOUR) })
    expect(bench.open().planned(1).goal().plans[0]).toMatchObject({ delivered: 1, deliveredRecently: 1 })
  })

  it('the lane of the last card.admitted or card.moved wins over the lane of the card body', () => {
    const bench = new Bench()
      .card(1, { state: 'queued' })
      .card(2, { state: 'queued', lane: 'archive' })
    bench.event(CARD_ADMITTED, ago(3 * HOUR), { lane: 'lane-1' }, 'policy', 1)
    bench.event(CARD_MOVED, ago(2 * HOUR), { lane: 'archive', from: null, to: null, bodySha: 'moved' }, 'policy', 1)
    bench.event(CARD_MOVED, ago(2 * HOUR), { lane: 'lane-1', from: null, to: null, bodySha: 'moved' }, 'policy', 2)
    const goal = bench.open().planned(1, 2).goal()
    expect(goal.plans[0]).toMatchObject({ total: 1, cards: [{ card: 1, mark: 'dropped' }, { card: 2, mark: 'queued' }] })
  })

  it('a card of a closed plan stays in the backlog', () => {
    const bench = new Bench().card(1, { state: 'queued' }).card(2, { state: 'queued' })
    bench.plan(PLAN_OPENED, { id: 'p-044', title: 'Plan 0.44', goal: 'earlier', plan_file: '/plans/0.44.md' })
    bench.plan(CARD_PLANNED, { release: 'p-044' }, 2)
    bench.plan(PLAN_CLOSED, { plan: 'p-044' })
    expect(bench.open().planned(1).goal()).toMatchObject({ plans: [{ total: 1 }], backlog: 1 })
  })

  it('a card with two open tasks is staged by the newest one', () => {
    const bench = new Bench().card(1, { state: 'queued', queue: 'answer' })
    bench.db.prepare('INSERT INTO tasks (task_key, queue, card_id, state, event_id) VALUES (?, ?, ?, ?, ?)').run('review:1', 'review', 1, 'queued', bench.event('task.enqueued', ago(HOUR)))
    expect(bench.open().planned(1).goal().plans[0]).toMatchObject({ stages: { review: 1, in_progress: 0 } })
  })
})
