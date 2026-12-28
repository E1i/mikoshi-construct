import type { BusEventDraft, BusEventRow, BusEventsWhere } from '../../core/ports/bus-contract.js'
import type { DeadEndWaitAsk, RoundRepository } from '../../core/repositories/round-repository.js'
import type { DeadEndEvents } from '../../supervisor/dead-ends.js'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { STOPPED_CARD } from '../../core/card/card-automaton.js'
import { BOARD_ALARM, CARD_ADMITTED, CARD_STOPPED, QUESTION_OWNER } from '../../core/events/events.js'
import { DEAD_END, DEAD_END_ACTOR, DeadEnds, UNMEASURED_ROUND_MINUTES } from '../../supervisor/dead-ends.js'

const SUPERVISOR_DIR = path.join(import.meta.dirname, '../../supervisor')
const FILES_OF_THE_ROUNDS_AND_THE_STALLS = ['expected-time.ts', 'session-view.ts', 'dead-ends.ts', 'stalled-sessions.ts']
const CARD = 3165
const STOPPED_AT = Date.parse('2026-12-25T10:00:00.000Z')
const MINUTE_MS = 60_000
const WAIT = 'Q1'
const COMMAND = `the command that decides #${CARD}`

function row(id: number, type: string, data: Record<string, unknown>): BusEventRow {
  return { id, ts: new Date(STOPPED_AT).toISOString(), type, card_id: CARD, pr: null, head: null, dedupe_key: `${type}:${id}`, payload: JSON.stringify(data), actor: 'worker:launch:node-1', legacy: false, data }
}

const JOURNAL = [row(1, CARD_ADMITTED, { decision: 'owner' }), row(2, CARD_STOPPED, { reason: QUESTION_OWNER })]

function selected({ types, since = 0, before = Infinity, ids, newestFirst, limit }: BusEventsWhere = {}): BusEventRow[] {
  const rows = JOURNAL.filter(event => (types?.includes(event.type) ?? true) && event.id > since && event.id < before && (ids?.includes(event.id) ?? true))
  return (newestFirst === true ? [...rows].reverse() : rows).slice(0, limit)
}

function roundsInMemory(underWaits: readonly number[]) {
  const appended: BusEventDraft[] = []
  const asked: DeadEndWaitAsk[] = []
  const rounds: RoundRepository = {
    measuredFrom: () => ({ admitted: [], answered: [], reviewed: [], steps: [], starts: [], beats: [], ends: [] }),
    sessionOfCard: () => ({ start: null, beats: [] }),
    gateRunsOfCard: () => [],
    lastStartsAndEnds: () => ({ starts: [], ends: [] }),
    pushesOfCardFrom: () => [],
    releasesOfCardFrom: () => [],
    append: event => appended.every(known => known.dedupeKey !== event.dedupeKey) && appended.push(event) > 0,
    inTransaction: work => work(),
    byId: id => selected({ ids: [id] })[0] ?? null,
    events: selected,
    ofCard: (card, query) => card === CARD ? selected(query) : [],
    currentHeadOf: () => null,
    openPrOfCard: () => null,
    liftHeldAtOpen: () => null,
    openOwnerWait: (_ts, _actor, ask) => {
      asked.push(ask)
      return WAIT
    },
    tasksOfCard: () => [],
    isLeased: () => false,
    closedWaitIds: () => [],
    cardsUnderOpenWaits: () => ({ cards: [...underWaits], behind: false }),
  }
  return { rounds, appended, asked }
}

function deadEndsAt(minutes: number, underWaits: readonly number[] = []) {
  const { rounds, appended, asked } = roundsInMemory(underWaits)
  const events: DeadEndEvents = {
    rounds,
    lastStopReason: () => QUESTION_OWNER,
    cardsOfUnclosedOwnerWaits: () => [],
    cardsNobodyHolds: () => [{ card: CARD, state: STOPPED_CARD, pr: null, lastEvent: { id: 2, type: CARD_STOPPED, ts: new Date(STOPPED_AT).toISOString() } }],
    latestTaskKey: () => null,
    routedByADecision: () => false,
    unmergedDependencies: () => [],
    holds: { events: () => [] } as unknown as DeadEndEvents['holds'],
  }
  const ends = new DeadEnds(() => new Date(STOPPED_AT + minutes * MINUTE_MS), { decisionCommandOf: card => `the command that decides #${card}`, selecting: () => [], events, relaunchesOnItsAnswer: () => false })
  return { ends, appended, asked }
}

describe('the rounds, the dead ends and the stalls are given a repository', () => {
  it('no file of the rounds and the stalls imports node:sqlite', () => {
    expect(FILES_OF_THE_ROUNDS_AND_THE_STALLS.filter(file => /['"](?:node:)?sqlite['"]/.test(readFileSync(path.join(SUPERVISOR_DIR, file), 'utf8')))).toEqual([])
  })

  it('a dead end is found through a repository that has no database behind it', () => {
    const { ends, appended, asked } = deadEndsAt(UNMEASURED_ROUND_MINUTES + 1)

    expect(ends.found().map(end => end.card)).toEqual([CARD])
    expect(ends.step()).toEqual([expect.stringContaining(`owner wait ${WAIT}`)])
    expect(appended.map(({ dedupeKey, actor }) => ({ dedupeKey, actor }))).toEqual([{ dedupeKey: `${BOARD_ALARM}:${DEAD_END}:${CARD}:2`, actor: DEAD_END_ACTOR }])
    expect(asked).toMatchObject([{ card: CARD, need: 'decision', command: COMMAND }])
    expect(ends.step()).toEqual([])
    expect(asked).toHaveLength(1)
  })

  it('a card within its round time or under an open owner wait is no dead end', () => {
    expect(deadEndsAt(UNMEASURED_ROUND_MINUTES).ends.found()).toEqual([])
    expect(deadEndsAt(UNMEASURED_ROUND_MINUTES + 1, [CARD]).ends.found()).toEqual([])
  })
})
