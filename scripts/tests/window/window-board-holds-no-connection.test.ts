import type { StoredEvent } from '../../core/events/stored-event.js'
import type { PlanRepository } from '../../core/repositories/plan-repository.js'
import type { PlanCardReads, WindowCountRepository } from '../../core/repositories/window-board-repository.js'
import type { LedgerEvent } from '../../window/card-overhead.js'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { CARD_ADMITTED, CARD_PLANNED, CARD_SESSION_ENDED, CARD_STARTED, GATE_RUN, PLAN_CLOSED } from '../../core/events/events.js'
import { payloadOf } from '../../core/events/stored-event.js'
import { WindowOverhead } from '../../window/board.js'
import { runCardMeasure } from '../../window/card-measure.js'
import { planMarkdown } from '../../window/plan-export.js'
import { foldPlanEvent } from '../../window/plan-folds.js'
import { IN_FLIGHT_CARDS } from '../../window/watch.js'
import { windowOf } from '../../window/window.js'

const WINDOW_DIR = path.join(import.meta.dirname, '../../window')
const FILES_OF_THE_BOARD_AND_THE_PLAN = ['board.ts', 'plan-folds.ts', 'plan-export.ts', 'card-measure.ts', 'window.ts']
const CARD = 3170
const NAMELESS = 3171
const RELEASE = 'factory-0.53.0'
const NOW = Date.parse('2026-12-25T12:00:00.000Z')
const MINUTE_MS = 60_000
const PARTS = { owner: 'owner', recut: 'recut', payloadOf }

const PLAN_CARDS: PlanCardReads = {
  bodies: {
    currentBodyOf: card => card === CARD
      ? { admissionEventId: 1, text: `card: #${CARD} the-board [implement/contract/M/cheap/auto] · depends — · blocks —\nbranch: feat/the-board\ntouches: scripts/window/board.ts\nwho: shift\n\nDo it.\n`, textSha: 'a', lane: 'lane-1', state: 'queued' }
      : null,
  },
  cards: { lastHeartbeat: () => null },
}

function planInMemory(actor: string): { plan: PlanRepository, releases: Map<number, string> } {
  const releases = new Map<number, string>()
  const open = new Set([RELEASE])
  const plan: PlanRepository = {
    actorOf: () => actor,
    isKnown: planId => planId === RELEASE,
    isOpen: planId => open.has(planId),
    open: () => {},
    setGate: () => {},
    close: planId => void open.delete(planId),
    cardsOfItem: () => null,
    addItem: () => {},
    linkCards: () => {},
    removeItem: () => {},
    releaseOf: card => releases.get(card) ?? null,
    putIntoRelease: (card, release) => void releases.set(card, release),
    takeOutOfRelease: card => void releases.delete(card),
  }
  return { plan, releases }
}

function planEvent(type: string, payload: Record<string, unknown>, card: number | null = null): StoredEvent {
  return { id: 1, ts: new Date(NOW).toISOString(), type, card_id: card, pr: null, head: null, dedupe_key: type, payload: JSON.stringify(payload) }
}

function ledgerEvent(id: number, minutesAgo: number, type: string, data: Record<string, unknown> = {}): LedgerEvent {
  return { id, ts: new Date(NOW - minutesAgo * MINUTE_MS).toISOString(), type, card_id: CARD, pr: null, data }
}

describe('the board of a window, its plan and its counts are given a repository', () => {
  it('no file of the window board and the plan imports node:sqlite', () => {
    expect(FILES_OF_THE_BOARD_AND_THE_PLAN.filter(file => /['"](?:node:)?sqlite['"]|\bDatabaseSync\b/.test(readFileSync(path.join(WINDOW_DIR, file), 'utf8')))).toEqual([])
  })

  it('a plan is exported through a repository that has no database behind it', () => {
    const release = { title: 'Factory 0.53', goal: 'a repository, not a connection', line: 'merged 0 of 2', sections: [{ heading: 'merged', cards: [] }, { heading: 'queue', cards: [CARD, NAMELESS] }] }

    expect(planMarkdown(PLAN_CARDS, release)).toBe(`# Factory 0.53\n\na repository, not a connection\n\nmerged 0 of 2\n\n## queue (2)\n\n- #${CARD} the-board\n- #${NAMELESS}\n`)
  })

  it('the fold keeps its rules over a repository in memory', () => {
    const { plan, releases } = planInMemory(PARTS.owner)
    foldPlanEvent(plan, planEvent(CARD_PLANNED, { release: RELEASE }, CARD), PARTS)
    expect([...releases]).toEqual([[CARD, RELEASE]])
    expect(() => foldPlanEvent(plan, planEvent(CARD_PLANNED, { release: RELEASE }, CARD), PARTS)).toThrow(`card ${CARD} is already in release ${RELEASE}`)

    foldPlanEvent(plan, planEvent(PLAN_CLOSED, { plan: RELEASE }), PARTS)
    expect(() => foldPlanEvent(plan, planEvent(CARD_PLANNED, { release: RELEASE }, NAMELESS), PARTS)).toThrow(`plan ${RELEASE} is not open`)

    const stranger = planInMemory('worker:intake')
    expect(() => foldPlanEvent(stranger.plan, planEvent(CARD_PLANNED, { release: RELEASE }, CARD), PARTS)).toThrow('is the owner\'s, not worker:intake\'s')
    expect([...stranger.releases]).toEqual([])
  })

  it('the completions are counted over a repository in memory', () => {
    const counts: WindowCountRepository = {
      completionsNewestFirst: () => [{ id: 9, card_id: CARD, pr: 1, head: 'h' }],
      detectionBefore: (_queue, key, before) => ({ id: before - 1, data: { key, via: 'event', outcome: 'queued' } }),
      tasksOf: queue => [{ id: 1, card_id: CARD, pr: 1, head: 'h', task_key: `${queue}:1` }],
      equivalenceTicksOf: (_queue, from) => [{ id: from, fields: { only_node: ['merge:1'], only_derive: [] } }, { id: from + 1, fields: {} }],
    }

    expect(windowOf(counts, 'merge')).toEqual({ queue: 'merge', run: [{ key: 'merge:1', completion: 9, detected: 8, tasks: 1 }], stop: null, ticks: 2, oneSided: [{ id: 8, only_node: ['merge:1'], only_derive: [] }] })
  })

  it('the overhead is read once for a moment over a repository in memory, from the cards in flight', () => {
    const rows = [
      ledgerEvent(1, 61, CARD_ADMITTED, { text: `#${CARD} the-board [implement/contract/M/cheap/auto] · depends —` }),
      ledgerEvent(2, 60, CARD_STARTED),
      ledgerEvent(3, 50, CARD_SESSION_ENDED),
      ledgerEvent(4, 20, GATE_RUN, { seconds: 1_800 }),
    ]
    const asked: (readonly string[])[] = []
    const overhead = new WindowOverhead({
      events: query => rows.filter(row => query.types.includes(row.type) && (query.since === undefined || row.id > query.since)),
      cardsInStates: (states) => {
        asked.push(states)
        return [CARD]
      },
    })

    expect(overhead.readingAt(new Date(NOW)).cards).toMatchObject([{ card: CARD, workMs: 10 * MINUTE_MS, gatesMs: 30 * MINUTE_MS }])
    expect(overhead.warningLinesAt(new Date(NOW))).toEqual([expect.stringContaining(`#${CARD} pipeline 30 min`)])
    expect(asked).toEqual([IN_FLIGHT_CARDS])
    overhead.warningLinesAt(new Date(NOW + MINUTE_MS))
    expect(asked).toHaveLength(2)
  })

  it('the measure closes the journal it opened, a failed reading included', () => {
    const closed: string[] = []
    const measure = (events: () => never[]): number => runCardMeasure(busPath => ({ events, close: () => closed.push(busPath) }), ['--before', 'b', '--after', 'a'], 'bus.db', () => {})
    expect(measure(() => [])).toBe(0)
    expect(() => measure(() => {
      throw new Error('unreadable')
    })).toThrow('unreadable')
    expect(closed).toEqual(['bus.db', 'bus.db'])
  })
})
