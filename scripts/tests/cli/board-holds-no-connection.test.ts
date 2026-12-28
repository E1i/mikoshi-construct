import type { BusCard, BusFacts } from '../../../src/commands/board/bus.js'
import type { BoardFiles } from '../../cli/board-page.js'
import type { BoardPageRepository } from '../../cli/board-page/bus-port.js'
import type { CardReads } from '../../core/card/card-reads.js'
import type { BusEventRow } from '../../core/ports/bus-contract.js'
import type { OpenPass } from '../../core/repositories/board-repository.js'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { boardProjection, busJson } from '../../cli/board-page.js'
import { BoardMemory } from '../../cli/board-page/board-memory.js'
import { MainUpToDate, stalePassCountOf } from '../../cli/board-warnings.js'
import { REVIEW_RECORDED } from '../../core/events/events.js'
import { REVIEW_RULES_VERSION } from '../../nodes/review/review-executor.js'

const CLI_DIR = path.join(import.meta.dirname, '../../cli')
const FILES_OF_THE_BOARD = ['board-page.ts', 'board-root.ts', 'board-warnings.ts', 'board-page/bench.ts', 'board-page/board-bus.ts', 'board-page/bus-port.ts']
const NAMES_A_CONNECTION = /\bnode:sqlite\b|\bDatabaseSync\b/
const CARD = 3175
const PR = 2650
const NOW = new Date('2026-12-25T12:00:00.000Z')
const BUS_PATH = '/no-such-directory/of-the-bus/bus.db'
const LINE = `#${CARD} the-board [implement/contract/M/cheap/auto] · depends — · blocks —`
const TEXT = `card: ${LINE}\nbranch: feat/the-board\ntouches: scripts/cli/board-page.ts\nwho: shift\n\nDraw it from memory.\n`

const SHOWN: BusCard = { id: CARD, state: 'started', stage: 'in work', lane: 'lane-1', line: LINE, since: NOW.toISOString(), body: true, closed: false, closedAt: null }
const FACTS: BusFacts = { at: NOW.toISOString(), goal: null, waits: [], pulse: null, slots: [], cards: [SHOWN], services: [], matrices: [], failure: null, reviewQueue: 0 }

const CARDS: CardReads = {
  cardsWithTheirLines: () => [],
  cardBodyLanes: () => [],
  lanesOfCards: () => new Map(),
  linkedPrs: () => new Map([[CARD, PR]]),
  stateEventsOfCardsIn: () => new Map(),
  lastHeartbeat: () => null,
  openOwnerWaits: () => [],
  cardsWithAState: () => new Map(),
  cardsAmong: () => new Map(),
  closedWaitIds: () => [],
  waitStatesAmong: () => new Map(),
  openWaitEventsByCard: () => new Map(),
  openDecisionWaitsOfCard: () => [],
  ownerWaitOf: () => null,
  openWaitsOfCard: () => [],
  openCardWaits: () => [],
  bodyLineOf: () => null,
  cardsOfWho: () => [],
  cardStatesAmong: () => new Map(),
  stateEventsAmong: () => new Map(),
  standingStopOf: () => null,
  closedWaitTextsOf: () => [],
  closedWaitsOfCard: () => [],
  closedWaitAnswersOfCard: () => [],
  downgradeWaitOpenOn: () => false,
  openWaitPrsOf: () => new Set(),
  admittedBodyOf: () => null,
  dependentsInStateOf: () => [],
}

const BOARD_IN_MEMORY: BoardPageRepository = {
  openPullRequests: () => [],
  cards: () => CARDS,
  bodies: () => ({
    currentBodyOf: card => card === CARD ? { admissionEventId: 1, text: TEXT, textSha: 'a', lane: 'lane-1', state: 'started' } : null,
    textOf: card => card === CARD ? TEXT : null,
    texts: () => [],
    parkedDepends: () => new Map(),
  }),
  witnesses: () => ({ witnessesOn: () => [], witnessFieldsBackfill: () => null }),
  chains: () => ({ admittedText: () => null, versionsFrom: () => [], mergesOf: () => [], lastVerdict: () => null, lastVerification: () => null }),
  catalog: () => ({ isEmpty: () => true, layersByTest: () => new Map(), layersByModule: () => new Map() }),
  rounds: () => ({
    measuredFrom: () => ({ admitted: [], answered: [], reviewed: [], steps: [], starts: [], beats: [], ends: [] }),
    sessionOfCard: () => ({ start: null, beats: [] }),
    gateRunsOfCard: () => [],
    lastStartsAndEnds: () => ({ starts: [], ends: [] }),
    pushesOfCardFrom: () => [],
    releasesOfCardFrom: () => [],
  }),
  planCards: () => ({ bodies: { currentBodyOf: () => null }, cards: CARDS }),
  overhead: () => ({ events: () => [], cardsInStates: () => [] }),
  holds: () => ({ events: () => [], tasksOfCard: () => [], tasksOfQueue: () => [], closedWaitsOfCard: () => [], pathsOutsideTheBody: () => [] }),
  cursor: () => ({ lastEventId: () => 1, eventsSince: () => [], serviceEvents: new Set() }),
  events: () => [],
  slices: () => [],
  headOf: () => null,
  pullRequestsOfCard: () => [PR],
  openPasses: () => [],
  lastEventsOfCardsIn: () => [],
  facts: () => FACTS,
  goal: () => null,
  cardEvents: () => new Map(),
  openTasks: () => [],
  ownerHolds: () => new Map(),
  liveness: () => 'offline',
  glance: () => ({ lastAtMs: null, waits: 0 }),
  version: 1,
  withArchivedCards: facts => facts,
  decisions: () => ({ stale: null, rows: [], at: 0 }),
  launch: { planned: () => [], released: () => [], ownerWaiting: () => [] },
  mutations: { openRecords: () => [], uncheckedRecords: () => [], closedCounts: () => [] },
}

function filesInMemory(): { files: BoardFiles, texts: Map<string, string> } {
  const texts = new Map<string, string>()
  const files: BoardFiles = {
    write: (file, text) => void texts.set(file, text),
    rename: (from, to) => {
      texts.set(to, texts.get(from)!)
      texts.delete(from)
    },
    remove: file => void texts.delete(file),
    list: () => [],
  }
  return { files, texts }
}

describe('the board is given a repository', () => {
  it('no file of the board imports node:sqlite', () => {
    expect(FILES_OF_THE_BOARD.filter(file => NAMES_A_CONNECTION.test(readFileSync(path.join(CLI_DIR, file), 'utf8')))).toEqual([])
  })

  it('a board page is drawn through a repository that has no database behind it', () => {
    const { files, texts } = filesInMemory()
    let builds = 0
    const main = new MainUpToDate(() => ({ status: 599, headers: {}, body: null }), () => 0)
    const projection = boardProjection(BOARD_IN_MEMORY, new BoardMemory({ snapshot: () => ({ readable: false, reason: 'no process table in memory' }) }), BUS_PATH, 1_000, files, '/no-such-directory/handoff.md', main, () => {
      builds += 1
    })

    projection.project(NOW)

    expect(builds).toBe(1)
    expect([...texts.keys()]).toEqual(expect.arrayContaining([projection.file, projection.dataFile]))
    const drawn = [...texts.values()].join('\n')
    expect(drawn).toContain('the-board')
    expect(drawn).toContain('Draw it from memory.')
  })

  it('the JSON of the board links a card to its pull request over a repository in memory', () => {
    expect(JSON.parse(busJson(BOARD_IN_MEMORY, NOW))).toMatchObject({ status: 'live', cards: [{ id: CARD, stage: 'in work', pr: PR, events: [] }], tasks: [] })
  })

  it('an open pass with no verdict of the current rules is counted as stale', () => {
    const openPasses = (): OpenPass[] => [{ pr: PR, head: 'h' }]
    const passUnder = (rules: number): BusEventRow => ({ id: 1, ts: NOW.toISOString(), type: REVIEW_RECORDED, actor: 'worker:review', card_id: CARD, pr: PR, head: 'h', dedupe_key: 'review', payload: '{}', legacy: false, data: { verdict: 'pass', rules_version: rules } })
    expect(stalePassCountOf({ openPasses, events: () => [] })).toBe(1)
    expect(stalePassCountOf({ openPasses, events: () => [passUnder(REVIEW_RULES_VERSION - 1)] })).toBe(1)
    expect(stalePassCountOf({ openPasses, events: () => [passUnder(REVIEW_RULES_VERSION)] })).toBe(0)
  })
})
