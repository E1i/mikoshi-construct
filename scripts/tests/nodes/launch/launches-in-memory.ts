import type { BusEventDraft, BusEventRow } from '../../../core/ports/bus-contract.js'
import type { LaunchEventsQuery, LaunchRepository, LaunchSlices } from '../../../core/repositories/launch-repository.js'
import { NO_DECLARATIONS } from '../../../core/order/overlap.js'

function answers(row: BusEventRow, { types, card, legacy = false }: LaunchEventsQuery): boolean {
  return (types === undefined || types.includes(row.type)) && (card === undefined || row.card_id === card) && (legacy === 'either' || row.legacy === legacy)
}

const NO_SLICES: LaunchSlices = { where: () => NO_SLICES, slice: () => [] }

export function launchesInMemory(rows: readonly BusEventRow[], over: Partial<LaunchRepository> = {}): { launches: LaunchRepository, appended: BusEventDraft[] } {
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
    appendTask: append,
    appendOnCard: (_cards, event) => append(event),
    inTransaction: work => work(),
    cards: () => ({ admittedBodyOf: () => null, cardsWithAState: () => new Map(), closedWaitsOfCard: () => [], openOwnerWaits: () => [], lastHeartbeat: () => null, openWaitPrsOf: () => new Set(), stateEventsOfCardsIn: () => new Map() }),
    holds: () => ({ events: () => [], closedWaitsOfCard: () => [], pathsOutsideTheBody: () => [], tasksOfCard: () => [], tasksOfQueue: () => [] }),
    stoppedState: 'stopped',
    staleAdmission: 'stale_admission',
    generationOfKey: () => undefined,
    replacingAdmission: () => null,
    assertHeld: () => {},
    isStaleLease: () => false,
    completeTask: (_cards, _ts, _lease, outcome) => outcome.forEach(append),
    failTask: (_cards, _ts, _lease, { withdraw }, _silentMs, context = []) => {
      context.forEach(append)
      return withdraw ? 'withdrawn' : 'queued'
    },
    releaseTask: (_cards, _ts, _lease, _reason, context = []) => context.forEach(append),
    childJournal: () => ({ started: () => true, ended: () => true }),
    recordChildStarted: () => true,
    recordChildEnded: () => true,
    ownerWait: () => 'Q1',
    taskOfCard: () => undefined,
    unstartedLeases: () => [],
    stoppedSince: () => false,
    pullRequestSince: () => false,
    continuationsOf: () => 0,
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
    admittedBodies: () => [],
    admittedBodyText: () => null,
    pathsOutsideTheBody: () => [],
    cardOfBranch: () => null,
    releaseOf: () => null,
    planStateOf: () => null,
    cardsOfOpenReleases: () => [],
    inForceDecisions: () => [],
    decisionRecordedAfter: () => false,
    busName: () => 'in-memory',
    overlapDeclarations: () => NO_DECLARATIONS,
    ...over,
  }
  return { launches, appended }
}
