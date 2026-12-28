import type { BusQueueSource } from '../../core/ports/bus-contract.js'
import type { NodeCandidates } from '../../core/repositories/queue-repository.js'
import type { GhCall, GhCaller, PullRequestState } from '../../ports/gh.js'
import type { DeadEndParts } from '../../supervisor/dead-ends.js'
import type { RequestTools } from '../../window/window-requests.js'
import type { FakeTick } from './bus-fake.js'
import type { MergeBench } from './merge-bench.js'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, describe, expect, it } from 'vitest'
import { blocksJsonOfLine } from '../../../src/card/grammar.js'
import { parkingFileText } from '../../../src/card/parking.js'
import { textSha } from '../../../src/card/text-sha.js'
import { selectingNodes } from '../../ci/card-automaton.js'
import { pathsOutsideTheBody } from '../../core/card/card-bodies.js'
import { registerCardFunctions } from '../../core/card/card-functions.js'
import { releaseHoldAndQueueAgainOn } from '../../core/card/card-hold.js'
import { CARD_BLOCKS, ownerQuestionAnsweredOn } from '../../core/decisions/inbox.js'
import { BOARD_ALARM, CARD_ADMITTED, CARD_HELD, CARD_RELEASED, CARD_STOPPED, CARD_TAKEOVER, OWNER_WAIT_OPENED, PR_CLOSED, QUESTION_AGENT, REJECTED } from '../../core/events/events.js'
import { Rejection } from '../../core/events/stored-event.js'
import { cardsNobodyHoldsOn } from '../../core/pr/cards-nobody-holds.js'
import { mergedCards, all as pullRequests, ofCard as pullsOfCard } from '../../core/pr/pr-readings.js'
import { cardBodyReadsOf } from '../../core/repositories/card-body-repository.js'
import { nodeCandidatesOn } from '../../core/repositories/queue-repository.js'
import { roundRepositoryOf } from '../../core/repositories/round-repository.js'
import { cardContract } from '../../intake/card-contract.js'
import { relaunchesOnItsAnswer } from '../../nodes/answer/answered-stop-route.js'
import { launchGenerationOf } from '../../nodes/launch/card-lives.js'
import { launchSource } from '../../nodes/launch/launch-candidates.js'
import { cardDecisionCommand } from '../../policy/shards.js'
import * as gh from '../../ports/gh.js'
import { mergeOfTheCard } from '../../ports/gh.js'
import { DeadEnds, UNMEASURED_ROUND_MINUTES } from '../../supervisor/dead-ends.js'
import { reviewCandidates } from '../../supervisor/derive-queues.js'
import { MERGES_ASKED_PER_STEP, UnrecordedMerges, WaitLifts } from '../../supervisor/wait-lifts.js'
import { requestOf } from '../../window/window-requests.js'
import { ANSWER_QUEUE_SOURCE } from './answer-detection.js'
import { busOnFakeStore, composeBusOnFakeStore, deadEndEventsOnFakeStore, decisionRequestsOnFakeStore, mergeReadingPartsOnFakeStore, openOwnerWaitOnFakeStore, registerFakeQueueFunctions, taskKey, waitLiftPartsOnFakeStore, windowRequestBusOnFakeStore } from './bus-fake.js'
import { sha } from './github-fake.js'
import { BUS_CONTRACT, cardBusOnTheFake, cardTransitionsOnTheFake, eventsOf, LAUNCH_BUS, mergeBench, projectionsOnTheFake, taskState } from './merge-bench.js'
import { candidatesOnTheFake } from './merge-detection.js'
import { decisionsInForceAt } from './rules-on.js'
import { requestFromWindow, WindowRequests } from './window-requests-on.js'

const { inTransaction } = decisionRequestsOnFakeStore(Rejection)
const WINDOW_REQUEST_BUS = windowRequestBusOnFakeStore(Rejection, { contract: BUS_CONTRACT, cardBusOf: cardBusOnTheFake, launch: LAUNCH_BUS })
const { closedPrEvent } = WINDOW_REQUEST_BUS
const { appendEvent, leaseNext, openBus, queueTask, reduce, releaseTask } = busOnFakeStore(DatabaseSync, Rejection)
const composeBus = composeBusOnFakeStore({
  cardFunctions: (db) => {
    registerCardFunctions(db, CARD_BLOCKS, blocksJsonOfLine)
    registerFakeQueueFunctions(Rejection, db, mergedCards)
  },
  questionAnswered: (db, stop) => ownerQuestionAnsweredOn(cardBusOnTheFake(db), stop, cardId => pullsOfCard(db, cardId).filter(row => row.state === 'merged').map(row => row.event_id)),
})
const SOURCES: Readonly<Record<string, BusQueueSource>> = {
  answer: ANSWER_QUEUE_SOURCE,
  launch: launchSource(LAUNCH_BUS.launches, () => Date.now()),
}
const CANDIDATES: readonly NodeCandidates[] = [
  ...Object.entries(SOURCES).map(([node, source]): NodeCandidates => ({ node, selects: (db, ts) => [...(source.requeue?.(db, ts) ?? []).map(row => row.card_id), ...(source.enqueue?.(db, ts) ?? []).map(task => task.cardId)] })),
  { node: 'review', selects: (db, ts) => reviewCandidates(candidatesOnTheFake(db), ts).map(task => task.cardId) },
]

function deadEndParts(db: DatabaseSync): DeadEndParts {
  return {
    decisionCommandOf: cardDecisionCommand,
    selecting: (card, ts) => selectingNodes(nodeCandidatesOn(db, CANDIDATES), ts, card),
    events: deadEndEventsOnFakeStore(Rejection, db, {
      roundsOf: roundRepositoryOf,
      cardsOf: cardBusOnTheFake,
      holdsOf: cardBusOnTheFake,
      mergedCards,
      decisionsAt: decisionsInForceAt,
      openOwnerWait: openOwnerWaitOnFakeStore(Rejection),
      nobodyHolds: (bus, heldElsewhere, ignoredActor) => cardsNobodyHoldsOn(cardBusOnTheFake(bus), heldElsewhere, ignoredActor),
    }),
    relaunchesOnItsAnswer,
  }
}

function waitLiftsTick(db: DatabaseSync, clock: () => Date, caller: GhCaller): FakeTick {
  const merges = new UnrecordedMerges(clock, mergeReadingPartsOnFakeStore(Rejection, db, caller, { cardsOf: cardBusOnTheFake, branchOf: (bus, card) => cardContract(cardBodyReadsOf(bus), cardBusOnTheFake(bus), card)?.branch ?? null, gh }))
  const lifts = new WaitLifts(clock, waitLiftPartsOnFakeStore(Rejection, db, clock, { cardsOf: cardBusOnTheFake, holdsOf: cardBusOnTheFake, mergedCards, decisionsAt: decisionsInForceAt, pathsOutsideTheBody, launchGenerationOf: (bus, card) => launchGenerationOf(LAUNCH_BUS.launches(bus), card) }))
  return { step: () => [...merges.step(), ...lifts.step()] }
}

const CARD = 4537
const PR = 4337
const BRANCH = `feat/card-${CARD}`
const MERGE_COMMIT = sha('c')
const ADMITTED_AT = '2026-11-30T08:00:00.000Z'

function cardsWithAState(db: DatabaseSync): Map<number, string> {
  return cardBusOnTheFake(db).cardsWithAState()
}
const MERGED_AT = '2026-11-30T09:00:00.000Z'
const BEFORE_ADMISSION = '2026-11-29T09:00:00.000Z'
const ADMISSION = `admission-${CARD}`
const LAUNCH = taskKey({ queue: 'launch', cardId: CARD, generation: ADMISSION })
const LATER = new Date(Date.parse(MERGED_AT) + (UNMEASURED_ROUND_MINUTES + 5) * 60_000)

const benches: { close: () => void }[] = []

afterEach(() => {
  for (const bench of benches.splice(0))
    bench.close()
})

function merged(overrides: Partial<PullRequestState> = {}): PullRequestState {
  return { number: PR, headRefName: BRANCH, state: 'MERGED', body: `card: #${CARD}`, mergedAt: MERGED_AT, mergedBy: { login: 'owner' }, mergeCommit: { oid: MERGE_COMMIT }, ...overrides }
}

function ran(value: unknown): GhCall {
  return { kind: 'ran', stdout: JSON.stringify(value), attempts: 1 }
}

function gitHubWith(pulls: readonly PullRequestState[]): GhCaller & { asked: string[][] } {
  const asked: string[][] = []
  const gh = (args: string[]): GhCall => {
    asked.push(args)
    if (args[1] === 'view')
      return ran(pulls.find(pull => String(pull.number) === args[2]) ?? null)
    const head = args[args.indexOf('--head') + 1]
    return ran(pulls.filter(pull => pull.headRefName === head))
  }
  return Object.assign(gh, { asked })
}

function bus(): DatabaseSync {
  const db = composeBus(openBus(':memory:'))
  benches.push({ close: () => db.close() })
  return db
}

function admittedCard(db: DatabaseSync, ts = ADMITTED_AT, card = CARD): void {
  const text = parkingFileText({ card: `#${card} card-${card} [implement/netwatch/S/cheap/auto] · depends — · blocks —`, branch: `feat/card-${card}`, touches: [`scripts/${card}.ts`], continue: 'stop', who: 'shift', body: 'Do the card.' })
  appendEvent(db, { ts, type: CARD_ADMITTED, actor: 'policy', cardId: card, pr: null, head: null, dedupeKey: `${CARD_ADMITTED}:${card}`, payload: { lane: 'lane-a', decision: 'auto', contour: 'cheap', depends: [], admission: `admission-${card}`, text, textSha: textSha(text) }, legacy: false })
}

function benchWithAQueuedLaunch(): MergeBench {
  const bench = mergeBench()
  benches.push(bench)
  admittedCard(bench.db, bench.clock.now().toISOString())
  bench.tick()
  expect(taskState(bench.db, LAUNCH)).toMatchObject({ state: 'queued', lease_gen: 0 })
  return bench
}

function ownerHold(bench: MergeBench): void {
  appendEvent(bench.db, { ts: bench.clock.now().toISOString(), type: CARD_HELD, actor: 'owner', cardId: CARD, pr: null, head: null, dedupeKey: `${CARD_HELD}:${CARD}:1`, payload: { request: 1, reason: 'held until #2574' }, legacy: false })
}

function leaseLaunch(bench: MergeBench): ReturnType<typeof leaseNext> {
  return leaseNext(bench.db, pullRequests(bench.db), bench.clock.now().toISOString(), 'launch', 'worker:launch:worker-1')
}

function launchStatesOfTheCard(db: DatabaseSync): string[] {
  return (db.prepare(`SELECT state FROM tasks WHERE card_id = ? AND queue = 'launch' ORDER BY id`).all(CARD) as { state: string }[]).map(row => row.state)
}

const UNUSED_REQUEST_TOOLS: RequestTools = {
  treeOf: () => '',
  exists: () => false,
  cutTree: () => {},
  dryRunOf: () => null,
  addDecision: () => ({ code: 1, lines: [] }),
  causeHolds: () => null,
  closePr: () => ({ kind: 'refused', detail: 'unused' }) as never,
  closeDropped: () => [],
}

function legacyMergeWait(db: DatabaseSync): string {
  const id = 'Q4'
  appendEvent(db, { ts: ADMITTED_AT, type: OWNER_WAIT_OPENED, actor: 'policy', cardId: CARD, pr: PR, head: null, dedupeKey: `${OWNER_WAIT_OPENED}:${id}`, payload: { id, need: 'merge', text: 'changes .github/workflows/ci.yml, which stays the owner\'s', card: CARD, pr: PR }, legacy: false })
  reduce(db, 'pending', projectionsOnTheFake())
  return id
}

function tick(db: DatabaseSync, gh: GhCaller, at: Date = LATER): string[] {
  const lines = waitLiftsTick(db, () => at, gh).step()
  reduce(db, 'pending', projectionsOnTheFake())
  return lines
}

function stillOpen(db: DatabaseSync, id: string): boolean {
  return cardBusOnTheFake(db).openOwnerWaits().some(wait => wait.id === id)
}

function mergesOfTheCard(db: DatabaseSync): unknown[] {
  return db.prepare(`SELECT pr, card_id FROM events WHERE type = '${PR_CLOSED}' AND card_id = ?`).all(CARD).map(row => ({ ...row }))
}

describe('a card whose pull request merged is closed by the merge and is never launched again', () => {
  it('an admitted card whose pull request merged gets no launch task', () => {
    const bench = mergeBench()
    benches.push(bench)
    admittedCard(bench.db, bench.clock.now().toISOString())
    bench.tick()
    expect(taskState(bench.db, LAUNCH).state).toBe('queued')

    const gh = gitHubWith([merged({ mergedAt: bench.clock.now().toISOString() })])
    expect(tick(bench.db, gh, bench.clock.now())).toEqual([expect.stringContaining(`pull request #${PR} of card #${CARD} merged on GitHub`)])
    bench.tick()
    bench.tick()

    expect(taskState(bench.db, LAUNCH).state).toBe('withdrawn')
    expect(cardsWithAState(bench.db).get(CARD)).toBe('merged')
  })

  it('a card whose pull request merged is closed and raises no dead-end alarm', () => {
    const db = bus()
    admittedCard(db)
    appendEvent(db, { ts: ADMITTED_AT, type: CARD_STOPPED, actor: 'worker:launch:worker-1', cardId: CARD, pr: null, head: null, dedupeKey: `${CARD_STOPPED}:${CARD}`, payload: { reason: QUESTION_AGENT }, legacy: false })
    reduce(db, 'pending', projectionsOnTheFake())
    expect(cardsWithAState(db).get(CARD)).toBe('stopped')

    tick(db, gitHubWith([merged()]))

    expect(mergesOfTheCard(db)).toEqual([{ pr: PR, card_id: CARD }])
    expect(cardsWithAState(db).get(CARD)).toBe('merged')
    expect(new DeadEnds(() => LATER, deadEndParts(db)).step()).toEqual([])
    expect(db.prepare(`SELECT count(*) AS n FROM events WHERE type = '${BOARD_ALARM}'`).get()).toEqual({ n: 0 })
    expect(db.prepare(`SELECT count(*) AS n FROM events WHERE type = '${OWNER_WAIT_OPENED}'`).get()).toEqual({ n: 0 })
  })

  it('an open merge wait whose pull request is merged closes on the next tick', () => {
    const recorded = bus()
    const recordedWait = legacyMergeWait(recorded)
    appendEvent(recorded, closedPrEvent(recorded, MERGED_AT, { pr: PR, cardId: CARD, branch: BRANCH, merged: true, commit: MERGE_COMMIT, mergedBy: 'owner', mergedAt: MERGED_AT }))
    const quiet = gitHubWith([])
    expect(tick(recorded, quiet)).toEqual([expect.stringContaining(`${recordedWait} #${CARD} lifted: pull request #${PR} merged`)])
    expect(stillOpen(recorded, recordedWait)).toBe(false)
    expect(quiet.asked.filter(args => args[1] === 'view')).toEqual([])

    const unseen = bus()
    const unseenWait = legacyMergeWait(unseen)
    const gh = gitHubWith([merged()])
    expect(tick(unseen, gh)).toEqual([
      expect.stringContaining(`pull request #${PR} of card #${CARD} merged on GitHub`),
      expect.stringContaining(`${unseenWait} #${CARD} lifted: pull request #${PR} merged`),
    ])
    expect(stillOpen(unseen, unseenWait)).toBe(false)
    expect(mergesOfTheCard(unseen)).toEqual([{ pr: PR, card_id: CARD }])
    expect(tick(unseen, gh)).toEqual([])
  })

  it('an unmerged pr.closed for a pull request the bus never observed is still rejected', () => {
    const db = bus()
    admittedCard(db)
    appendEvent(db, closedPrEvent(db, MERGED_AT, { pr: PR, cardId: CARD, branch: BRANCH, merged: false, commit: null, mergedBy: null, mergedAt: null }))
    reduce(db, 'pending', projectionsOnTheFake())

    expect(db.prepare(`SELECT json_extract(payload, '$.reason') AS reason FROM events WHERE type = '${REJECTED}'`).all().map(row => ({ ...row }))).toEqual([{ reason: `pr ${PR} was never observed` }])
    expect(pullRequests(db).map(pull => pull.pr)).not.toContain(PR)
    expect(cardsWithAState(db).get(CARD)).not.toBe('merged')
  })

  it('a merged pr.closed for a pull request the bus never observed binds to the card by the event\'s card only, never by its branch', () => {
    const db = bus()
    admittedCard(db)
    appendEvent(db, closedPrEvent(db, MERGED_AT, { pr: PR, cardId: null, branch: BRANCH, merged: true, commit: MERGE_COMMIT, mergedBy: 'owner', mergedAt: MERGED_AT }))
    reduce(db, 'pending', projectionsOnTheFake())

    expect(db.prepare(`SELECT json_extract(payload, '$.reason') AS reason FROM events WHERE type = '${REJECTED}'`).all().map(row => ({ ...row }))).toEqual([{ reason: `pr ${PR} was never observed` }])
    expect(pullRequests(db).map(pull => pull.pr)).not.toContain(PR)
    expect(cardsWithAState(db).get(CARD)).not.toBe('merged')
  })

  it('a merge wait opened with no card stays open when a merged pr.closed of its pull request names no card', () => {
    const db = bus()
    const id = 'Q5'
    appendEvent(db, { ts: ADMITTED_AT, type: OWNER_WAIT_OPENED, actor: 'policy', cardId: null, pr: PR, head: null, dedupeKey: `${OWNER_WAIT_OPENED}:${id}`, payload: { id, need: 'merge', text: 'changes .github/workflows/ci.yml, which stays the owner\'s', card: null, pr: PR }, legacy: false })
    appendEvent(db, closedPrEvent(db, MERGED_AT, { pr: PR, cardId: null, branch: BRANCH, merged: true, commit: MERGE_COMMIT, mergedBy: 'owner', mergedAt: MERGED_AT }))
    reduce(db, 'pending', projectionsOnTheFake())

    expect(pullRequests(db).map(pull => pull.pr)).not.toContain(PR)
    expect(stillOpen(db, id)).toBe(true)
  })
})

describe('a held card has no launch task, and the owner\'s launch goes first', () => {
  it('a held card has no launch task the launch queue leases', () => {
    const bench = benchWithAQueuedLaunch()
    ownerHold(bench)
    bench.tick()

    expect(taskState(bench.db, LAUNCH).state).toBe('withdrawn')
    expect(leaseLaunch(bench)).toBeNull()

    const release = inTransaction(bench.db, () => releaseHoldAndQueueAgainOn(cardBusOnTheFake(bench.db), bench.clock.now().toISOString(), CARD, { dedupeKey: `${CARD_RELEASED}:${CARD}:2`, reason: null, request: 2, after: 'request-2' }))

    expect(release.requeued).toEqual([LAUNCH])
    expect(launchStatesOfTheCard(bench.db)).toContain('queued')
  })

  it('an owner launch task is leased before any derived launch task', () => {
    const bench = benchWithAQueuedLaunch()
    const ownerCard = CARD + 1
    admittedCard(bench.db, bench.clock.now().toISOString(), ownerCard)
    queueTask(bench.db, bench.clock.now().toISOString(), { queue: 'launch', cardId: ownerCard, generation: 'owner-7' })

    expect(leaseLaunch(bench)).toMatchObject({ cardId: ownerCard, taskKey: taskKey({ queue: 'launch', cardId: ownerCard, generation: 'owner-7' }) })
  })

  it('a hold withdraws the derived launch task of the card and never the owner\'s', () => {
    const bench = benchWithAQueuedLaunch()
    const ownerLaunch = taskKey({ queue: 'launch', cardId: CARD, generation: 'owner-7' })
    queueTask(bench.db, bench.clock.now().toISOString(), { queue: 'launch', cardId: CARD, generation: 'owner-7' })
    ownerHold(bench)
    bench.tick()

    expect(taskState(bench.db, LAUNCH).state).toBe('withdrawn')
    expect(taskState(bench.db, ownerLaunch).state).toBe('queued')
  })

  it('a launch task a node leased and released is a bus route, not a launch nobody took', () => {
    const bench = benchWithAQueuedLaunch()
    const lease = leaseLaunch(bench)!
    expect(lease.taskKey).toBe(LAUNCH)
    releaseTask(bench.db, cardTransitionsOnTheFake(), bench.clock.now().toISOString(), lease, 'the launch node let it go')
    expect(taskState(bench.db, LAUNCH)).toMatchObject({ state: 'queued', lease_gen: 1 })

    requestFromWindow(WINDOW_REQUEST_BUS, bench.db, bench.clock.now().toISOString(), 'window-1', requestOf(['takeover', '--card', String(CARD), '--reason', 'the owner lets the window work the tree'])!)

    expect(new WindowRequests(bench.db, bench.clock.now, UNUSED_REQUEST_TOOLS, WINDOW_REQUEST_BUS).run()[0]).not.toMatchObject({ kind: 'done' })
    expect(eventsOf(bench.db, CARD_TAKEOVER)).toEqual([])
    expect(taskState(bench.db, LAUNCH).state).toBe('queued')
  })

  it('a takeover of a card whose only route is a launch task no node ever leased withdraws that task', () => {
    const bench = benchWithAQueuedLaunch()
    requestFromWindow(WINDOW_REQUEST_BUS, bench.db, bench.clock.now().toISOString(), 'window-1', requestOf(['takeover', '--card', String(CARD), '--reason', 'the owner lets the window work the tree'])!)

    expect(new WindowRequests(bench.db, bench.clock.now, UNUSED_REQUEST_TOOLS, WINDOW_REQUEST_BUS).run()[0]).toMatchObject({ kind: 'done' })
    expect(eventsOf(bench.db, CARD_TAKEOVER)).toEqual([expect.objectContaining({ ground: expect.stringContaining('no launch node ever leased') as unknown })])
    expect(taskState(bench.db, LAUNCH).state).toBe('withdrawn')
  })
})

describe('a merge found by branch is the card\'s only when it can be no other card\'s', () => {
  it('a merge before the card was admitted, or naming another card, does not end the card', () => {
    expect(mergeOfTheCard([merged({ mergedAt: BEFORE_ADMISSION })], CARD, ADMITTED_AT)).toBeNull()
    expect(mergeOfTheCard([merged({ body: `card: #${CARD + 1}` })], CARD, ADMITTED_AT)).toBeNull()
    expect(mergeOfTheCard([merged({ state: 'CLOSED', mergedAt: null })], CARD, ADMITTED_AT)).toBeNull()
    expect(mergeOfTheCard([merged(), merged({ number: PR + 1 })], CARD, ADMITTED_AT)).toBeNull()
    expect(mergeOfTheCard([merged({ body: '' })], CARD, ADMITTED_AT)?.number).toBe(PR)
  })

  it('an unmerged card is asked again only after its interval', () => {
    const db = bus()
    admittedCard(db)
    reduce(db, 'pending', projectionsOnTheFake())
    const gh = gitHubWith([])
    const lifts = waitLiftsTick(db, () => LATER, gh)
    lifts.step()
    lifts.step()

    expect(gh.asked).toEqual([['pr', 'list', '--head', BRANCH, '--state', 'merged', '--json', 'number,headRefName,state,body,mergedAt,mergedBy,mergeCommit']])
  })

  it('one step asks GitHub about no more cards than its cap', () => {
    const db = bus()
    for (let card = CARD; card <= CARD + MERGES_ASKED_PER_STEP; card++)
      admittedCard(db, ADMITTED_AT, card)
    reduce(db, 'pending', projectionsOnTheFake())
    const gh = gitHubWith([])
    waitLiftsTick(db, () => LATER, gh).step()

    expect(gh.asked).toHaveLength(MERGES_ASKED_PER_STEP)
  })

  it('a tick does not end a card by a branch merge from before the card was admitted', () => {
    const db = bus()
    admittedCard(db)
    reduce(db, 'pending', projectionsOnTheFake())

    expect(tick(db, gitHubWith([merged({ mergedAt: BEFORE_ADMISSION, body: '' })]))).toEqual([])
    expect(mergesOfTheCard(db)).toEqual([])
    expect(cardsWithAState(db).get(CARD)).not.toBe('merged')
  })

  it('a card with an open merge wait is asked by its pull request and not also by its branch', () => {
    const db = bus()
    admittedCard(db)
    legacyMergeWait(db)
    const gh = gitHubWith([merged({ state: 'OPEN', mergedAt: null, mergedBy: null, mergeCommit: null })])
    waitLiftsTick(db, () => LATER, gh).step()

    expect(gh.asked.map(args => args.slice(0, 3))).toEqual([['pr', 'view', String(PR)]])
  })
})
