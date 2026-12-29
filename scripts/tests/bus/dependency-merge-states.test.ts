import type { FakePull } from './github-fake.js'
import type { MergeBench } from './merge-bench.js'
import { existsSync } from 'node:fs'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { BACKFILL_SOURCE } from '../../core/card/backfill-source.js'
import { DROPPED_LANE } from '../../core/card/card-automaton.js'
import { CARD_ADMITTED, CARD_MOVED, CARD_VERIFIED, PR_CLOSED, REVIEW_RECORDED } from '../../core/events/events.js'
import { Rejection, WITHDRAWN } from '../../core/events/stored-event.js'
import { archivePathOf } from '../../core/layout/bus-path.js'
import { cardsNobodyHoldsOn } from '../../core/pr/cards-nobody-holds.js'
import { mergedCards, all as pullRequests } from '../../core/pr/pr-readings.js'
import { roundRepositoryOf } from '../../core/repositories/round-repository.js'
import { AnswerSources } from '../../nodes/answer/duties/source.js'
import { SILENT_MS } from '../../supervisor/liveness-sites.js'
import { answerCandidatesOf, answerPartsOf } from './answer-detection.js'
import { busOnFakeStore, deadEndEventsOnFakeStore, FAILURES_TO_STOP, FakeArchiveStore, mergeReadsOnFakeStore, openOwnerWaitOnFakeStore, registerFakeQueueFunctions, STOPPED, taskKey } from './bus-fake.js'
import { cardBody, MAIN_2, sha } from './github-fake.js'
import { cardBusOnTheFake, cardTransitionsOnTheFake, liveBench, mergeBench, projectionsOnTheFake, taskState } from './merge-bench.js'
import { journalOf, mergeCandidatesOf, RULES } from './merge-detection.js'
import { decisionsInForceAt } from './rules-on.js'
import { detectUpdate, updateCandidatesOf, updateExecutorOf } from './update-detection.js'

const ARCHIVE_STORE = new FakeArchiveStore(DatabaseSync)
const archivedInState = ARCHIVE_STORE.archivedInState(existsSync, archivePathOf)
const mergedOrArchived = (db: DatabaseSync): number[] => [...mergedCards(db), ...archivedInState(db, 'merged')]
const ARCHIVING_RULES = { ...RULES, mergedCards: mergedOrArchived }
const MERGE_RULES = { ...ARCHIVING_RULES, bus: mergeReadsOnFakeStore(Rejection, journalOf, ARCHIVING_RULES) }
const ANSWER = answerPartsOf(ARCHIVING_RULES)
const DEAD_END_PRODUCT = { roundsOf: roundRepositoryOf, cardsOf: cardBusOnTheFake, holdsOf: cardBusOnTheFake, mergedCards: mergedOrArchived, decisionsAt: decisionsInForceAt, openOwnerWait: openOwnerWaitOnFakeStore(Rejection), nobodyHolds: (db: DatabaseSync, heldElsewhere: readonly string[], ignoredActor: string) => cardsNobodyHoldsOn(cardBusOnTheFake(db), heldElsewhere, ignoredActor) }
const { appendEvent, completeTask, dependencyUpdateDueOn, failTask, leaseNext, leaseQueued, queueTask, reduce, unmergedDependenciesOf } = busOnFakeStore(DatabaseSync, Rejection, { archivedMerged: db => archivedInState(db, 'merged') })

const DEPENDENCY_PR = 1756
const DEPENDENCY = DEPENDENCY_PR + 100
const OTHER_DEPENDENCY = 1999
const PR = 1578
const CARD = PR + 100
const OLD_HEAD = sha('a')
const OTHER_HEAD = sha('c')
const UPDATE_ACTOR = 'worker:update:worker-1'

const benches: MergeBench[] = []

afterEach(() => {
  for (const made of benches.splice(0))
    made.close()
  vi.restoreAllMocks()
})

function newBench(): MergeBench {
  const bench = liveBench()
  benches.push(bench)
  vi.spyOn(console, 'log').mockImplementation(() => {})
  return bench
}

function now(bench: MergeBench): string {
  return bench.clock.now().toISOString()
}

function admitted(bench: MergeBench, depends: number[], admission: string, source: Record<string, string> = {}): void {
  appendEvent(bench.db, { ts: now(bench), type: CARD_ADMITTED, actor: 'policy', cardId: CARD, pr: null, head: null, dedupeKey: `${CARD_ADMITTED}:${CARD}:${admission}`, payload: { lane: 'lane-a', decision: 'auto', contour: 'cheap', depends, admission, ...source }, legacy: false })
}

function unmergedOnTheBus(bench: MergeBench, card: number): readonly number[] {
  const unmerged = deadEndEventsOnFakeStore(Rejection, bench.db, DEAD_END_PRODUCT).unmergedDependencies(card)
  expect(unmergedDependenciesOf(bench.db, mergedCards(bench.db), card)).toEqual(unmerged)
  return unmerged
}

function settle(bench: MergeBench): void {
  bench.tick()
  bench.tick()
}

function openDependent(depends: number[], pull: Partial<FakePull> = {}): MergeBench {
  const bench = newBench()
  bench.gitHub.open({ number: DEPENDENCY_PR, head: sha('b') })
  bench.gitHub.open({ number: PR, head: OLD_HEAD, mergeable_state: 'blocked', ...pull })
  admitted(bench, depends, 'admission-1')
  settle(bench)
  return bench
}

function closeTheDependency(bench: MergeBench, merged: boolean): void {
  bench.gitHub.close(DEPENDENCY_PR, merged)
  if (merged)
    bench.gitHub.main = MAIN_2
  settle(bench)
}

function updatesOfThePr(bench: MergeBench): (string | undefined)[] {
  return updateCandidatesOf(bench.db, now(bench)).filter(task => task.pr === PR).map(task => task.head)
}

function answersOfTheCard(bench: MergeBench): (string | undefined)[] {
  return answerCandidatesOf(bench.db, now(bench), ANSWER).filter(task => task.cardId === CARD).map(task => task.head)
}

function updateExecutor(bench: MergeBench): ReturnType<typeof updateExecutorOf> {
  return updateExecutorOf({ cards: cardTransitionsOnTheFake(), silentMs: SILENT_MS, db: bench.db, gitHub: bench.gitHub.client, put: bench.gitHub.put, publish: bench.gitHub.publish, clock: bench.clock.now, settle: () => {} })
}

function updateKey(head: string): string {
  return taskKey({ queue: 'update', cardId: CARD, pr: PR, head })
}

function leasedUpdate(bench: MergeBench, head: string): ReturnType<typeof leaseNext> {
  queueTask(bench.db, now(bench), { queue: 'update', cardId: CARD, pr: PR, head })
  return leaseQueued(bench.db, now(bench), updateKey(head), UPDATE_ACTOR)
}

function failedUntil(bench: MergeBench, head: string, state: typeof WITHDRAWN | typeof STOPPED): void {
  const withdraw = state === WITHDRAWN
  const failures = withdraw ? 1 : FAILURES_TO_STOP
  queueTask(bench.db, now(bench), { queue: 'update', cardId: CARD, pr: PR, head })
  for (let failure = 0; failure < failures; failure++)
    failTask(bench.db, cardTransitionsOnTheFake(), now(bench), leaseQueued(bench.db, now(bench), updateKey(head), UPDATE_ACTOR)!, { reason: 'github_error', withdraw }, SILENT_MS)
  expect(taskState(bench.db, updateKey(head))).toMatchObject({ state })
}

function outcomeOf(result: ReturnType<ReturnType<typeof updateExecutorOf>['update']>): string {
  return result.kind === 'denied' ? `denied ${(result as { denial: { reason: string } }).denial.reason}` : result.kind
}

describe('the settled update that stands in for a dependency-due update', () => {
  it('an update settled on another head of the PR after the dependency merge leaves this head due', () => {
    const bench = openDependent([DEPENDENCY], { review: 'success' })
    closeTheDependency(bench, true)
    completeTask(bench.db, cardTransitionsOnTheFake(), now(bench), leasedUpdate(bench, OTHER_HEAD)!, [])

    expect(dependencyUpdateDueOn(bench.db, mergedCards(bench.db), { card: CARD, pr: PR, head: OLD_HEAD })).toBe(true)
    detectUpdate(bench)
    expect(updatesOfThePr(bench)).toEqual([OLD_HEAD])
  })

  it.each([WITHDRAWN, STOPPED] as const)('an update %s on the head after the dependency merge settles the due update', (state) => {
    const bench = openDependent([DEPENDENCY])
    closeTheDependency(bench, true)
    expect(dependencyUpdateDueOn(bench.db, mergedCards(bench.db), { card: CARD, pr: PR, head: OLD_HEAD })).toBe(true)

    failedUntil(bench, OLD_HEAD, state)

    expect(dependencyUpdateDueOn(bench.db, mergedCards(bench.db), { card: CARD, pr: PR, head: OLD_HEAD })).toBe(false)
  })
})

describe('the admission whose depends stand', () => {
  it('a later backfill admission keeps the depends of the latest real admission', () => {
    const bench = openDependent([DEPENDENCY], { required: 'failure' })
    admitted(bench, [], 'admission-backfill', { source: BACKFILL_SOURCE })
    settle(bench)

    expect(unmergedOnTheBus(bench, CARD)).toEqual([DEPENDENCY])
    expect(answersOfTheCard(bench)).toEqual([OLD_HEAD])
  })
})

describe('the merged cards the composition passes', () => {
  it('hold a pull request on its dependency by the list the rules carry, not by a read of the prs table', () => {
    const bench = openDependent([DEPENDENCY], { review: 'failure' })
    const mergedByTheComposition = answerPartsOf({ ...ARCHIVING_RULES, mergedCards: () => [DEPENDENCY] })

    expect(mergedCards(bench.db)).toEqual([])
    expect(answersOfTheCard(bench)).toEqual([])
    expect(answerCandidatesOf(bench.db, now(bench), mergedByTheComposition).filter(task => task.cardId === CARD).map(task => task.head)).toEqual([OLD_HEAD])
    expect(unmergedDependenciesOf(bench.db, [DEPENDENCY], CARD)).toEqual([])
    expect(unmergedDependenciesOf(bench.db, [], CARD)).toEqual([DEPENDENCY])
  })
})

const CLOSED_DEPENDENCY_PR = 2226

function closedBeforeTheHead(merged: boolean, card = DEPENDENCY): MergeBench {
  const bench = newBench()
  appendEvent(bench.db, { ts: now(bench), type: PR_CLOSED, actor: 'netwatch', cardId: card, pr: CLOSED_DEPENDENCY_PR, head: null, dedupeKey: `${PR_CLOSED}:${CLOSED_DEPENDENCY_PR}:${card}`, payload: { merged }, legacy: false })
  bench.gitHub.open({ number: PR, head: OLD_HEAD, mergeable_state: 'blocked', review: 'failure' })
  admitted(bench, [DEPENDENCY], 'admission-1')
  settle(bench)
  return bench
}

function answersWithNoMergedCardsRead(bench: MergeBench): (string | undefined)[] {
  const noMergedCards = answerPartsOf({ ...ARCHIVING_RULES, mergedCards: () => [] })
  return answerCandidatesOf(bench.db, now(bench), noMergedCards).filter(task => task.cardId === CARD).map(task => task.head)
}

describe('a dependency merged by pr.closed alone', () => {
  it('a dependency closed merged by pr.closed alone does not hold the answer', () => {
    const bench = closedBeforeTheHead(true)

    expect(unmergedDependenciesOf(bench.db, [], CARD)).toEqual([])
    expect(answersWithNoMergedCardsRead(bench)).toEqual([OLD_HEAD])
  })

  it('a dependency closed without a merge still holds the answer', () => {
    const bench = closedBeforeTheHead(false)

    expect(unmergedDependenciesOf(bench.db, [], CARD)).toEqual([DEPENDENCY])
    expect(answersWithNoMergedCardsRead(bench)).toEqual([])
  })

  it('a pr.closed merged on another card does not count for the dependency', () => {
    const bench = closedBeforeTheHead(true, OTHER_DEPENDENCY)

    expect(unmergedDependenciesOf(bench.db, [], CARD)).toEqual([DEPENDENCY])
    expect(answersWithNoMergedCardsRead(bench)).toEqual([])
  })
})

describe('a dependency merged by its prs row alone', () => {
  it('a pr.closed that names no card merges the prs row and lifts the hold of the answer sources', () => {
    const bench = openDependent([DEPENDENCY], { mergeable_state: 'dirty' })
    const sources = new AnswerSources({ answers: cardTransitionsOnTheFake().bus.answers(bench.db), clock: bench.clock.now })
    const lease = { taskKey: taskKey({ queue: 'answer', cardId: CARD, pr: PR, head: OLD_HEAD }), queue: 'answer' as const, cardId: CARD, pr: PR, head: OLD_HEAD, leaseGen: 1, actor: 'worker:answer:worker-1' }
    expect(sources.heldByADependency(lease)).toBe(true)
    expect(sources.dirtyOnHead(lease)).toBe(false)

    appendEvent(bench.db, { ts: now(bench), type: PR_CLOSED, actor: 'netwatch', cardId: null, pr: DEPENDENCY_PR, head: null, dedupeKey: `${PR_CLOSED}:${DEPENDENCY_PR}:no-card`, payload: { merged: true }, legacy: false })
    reduce(bench.db, 'pending', projectionsOnTheFake())

    expect(mergedCards(bench.db)).toEqual([DEPENDENCY])
    expect(unmergedDependenciesOf(bench.db, [], CARD)).toEqual([DEPENDENCY])
    expect(sources.heldByADependency(lease)).toBe(false)
    expect(sources.dirtyOnHead(lease)).toBe(true)
  })
})

describe('a head no dependency merge made due', () => {
  it('a blocked PR of a card with no dependency gets no update', () => {
    const bench = openDependent([])

    expect(dependencyUpdateDueOn(bench.db, mergedCards(bench.db), { card: CARD, pr: PR, head: OLD_HEAD })).toBe(false)
    detectUpdate(bench)
    expect(updatesOfThePr(bench)).toEqual([])
    expect(bench.gitHub.pulls.get(PR)!.head).toBe(OLD_HEAD)
  })

  it('a blocked dependent whose dependency merged before its head was seen gets no update', () => {
    const bench = newBench()
    bench.gitHub.open({ number: DEPENDENCY_PR, head: sha('b') })
    settle(bench)
    closeTheDependency(bench, true)
    bench.gitHub.open({ number: PR, head: OLD_HEAD, mergeable_state: 'blocked' })
    admitted(bench, [DEPENDENCY], 'admission-1')
    settle(bench)

    expect(unmergedOnTheBus(bench, CARD)).toEqual([])
    expect(dependencyUpdateDueOn(bench.db, mergedCards(bench.db), { card: CARD, pr: PR, head: OLD_HEAD })).toBe(false)
    detectUpdate(bench)
    expect(updatesOfThePr(bench)).toEqual([])
    expect(bench.gitHub.pulls.get(PR)!.head).toBe(OLD_HEAD)
  })
})

const MERGING_PR = 970
const MERGING_CARD = MERGING_PR + 100
const REPORTED_DEPENDENCY = 2156

function mergingDependent(): MergeBench {
  const bench = mergeBench()
  benches.push(bench)
  vi.spyOn(console, 'log').mockImplementation(() => {})
  appendEvent(bench.db, { ts: now(bench), type: REVIEW_RECORDED, actor: 'worker:review:reviewer-1', cardId: MERGING_CARD, pr: MERGING_PR, head: OLD_HEAD, dedupeKey: `${REVIEW_RECORDED}:live`, payload: { head: OLD_HEAD, verdict: 'pass', reviewer_session: 'reviewer-1', findings: [] }, legacy: false })
  appendEvent(bench.db, { ts: now(bench), type: CARD_ADMITTED, actor: 'reducer', cardId: MERGING_CARD, pr: null, head: null, dedupeKey: `${CARD_ADMITTED}:${MERGING_CARD}`, payload: { lane: 'lane-1', decision: 'auto', contour: 'cheap', depends: [REPORTED_DEPENDENCY] }, legacy: false })
  bench.gitHub.open({ number: MERGING_PR, review: 'success', body: cardBody(MERGING_PR, 'auto') })
  bench.tick()
  return bench
}

interface Verification {
  cardId: number
  pr: number | null
  report: string | null
  legacy: boolean
}

const A_REPORT_CLOSE: Verification = { cardId: REPORTED_DEPENDENCY, pr: null, report: '.construct/probes/report.md', legacy: false }

function verified(bench: MergeBench, verification: Verification): void {
  const payload = verification.report === null ? { verification: 'code-reading' } : { verification: 'code-reading', report: verification.report }
  appendEvent(bench.db, { ts: now(bench), type: CARD_VERIFIED, actor: 'worker:close:worker-0', cardId: verification.cardId, pr: verification.pr, head: null, dedupeKey: `${CARD_VERIFIED}:${verification.cardId}:${verification.pr}`, payload, legacy: verification.legacy })
}

function closedByReport(bench: MergeBench): void {
  verified(bench, A_REPORT_CLOSE)
}

const VERIFICATIONS_THAT_HOLD: Record<string, Verification> = {
  'a verification with no report': { ...A_REPORT_CLOSE, report: null },
  'a verification against a pull request': { ...A_REPORT_CLOSE, pr: MERGING_PR + 1 },
  'a legacy verification with a report': { ...A_REPORT_CLOSE, legacy: true },
  'a report close of an unrelated card': { ...A_REPORT_CLOSE, cardId: REPORTED_DEPENDENCY + 1 },
}

function droppedOut(bench: MergeBench): void {
  appendEvent(bench.db, { ts: now(bench), type: CARD_MOVED, actor: 'worker:intake:by-hand', cardId: REPORTED_DEPENDENCY, pr: null, head: null, dedupeKey: `${CARD_MOVED}:${REPORTED_DEPENDENCY}`, payload: { lane: DROPPED_LANE }, legacy: false })
}

function mergesOfTheDependent(bench: MergeBench): (number | null | undefined)[] {
  return mergeCandidatesOf(bench.db, now(bench), MERGE_RULES).map(task => task.pr)
}

describe('a dependency that ended without a merge', () => {
  it('a dependency closed by report no longer holds its dependent out of the merge candidates', () => {
    const bench = mergingDependent()
    expect(mergesOfTheDependent(bench)).toEqual([])

    closedByReport(bench)
    droppedOut(bench)
    bench.tick()

    expect(unmergedOnTheBus(bench, MERGING_CARD)).toEqual([])
    expect(mergesOfTheDependent(bench)).toEqual([MERGING_PR])
  })

  it('a dependency dropped without a report still holds its dependent', () => {
    const bench = mergingDependent()

    droppedOut(bench)
    bench.tick()

    expect(unmergedOnTheBus(bench, MERGING_CARD)).toEqual([REPORTED_DEPENDENCY])
    expect(mergesOfTheDependent(bench)).toEqual([])
  })

  it.each(Object.entries(VERIFICATIONS_THAT_HOLD))('%s still holds the dependent', (_, verification) => {
    const bench = mergingDependent()

    verified(bench, verification)
    droppedOut(bench)
    bench.tick()

    expect(unmergedOnTheBus(bench, MERGING_CARD)).toEqual([REPORTED_DEPENDENCY])
    expect(mergesOfTheDependent(bench)).toEqual([])
  })
})

type PrState = 'behind' | 'blocked' | 'clean' | 'unstable' | 'dirty' | 'conflict'
type DependencyState = 'merged' | 'open' | 'closed unmerged' | 'two dependencies'

const PR_STATES: Record<PrState, { pull: Partial<FakePull>, answerInFlight: boolean }> = {
  behind: { pull: { mergeable_state: 'behind', review: 'success', required: 'success' }, answerInFlight: false },
  blocked: { pull: { mergeable_state: 'blocked', review: 'success' }, answerInFlight: false },
  clean: { pull: { mergeable_state: 'clean', review: 'success', required: 'success' }, answerInFlight: false },
  unstable: { pull: { mergeable_state: 'unstable', review: 'success', required: 'success' }, answerInFlight: false },
  dirty: { pull: { mergeable_state: 'dirty', review: 'success' }, answerInFlight: false },
  conflict: { pull: { mergeable_state: 'dirty' }, answerInFlight: true },
}

const DEPENDENCY_STATES: Record<DependencyState, { depends: number[], merged: boolean | null }> = {
  'merged': { depends: [DEPENDENCY], merged: true },
  'open': { depends: [DEPENDENCY], merged: null },
  'closed unmerged': { depends: [DEPENDENCY], merged: false },
  'two dependencies': { depends: [DEPENDENCY, OTHER_DEPENDENCY], merged: true },
}

const UPDATED = 'updated'
const REFUSED_NOT_BEHIND = 'denied not_behind'
const NO_UPDATE = null

const WHAT_THE_BUS_DOES: Record<PrState, Record<DependencyState, typeof UPDATED | typeof REFUSED_NOT_BEHIND | typeof NO_UPDATE>> = {
  behind: { 'merged': UPDATED, 'open': NO_UPDATE, 'closed unmerged': NO_UPDATE, 'two dependencies': NO_UPDATE },
  blocked: { 'merged': UPDATED, 'open': NO_UPDATE, 'closed unmerged': NO_UPDATE, 'two dependencies': NO_UPDATE },
  clean: { 'merged': UPDATED, 'open': NO_UPDATE, 'closed unmerged': NO_UPDATE, 'two dependencies': NO_UPDATE },
  unstable: { 'merged': UPDATED, 'open': NO_UPDATE, 'closed unmerged': NO_UPDATE, 'two dependencies': NO_UPDATE },
  dirty: { 'merged': REFUSED_NOT_BEHIND, 'open': REFUSED_NOT_BEHIND, 'closed unmerged': REFUSED_NOT_BEHIND, 'two dependencies': REFUSED_NOT_BEHIND },
  conflict: { 'merged': NO_UPDATE, 'open': NO_UPDATE, 'closed unmerged': NO_UPDATE, 'two dependencies': NO_UPDATE },
}

const CELLS = (Object.keys(WHAT_THE_BUS_DOES) as PrState[]).flatMap(prState =>
  (Object.keys(WHAT_THE_BUS_DOES[prState]) as DependencyState[]).map(dependencyState => ({ prState, dependencyState, expected: WHAT_THE_BUS_DOES[prState][dependencyState] })),
)

describe('a dependent PR state × its dependency state', () => {
  it.each(CELLS)('$prState × $dependencyState → $expected', ({ prState, dependencyState, expected }) => {
    const pr = PR_STATES[prState]
    const dependency = DEPENDENCY_STATES[dependencyState]
    const bench = openDependent(dependency.depends, pr.pull)
    if (pr.answerInFlight)
      queueTask(bench.db, now(bench), { queue: 'answer', cardId: CARD, pr: PR, head: OLD_HEAD })
    if (dependency.merged !== null)
      closeTheDependency(bench, dependency.merged)
    detectUpdate(bench)

    expect(updatesOfThePr(bench)).toEqual(expected === NO_UPDATE ? [] : [OLD_HEAD])
    expect(answersOfTheCard(bench)).toEqual([])
    const lease = leaseNext(bench.db, pullRequests(bench.db), now(bench), 'update', UPDATE_ACTOR)
    expect(lease === null ? NO_UPDATE : outcomeOf(updateExecutor(bench).update(lease))).toBe(expected)
  })
})

const ARCHIVED_DEPENDENCY_PR = 2280
const ARCHIVED_DEPENDENCY = ARCHIVED_DEPENDENCY_PR + 100
const ARCHIVED_DEPENDENT_PR = 2281
const ARCHIVED_DEPENDENT = ARCHIVED_DEPENDENT_PR + 100
const TWO_DAYS_LATER_MS = 48 * 60 * 60_000

function dependentReadyAfterItsDependencyMerged(): MergeBench {
  const bench = mergeBench()
  benches.push(bench)
  vi.spyOn(console, 'log').mockImplementation(() => {})
  bench.gitHub.open({ number: ARCHIVED_DEPENDENCY_PR, head: sha('b') })
  bench.gitHub.open({ number: ARCHIVED_DEPENDENT_PR, head: OLD_HEAD, mergeable_state: 'clean', required: 'success' })
  admittedOnTheArchivedDependency(bench)
  settle(bench)
  bench.gitHub.close(ARCHIVED_DEPENDENCY_PR, true)
  settle(bench)
  return bench
}

function admittedOnTheArchivedDependency(bench: MergeBench): void {
  appendEvent(bench.db, { ts: now(bench), type: CARD_ADMITTED, actor: 'policy', cardId: ARCHIVED_DEPENDENT, pr: null, head: null, dedupeKey: `${CARD_ADMITTED}:${ARCHIVED_DEPENDENT}:admission-1`, payload: { lane: 'lane-a', decision: 'auto', contour: 'cheap', depends: [ARCHIVED_DEPENDENCY], admission: 'admission-1' }, legacy: false })
}

function dependentAskedForChangesOnAMergedDependency(): MergeBench {
  const bench = mergeBench()
  benches.push(bench)
  vi.spyOn(console, 'log').mockImplementation(() => {})
  bench.gitHub.open({ number: ARCHIVED_DEPENDENCY_PR, head: sha('b') })
  settle(bench)
  bench.gitHub.close(ARCHIVED_DEPENDENCY_PR, true)
  settle(bench)
  bench.gitHub.open({ number: ARCHIVED_DEPENDENT_PR, head: OLD_HEAD, mergeable_state: 'blocked', review: 'failure' })
  admittedOnTheArchivedDependency(bench)
  settle(bench)
  return bench
}

function archiveTheDependencyAs(bench: MergeBench, state: 'merged' | 'dropped'): number {
  const standing = { card: ARCHIVED_DEPENDENCY, state, prs: [ARCHIVED_DEPENDENCY_PR], openPr: false, openWait: false }
  const archived = ARCHIVE_STORE.archiveClosedCards(bench.db, archivePathOf(bench.busPath), () => [standing], bench.clock.now().getTime() + TWO_DAYS_LATER_MS)
  registerFakeQueueFunctions(Rejection, bench.db, mergedOrArchived)
  return archived
}

const LIVE_DEPENDENCY_PR = 2282
const LIVE_DEPENDENCY = LIVE_DEPENDENCY_PR + 100

function dependentOnAnArchivedAndALiveMerge(): MergeBench {
  const bench = mergeBench()
  benches.push(bench)
  vi.spyOn(console, 'log').mockImplementation(() => {})
  bench.gitHub.open({ number: ARCHIVED_DEPENDENCY_PR, head: sha('b') })
  bench.gitHub.open({ number: LIVE_DEPENDENCY_PR, head: sha('d') })
  bench.gitHub.open({ number: ARCHIVED_DEPENDENT_PR, head: OLD_HEAD, mergeable_state: 'blocked', review: 'success' })
  appendEvent(bench.db, { ts: now(bench), type: CARD_ADMITTED, actor: 'policy', cardId: ARCHIVED_DEPENDENT, pr: null, head: null, dedupeKey: `${CARD_ADMITTED}:${ARCHIVED_DEPENDENT}:admission-1`, payload: { lane: 'lane-a', decision: 'auto', contour: 'cheap', depends: [ARCHIVED_DEPENDENCY, LIVE_DEPENDENCY], admission: 'admission-1' }, legacy: false })
  settle(bench)
  bench.gitHub.close(ARCHIVED_DEPENDENCY_PR, true)
  bench.gitHub.close(LIVE_DEPENDENCY_PR, true)
  bench.gitHub.main = MAIN_2
  settle(bench)
  return bench
}

function mergeCandidatesOfTheArchivedDependent(bench: MergeBench): number[] {
  return mergeCandidatesOf(bench.db, now(bench), { ...MERGE_RULES, fastLane: () => true }).map(task => Number(task.pr)).filter(pr => pr === ARCHIVED_DEPENDENT_PR)
}

describe('a dependency whose merge the archive moved out', () => {
  it('a dependency whose merge was archived is not an unmerged dependency', () => {
    const bench = dependentReadyAfterItsDependencyMerged()
    expect(unmergedOnTheBus(bench, ARCHIVED_DEPENDENT)).toEqual([])

    expect(archiveTheDependencyAs(bench, 'merged')).toBe(1)

    expect(mergedCards(bench.db)).not.toContain(ARCHIVED_DEPENDENCY)
    expect(archivedInState(bench.db, 'merged')).toEqual([ARCHIVED_DEPENDENCY])
    expect(unmergedOnTheBus(bench, ARCHIVED_DEPENDENT)).toEqual([])
  })

  it('a ready PR whose dependency merge was archived is a merge candidate', () => {
    const bench = dependentReadyAfterItsDependencyMerged()
    expect(mergeCandidatesOfTheArchivedDependent(bench)).toEqual([ARCHIVED_DEPENDENT_PR])

    expect(archiveTheDependencyAs(bench, 'merged')).toBe(1)

    expect(mergeCandidatesOfTheArchivedDependent(bench)).toEqual([ARCHIVED_DEPENDENT_PR])
  })

  it('a PR asked for changes whose dependency merge was archived is an answer candidate', () => {
    const bench = dependentAskedForChangesOnAMergedDependency()
    const answersOfTheArchivedDependent = (): (string | undefined)[] => answerCandidatesOf(bench.db, now(bench), ANSWER).filter(task => task.cardId === ARCHIVED_DEPENDENT).map(task => task.head)
    expect(answersOfTheArchivedDependent()).toEqual([OLD_HEAD])

    expect(archiveTheDependencyAs(bench, 'merged')).toBe(1)

    expect(answersOfTheArchivedDependent()).toEqual([OLD_HEAD])
  })

  it('a head with one dependency merged and archived and one merged under it and still live is update-due', () => {
    const bench = dependentOnAnArchivedAndALiveMerge()
    const theHead = { card: ARCHIVED_DEPENDENT, pr: ARCHIVED_DEPENDENT_PR, head: OLD_HEAD }
    expect(dependencyUpdateDueOn(bench.db, mergedCards(bench.db), theHead)).toBe(true)

    expect(archiveTheDependencyAs(bench, 'merged')).toBe(1)

    expect(mergedCards(bench.db)).not.toContain(ARCHIVED_DEPENDENCY)
    expect(mergedCards(bench.db)).toContain(LIVE_DEPENDENCY)
    expect(dependencyUpdateDueOn(bench.db, mergedCards(bench.db), theHead)).toBe(true)
  })

  it('a dependency the archive holds as dropped, not merged, still holds the dependent', () => {
    const bench = dependentReadyAfterItsDependencyMerged()
    archiveTheDependencyAs(bench, 'dropped')

    expect(unmergedOnTheBus(bench, ARCHIVED_DEPENDENT)).toEqual([ARCHIVED_DEPENDENCY])
    expect(mergeCandidatesOfTheArchivedDependent(bench)).toEqual([])
  })
})
