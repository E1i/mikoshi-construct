import type { BusEventDraft, BusEventRow } from '../../core/bus-contract.js'
import type { LaunchEventsQuery, LaunchRepository, LaunchSlices } from '../../core/repositories/launch-repository.js'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { BOARD_ALARM, CARD_ADMITTED } from '../../core/events.js'
import { DEPENDENCY_DROPPED, waitOnNeverMergingDependencies } from '../../nodes/launch/dependency-alarms.js'
import { launchCandidates } from '../../nodes/launch/launch-candidates.js'
import { withdrawLegacyLaunchTasks } from '../../nodes/launch/launch-withdraw.js'

const NODE_DIR = path.join(import.meta.dirname, '../../nodes/launch')
const CHOOSES_A_CARD = ['launch-candidates.ts', 'lane-assign.ts', 'dependency-alarms.ts', 'release-scope.ts', 'launch-withdraw.ts', 'host-gate.ts']
const TS = '2026-12-24T10:00:00.000Z'
const LANES = 5
const [BLOCKER, DEPENDENT, FREE, BACKLOG] = [1, 2, 3, 4]

function admitted(cardId: number, touches: string, depends: number[] = []): BusEventRow {
  const after = depends.length === 0 ? '—' : depends.map(each => `#${each}`).join(', ')
  const text = `card: #${cardId} card-${cardId} [implement/netwatch/S/cheap/auto] · depends ${after} · blocks —\nbranch: feat/card-${cardId}\ntouches: ${touches}\ncontinue: stop\nwho: shift\n\nDo the thing.\n`
  const data = { text, depends, contour: 'cheap' }
  return { id: cardId, ts: TS, type: CARD_ADMITTED, actor: 'intake:s1', card_id: cardId, pr: null, head: null, dedupe_key: `admit-${cardId}`, payload: JSON.stringify(data), legacy: false, data } as BusEventRow
}

function answers(row: BusEventRow, { types, card, legacy = false }: LaunchEventsQuery): boolean {
  return (types === undefined || types.includes(row.type)) && (card === undefined || row.card_id === card) && (legacy === 'either' || row.legacy === legacy)
}

const NO_SLICES: LaunchSlices = { where: () => NO_SLICES, slice: () => [] }

function launchesInMemory(rows: readonly BusEventRow[], over: Partial<LaunchRepository> = {}): { launches: LaunchRepository, appended: BusEventDraft[] } {
  const appended: BusEventDraft[] = []
  const events = (query: LaunchEventsQuery): BusEventRow[] => rows.filter(row => answers(row, query))
  const append = (event: BusEventDraft): boolean => appended.push(event) > 0
  const launches: LaunchRepository = {
    events,
    latest: query => events(query).at(-1) ?? null,
    lastPerCard: query => [...new Map(events(query).map(row => [row.card_id, row])).values()],
    slices: () => NO_SLICES,
    fold: ({ start, advance }) => ({
      cursor: () => rows.length,
      state: () => {
        const state = start()
        advance(launches, state, 0, rows.length)
        return state
      },
    }),
    append,
    appendReduced: append,
    inTransaction: work => work(),
    cards: () => ({ admittedBodyOf: () => null, cardsWithAState: () => new Map(), closedWaitsOfCard: () => [], openOwnerWaits: () => [], openWaitPrsOf: () => new Set(), stateEventsOfCardsIn: () => new Map() }),
    holds: () => ({ events: () => [], closedWaitsOfCard: () => [], pathsOutsideTheBody: () => [], tasksOfCard: () => [], tasksOfQueue: () => [] }),
    stoppedState: 'stopped',
    generationOfKey: () => undefined,
    tasksOfQueue: () => [],
    allTasks: () => [],
    currentLane: () => null,
    assignedLane: () => undefined,
    archivedInState: () => [],
    pullRequests: () => [],
    mergedCards: () => [],
    dependencyReadings: () => ({ pullRequests: () => [], journal: () => [] }),
    unsatisfiedDependencies: () => depends => [...depends],
    generationQueuedBy: generation => generation,
    bodyNotFoldedYet: () => false,
    bodyText: () => null,
    releaseOf: () => null,
    planStateOf: () => null,
    cardsOfOpenReleases: () => [],
    inForceDecisions: () => [],
    decisionRecordedAfter: () => false,
    busName: () => 'in-memory',
    ...over,
  }
  return { launches, appended }
}

function chosenFrom(launches: LaunchRepository): number[] {
  return launchCandidates(launches, () => false, () => Date.parse(TS), undefined, [], () => LANES, { free: () => LANES, held: () => null, waiting: () => [] }).map(({ cardId }) => cardId)
}

describe('the readings that choose a card are given a repository', () => {
  it('no file that chooses a card to launch imports node:sqlite', () => {
    expect(CHOOSES_A_CARD.filter(file => /['"](?:node:)?sqlite['"]/.test(readFileSync(path.join(NODE_DIR, file), 'utf8')))).toEqual([])
  })

  it('the launch candidates are derived over a repository that has no database behind it', () => {
    const rows = [admitted(BLOCKER, 'src/a.ts'), admitted(DEPENDENT, 'src/b.ts', [BLOCKER]), admitted(FREE, 'src/c.ts'), admitted(BACKLOG, 'src/a.ts')]
    expect(chosenFrom(launchesInMemory(rows).launches)).toEqual([BLOCKER, FREE])
    expect(chosenFrom(launchesInMemory(rows, { mergedCards: () => [BLOCKER], unsatisfiedDependencies: () => () => [] }).launches)).toEqual([DEPENDENT, FREE, BACKLOG])
    expect(chosenFrom(launchesInMemory(rows, { cardsOfOpenReleases: () => [DEPENDENT] }).launches)).toEqual([BLOCKER])
  })

  it('an alarm on a dropped dependency is written through the repository under its own key', () => {
    const { launches, appended } = launchesInMemory([])
    waitOnNeverMergingDependencies(launches, [{ cardId: DEPENDENT, depends: [BLOCKER] }], { dropped: new Set([BLOCKER]), unsatisfied: () => [] }, { ts: TS, actor: 'policy' })
    expect(appended).toEqual([expect.objectContaining({ type: BOARD_ALARM, ts: TS, actor: 'policy', cardId: DEPENDENT, dedupeKey: `${BOARD_ALARM}:${DEPENDENCY_DROPPED}:${DEPENDENT}:${BLOCKER}` })])
  })

  it('a withdrawal takes the queued and the stopped launch tasks and leaves a leased one', () => {
    const task = (id: number, state: string): ReturnType<LaunchRepository['tasksOfQueue']>[number] => ({ id, task_key: `launch:${id}`, queue: 'launch', card_id: id, pr: null, head: null, state, lease_gen: 0, lease_until: null, failures: 0, event_id: id })
    const { launches, appended } = launchesInMemory([], { tasksOfQueue: () => [task(FREE, 'stopped'), task(DEPENDENT, 'leased'), task(BLOCKER, 'queued')] })
    expect(withdrawLegacyLaunchTasks(launches, TS)).toEqual([`launch:${BLOCKER}`, `launch:${FREE}`])
    expect(appended.map(({ type, cardId }) => [type, cardId])).toEqual([['task.leased', BLOCKER], ['task.failed', BLOCKER], ['task.requeued', FREE], ['task.leased', FREE], ['task.failed', FREE]])
  })
})
