import type { CardTreeTools } from '../../nodes/answer/card-tree.js'
import type { AnswerRun } from '../../nodes/answer/duties/index.js'
import type { RequestOutcome, RequestTools } from '../../window/window-requests.js'
import type { Lease } from './bus-fake.js'
import type { MergeBench } from './merge-bench.js'
import { existsSync, mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, describe, expect, it } from 'vitest'
import { textSha } from '../../../src/card/text-sha.js'
import { CLOSED_CARD } from '../../core/card/card-automaton.js'
import { CARD_ADMITTED, CARD_CLOSED, CARD_CONTINUED, CARD_HELD, CARD_RELEASED, CARD_SESSION_ENDED, CARD_STARTED, CARD_STOPPED, CARD_TAKEOVER, CARD_VERIFIED, PR_CLOSED, PR_OPENED, QUESTION_AGENT, QUESTION_OWNER, SESSION_HEARTBEAT, WITNESS_RECORDED } from '../../core/events/events.js'
import { Rejection } from '../../core/events/stored-event.js'
import { all as pullRequests } from '../../core/pr/pr-readings.js'
import { answerPullReadsOf } from '../../core/repositories/answer-repository.js'
import { ownerHoldOf } from '../../nodes/answer/answer-source.js'
import { claudeAnswerer } from '../../nodes/answer/answerer.js'
import { WITNESS_RUN_ASKED } from '../../policy/witness-denial.js'
import { closedPrOf } from '../../ports/snapshot.js'
import { SILENT_MS } from '../../supervisor/liveness-sites.js'
import { STARTER_ACTOR } from '../../window/window-prs.js'
import { requestOf, TAKEOVER_AFTER_MINUTES } from '../../window/window-requests.js'
import { claudeClient } from '../client/claude-client.js'
import { AnswerExecutorOnTheFake as AnswerExecutor } from './answer-detection.js'
import { busOnFakeStore, decisionEventReadsOnFakeStore, windowRequestBusOnFakeStore } from './bus-fake.js'
import { recordDecision } from './decisions-on.js'
import { cardBody, MAIN_2, REPO, sha } from './github-fake.js'
import { BUS_CONTRACT, cardBusOnTheFake, cardTransitionsOnTheFake, eventsOf, LAUNCH_BUS, mergeBench, projectionsOnTheFake } from './merge-bench.js'
import { requestFromWindow, WindowRequests } from './window-requests-on.js'
import { witnessCandidatesOf } from './witness-detection.js'

const DECISION_EVENT_READS = decisionEventReadsOnFakeStore(DatabaseSync, Rejection)
const WINDOW_REQUEST_BUS = windowRequestBusOnFakeStore(Rejection, { contract: BUS_CONTRACT, cardBusOf: cardBusOnTheFake, launch: LAUNCH_BUS })
const { appendEvent, failTask, leaseNext, queueTask, reduce } = busOnFakeStore(DatabaseSync, Rejection)
const { cardBodyShaOfCard, closedPrEvent } = WINDOW_REQUEST_BUS

const CARD = 905
const PR_OF_THE_CARD = CARD - 100
const TOUCHED = 'scripts/a.ts'
const REASON = 'the owner stop has no lift and the bus has no route'
const MINUTE = 60_000

const benches: MergeBench[] = []
const roots: string[] = []

afterEach(() => {
  for (const made of benches.splice(0))
    made.close()
  for (const root of roots.splice(0))
    rmSync(root, { recursive: true, force: true })
})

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

interface Card {
  made: MergeBench
  trees: string
}

function startedCard(): Card {
  const made = mergeBench()
  benches.push(made)
  const trees = mkdtempSync(path.join(tmpdir(), 'bus-takeover-'))
  roots.push(trees)
  const worktree = path.join(trees, `mc-${CARD}`)
  mkdirSync(worktree)
  const ts = made.clock.now().toISOString()
  const text = `card: #${CARD} card-${CARD} [implement/netwatch/S/cheap/auto] · depends — · blocks —\nbranch: feat/card-${CARD}\ntouches: ${TOUCHED}\ncontinue: stop\nwho: shift\n\nAnswer it.\n`
  appendEvent(made.db, { ts, type: CARD_ADMITTED, actor: 'worker:intake:by-hand', cardId: CARD, pr: null, head: null, dedupeKey: `${CARD_ADMITTED}:body:${CARD}`, payload: { card: `#${CARD}`, lane: 'lane-1', text, textSha: textSha(text) }, legacy: false })
  appendEvent(made.db, { ts, type: CARD_STARTED, actor: 'worker:launch:launch-1', cardId: CARD, pr: null, head: null, dedupeKey: `${CARD_STARTED}:${CARD}`, payload: { session: 'card-session-1', worktree, branch: `feat/card-${CARD}`, base: sha('1') }, legacy: false })
  return { made, trees }
}

function stopped(made: MergeBench, reason: string, dedupe = 'first'): void {
  appendEvent(made.db, { ts: made.clock.now().toISOString(), type: CARD_STOPPED, actor: 'worker:launch:launch-1', cardId: CARD, pr: null, head: null, dedupeKey: `${CARD_STOPPED}:${CARD}:${dedupe}`, payload: { reason, detail: `a question on card #${CARD}` }, legacy: false })
}

function sessionSign(made: MergeBench, type: typeof CARD_CONTINUED | typeof SESSION_HEARTBEAT): void {
  appendEvent(made.db, { ts: made.clock.now().toISOString(), type, actor: 'worker:launch:launch-1', cardId: CARD, pr: null, head: null, dedupeKey: `${type}:${CARD}`, payload: { session: 'card-session-1' }, legacy: false })
}

function sessionEnded(made: MergeBench): void {
  appendEvent(made.db, { ts: made.clock.now().toISOString(), type: CARD_SESSION_ENDED, actor: 'worker:launch:launch-1', cardId: CARD, pr: null, head: null, dedupeKey: `${CARD_SESSION_ENDED}:${CARD}`, payload: { session: 'card-session-1', pgid: 1, stopped: false, detail: 'ended' }, legacy: false })
}

function prOpened(made: MergeBench): void {
  appendEvent(made.db, { ts: made.clock.now().toISOString(), type: PR_OPENED, actor: 'worker:shift:shift-1', cardId: CARD, pr: PR_OF_THE_CARD, head: null, dedupeKey: `${PR_OPENED}:${CARD}:${PR_OF_THE_CARD}`, payload: { pr: PR_OF_THE_CARD }, legacy: false })
}

function ownerStoppedCard(): Card {
  const card = startedCard()
  stopped(card.made, QUESTION_OWNER)
  card.made.tick()
  return card
}

function request(made: MergeBench, argv: string[]): RequestOutcome {
  requestFromWindow(WINDOW_REQUEST_BUS, made.db, made.clock.now().toISOString(), 'window-1', requestOf(argv)!)
  return new WindowRequests(made.db, made.clock.now, UNUSED_REQUEST_TOOLS, WINDOW_REQUEST_BUS).run()[0]!
}

function takeover(made: MergeBench): RequestOutcome {
  return request(made, ['takeover', '--card', String(CARD), '--reason', REASON])
}

function heldOrTakenOver(made: MergeBench): unknown[] {
  return [...eventsOf(made.db, CARD_HELD), ...eventsOf(made.db, CARD_TAKEOVER)]
}

function leaseAnswer(made: MergeBench): Lease {
  return leaseNext(made.db, pullRequests(made.db), made.clock.now().toISOString(), 'answer', 'worker:answer:worker-1')!
}

function answerStatesOf(made: MergeBench): string[] {
  const rows = made.db.prepare(`SELECT state FROM tasks WHERE card_id = ? AND queue = 'answer'`).all(CARD) as { state: string }[]
  return rows.map(row => row.state)
}

function agentStoppedCard(): Card {
  const card = startedCard()
  stopped(card.made, QUESTION_AGENT)
  sessionEnded(card.made)
  return card
}

function answerExecutor({ made, trees }: Card): AnswerExecutor {
  const cardTrees: CardTreeTools = { home: trees, exists: existsSync, branchOf: pr => `feat/card-${pr}`, recreate: () => {}, bringTo: () => {} }
  let head = sha('a')
  const answerer = claudeAnswerer(path.join(trees, 'answers'), {
    client: claudeClient,
    cardText: () => null,
    available: () => true,
    remoteHead: () => head,
    spawn: async (_run: AnswerRun) => 0,
    newSession: () => 'new-session-1',
    now: Date.now,
    publish: () => {
      head = sha('e')
    },
    pending: () => [TOUCHED],
  })
  return new AnswerExecutor({ cards: cardTransitionsOnTheFake(), silentMs: SILENT_MS, db: made.db, answerer, ownerMerges: () => '', clock: made.clock.now, trees: cardTrees, dirty: () => false, liveSession: () => null })
}

describe('a window takeover of a card the bus has no route for', () => {
  it('takeover of a stuck card holds it', () => {
    const { made } = ownerStoppedCard()

    expect(takeover(made)).toMatchObject({ kind: 'done', detail: expect.stringContaining(REASON) as unknown })

    expect(eventsOf(made.db, CARD_HELD)).toEqual([expect.objectContaining({ reason: REASON })])
    expect(eventsOf(made.db, CARD_TAKEOVER)).toEqual([expect.objectContaining({ reason: REASON, ground: expect.stringContaining('owner stop') as unknown })])
    const actors = made.db.prepare(`SELECT actor FROM events WHERE type IN ('${CARD_HELD}', '${CARD_TAKEOVER}')`).all() as { actor: string }[]
    expect(actors.map(row => row.actor)).toEqual(['worker:window:window-1', 'worker:window:window-1'])
    expect(ownerHoldOf(answerPullReadsOf(made.db), cardBusOnTheFake(made.db), CARD)).toBe(`card #${CARD} is taken over by the window: ${REASON}`)
  })

  it('takeover refused while the bus has a route: a live answer task', () => {
    const { made } = ownerStoppedCard()
    queueTask(made.db, made.clock.now().toISOString(), { queue: 'answer', cardId: CARD, stop: 1 })

    expect(takeover(made)).toMatchObject({ kind: 'refused', detail: expect.stringContaining('the answer task') as unknown })

    expect(heldOrTakenOver(made)).toEqual([])
    expect(ownerHoldOf(answerPullReadsOf(made.db), cardBusOnTheFake(made.db), CARD)).toBeNull()
  })

  it('takeover refused while the bus has a route: an open pull request in review', () => {
    const { made } = ownerStoppedCard()
    made.gitHub.open({ number: PR_OF_THE_CARD })
    made.tick()
    queueTask(made.db, made.clock.now().toISOString(), { queue: 'review', cardId: CARD, pr: PR_OF_THE_CARD, head: sha('a') })

    expect(takeover(made)).toMatchObject({ kind: 'refused', detail: expect.stringContaining('the review task') as unknown })

    expect(heldOrTakenOver(made)).toEqual([])
  })

  it('a started card with no pull request and no session end is still refused', () => {
    const { made } = startedCard()

    expect(takeover(made)).toMatchObject({ kind: 'refused', detail: expect.stringContaining('has not ended') as unknown })

    expect(heldOrTakenOver(made)).toEqual([])
  })

  it('a started card whose pull request is open and red with its answer task withdrawn is taken over after the wait', () => {
    const { made } = startedCard()
    prOpened(made)
    made.gitHub.open({ number: PR_OF_THE_CARD, required: 'failure', failed: ['required'] })
    made.tick()
    failTask(made.db, cardTransitionsOnTheFake(), made.clock.now().toISOString(), leaseAnswer(made), { reason: 'held_for_owner', withdraw: true }, SILENT_MS)
    expect(answerStatesOf(made)).toEqual(['withdrawn'])

    expect(takeover(made)).toMatchObject({ kind: 'refused', detail: expect.stringContaining(`under the ${TAKEOVER_AFTER_MINUTES}`) as unknown })
    expect(heldOrTakenOver(made)).toEqual([])

    made.clock.advance(TAKEOVER_AFTER_MINUTES * MINUTE)
    expect(takeover(made)).toMatchObject({ kind: 'done' })
    expect(eventsOf(made.db, CARD_TAKEOVER)).toEqual([expect.objectContaining({ reason: REASON, ground: expect.stringContaining('no answer or launch task ran') as unknown })])
  })

  it('a pull request opened before the latest start does not end that session', () => {
    const { made } = startedCard()
    prOpened(made)
    appendEvent(made.db, { ts: made.clock.now().toISOString(), type: CARD_STARTED, actor: 'worker:launch:launch-1', cardId: CARD, pr: null, head: null, dedupeKey: `${CARD_STARTED}:${CARD}:again`, payload: { session: 'card-session-2', worktree: 'unused', branch: `feat/card-${CARD}`, base: sha('1') }, legacy: false })

    expect(takeover(made)).toMatchObject({ kind: 'refused', detail: expect.stringContaining('has not ended') as unknown })
    expect(heldOrTakenOver(made)).toEqual([])
  })

  it('release ends the takeover', async () => {
    const card = startedCard()
    const { made } = card
    stopped(made, QUESTION_AGENT)
    sessionEnded(made)
    made.clock.advance(TAKEOVER_AFTER_MINUTES * MINUTE)
    expect(takeover(made)).toMatchObject({ kind: 'done' })
    made.tick()

    await expect(answerExecutor(card).answer(leaseAnswer(made))).resolves.toMatchObject({ kind: 'denied', denial: { reason: 'held_for_owner', detail: expect.stringContaining(REASON) as unknown } })

    expect(request(made, ['release', '--card', String(CARD)])).toMatchObject({ kind: 'done', detail: expect.stringContaining('queued again') as unknown })
    expect(eventsOf(made.db, CARD_RELEASED)).toHaveLength(1)
    expect(ownerHoldOf(answerPullReadsOf(made.db), cardBusOnTheFake(made.db), CARD)).toBeNull()
    await expect(answerExecutor(card).answer(leaseAnswer(made))).resolves.toMatchObject({ kind: 'answered' })
  })

  it('a takeover release leaves an answer withdrawn before the takeover opened withdrawn', () => {
    const { made } = agentStoppedCard()
    made.tick()
    failTask(made.db, cardTransitionsOnTheFake(), made.clock.now().toISOString(), leaseAnswer(made), { reason: 'held_for_owner', withdraw: true }, SILENT_MS)
    made.clock.advance(TAKEOVER_AFTER_MINUTES * MINUTE)
    expect(takeover(made)).toMatchObject({ kind: 'done' })

    expect(request(made, ['release', '--card', String(CARD)]).detail).not.toContain('queued again')

    expect(answerStatesOf(made)).toEqual(['withdrawn'])
  })

  it('a takeover release leaves an answer withdrawn for another reason withdrawn', () => {
    const { made } = agentStoppedCard()
    made.clock.advance(TAKEOVER_AFTER_MINUTES * MINUTE)
    expect(takeover(made)).toMatchObject({ kind: 'done' })
    made.tick()
    failTask(made.db, cardTransitionsOnTheFake(), made.clock.now().toISOString(), leaseAnswer(made), { reason: 'nothing_to_answer', withdraw: true }, SILENT_MS)

    expect(request(made, ['release', '--card', String(CARD)]).detail).not.toContain('queued again')

    expect(answerStatesOf(made)).toEqual(['withdrawn'])
  })

  it('a second release after a takeover queues nothing again', async () => {
    const card = agentStoppedCard()
    const { made } = card
    made.clock.advance(TAKEOVER_AFTER_MINUTES * MINUTE)
    expect(takeover(made)).toMatchObject({ kind: 'done' })
    made.tick()
    await answerExecutor(card).answer(leaseAnswer(made))
    expect(request(made, ['release', '--card', String(CARD)]).detail).toContain('queued again')

    expect(request(made, ['release', '--card', String(CARD)]).detail).not.toContain('queued again')

    expect(answerStatesOf(made)).toEqual(['queued'])
  })

  it('a stop that needs a task waits the named minutes, measured from the last move of the card', () => {
    const { made } = startedCard()
    stopped(made, QUESTION_AGENT)
    made.clock.advance((TAKEOVER_AFTER_MINUTES - 1) * MINUTE)

    expect(takeover(made)).toMatchObject({ kind: 'refused', detail: expect.stringContaining(`under the ${TAKEOVER_AFTER_MINUTES}`) as unknown })
    expect(heldOrTakenOver(made)).toEqual([])

    made.clock.advance(MINUTE)
    expect(takeover(made)).toMatchObject({ kind: 'done' })
    expect(eventsOf(made.db, CARD_TAKEOVER)).toEqual([expect.objectContaining({ ground: `no answer or launch task ran for ${TAKEOVER_AFTER_MINUTES} minutes` })])
  })

  it('a stop that needs a task measures its minutes from the newest move, past an older task of the card', () => {
    const { made } = startedCard()
    const started = Number((made.db.prepare('SELECT max(id) AS id FROM events').get() as { id: number }).id)
    made.db.prepare(`INSERT INTO tasks (task_key, queue, card_id, state, event_id) VALUES (?, 'launch', ?, 'done', ?)`).run(`launch:${CARD}:old`, CARD, started)
    made.clock.advance(TAKEOVER_AFTER_MINUTES * MINUTE)
    stopped(made, QUESTION_AGENT)
    made.clock.advance((TAKEOVER_AFTER_MINUTES - 1) * MINUTE)

    expect(takeover(made)).toMatchObject({ kind: 'refused', detail: expect.stringContaining(`under the ${TAKEOVER_AFTER_MINUTES}`) as unknown })
    expect(heldOrTakenOver(made)).toEqual([])
  })

  it('a card stopped on a fault with no live session and no leased task is taken over at once', () => {
    const { made } = startedCard()
    sessionSign(made, SESSION_HEARTBEAT)
    stopped(made, 'fault')
    const stop = Number((made.db.prepare('SELECT max(id) AS id FROM events').get() as { id: number }).id)

    expect(takeover(made)).toMatchObject({ kind: 'done' })
    expect(eventsOf(made.db, CARD_TAKEOVER)).toEqual([expect.objectContaining({ ground: `the fault stop ${stop} is its latest turn and no session of the card is live after it` })])
  })

  it('a card stopped on a fault with a live session is refused a takeover inside the minutes', () => {
    const { made } = startedCard()
    stopped(made, 'fault')
    sessionSign(made, SESSION_HEARTBEAT)

    expect(takeover(made)).toMatchObject({ kind: 'refused', detail: expect.stringContaining(`under the ${TAKEOVER_AFTER_MINUTES}`) as unknown })
    expect(heldOrTakenOver(made)).toEqual([])
  })

  it('a card stopped on a fault and continued after it is refused a takeover', () => {
    const { made } = startedCard()
    stopped(made, 'fault')
    sessionSign(made, CARD_CONTINUED)

    expect(takeover(made)).toMatchObject({ kind: 'refused' })
    expect(heldOrTakenOver(made)).toEqual([])
  })

  it('a card stopped on a fault with a leased task is refused a takeover', () => {
    const { made } = startedCard()
    stopped(made, 'fault')
    queueTask(made.db, made.clock.now().toISOString(), { queue: 'answer', cardId: CARD, stop: 1 })
    leaseAnswer(made)

    expect(takeover(made)).toMatchObject({ kind: 'refused', detail: expect.stringContaining('is leased') as unknown })
    expect(heldOrTakenOver(made)).toEqual([])
  })

  it('green witnesses with no open pull request are a ground at once', () => {
    const { made } = startedCard()
    sessionEnded(made)
    appendEvent(made.db, { ts: made.clock.now().toISOString(), type: WITNESS_RECORDED, actor: 'worker:witness:1', cardId: CARD, pr: null, head: sha('b'), dedupeKey: `${WITNESS_RECORDED}:${CARD}`, payload: { head: sha('b'), base: sha('1'), verdict: 'green', detail: 'green' }, legacy: false })

    expect(takeover(made)).toMatchObject({ kind: 'done' })
    expect(eventsOf(made.db, CARD_TAKEOVER)).toEqual([expect.objectContaining({ ground: expect.stringContaining(sha('b')) as unknown })])
  })

  it('a card with no ground is refused with the reason named', () => {
    const { made } = startedCard()
    sessionEnded(made)

    expect(takeover(made)).toMatchObject({ kind: 'refused', detail: expect.stringContaining('the bus has its route') as unknown })
    expect(heldOrTakenOver(made)).toEqual([])
  })

  it('a red pull request on a card with no recorded move is refused instead of throwing in the tick', () => {
    const { made } = startedCard()
    const moveless = CARD + 1
    made.db.prepare(`INSERT INTO prs (pr, card_id, state, ci, event_id) VALUES (?, ?, 'open', 'red', 1)`).run(moveless - 100, moveless)

    expect(request(made, ['takeover', '--card', String(moveless), '--reason', REASON])).toMatchObject({ kind: 'refused', detail: expect.stringContaining('no recorded turn or task') as unknown })
    expect(heldOrTakenOver(made)).toEqual([])
  })

  it('a red pull request after the named minutes is a ground', () => {
    const { made } = startedCard()
    sessionEnded(made)
    made.db.prepare(`INSERT INTO prs (pr, card_id, state, ci, event_id) VALUES (?, ?, 'open', 'red', 1)`).run(PR_OF_THE_CARD, CARD)
    made.clock.advance(TAKEOVER_AFTER_MINUTES * MINUTE)

    expect(takeover(made)).toMatchObject({ kind: 'done' })
  })

  it('a takeover after the window session that started the card ended is not refused', () => {
    const made = mergeBench()
    benches.push(made)
    appendEvent(made.db, { ts: made.clock.now().toISOString(), type: CARD_STARTED, actor: `${STARTER_ACTOR}window`, cardId: CARD, pr: null, head: null, dedupeKey: `${CARD_STARTED}:${CARD}:window`, payload: { session: 'window-session-1', worktree: 'unused', branch: `feat/card-${CARD}`, base: sha('1'), shift: null }, legacy: false })
    made.db.prepare(`INSERT INTO prs (pr, card_id, state, ci, event_id) VALUES (?, ?, 'open', 'red', 1)`).run(PR_OF_THE_CARD, CARD)
    made.clock.advance(TAKEOVER_AFTER_MINUTES * MINUTE)

    expect(takeover(made)).toMatchObject({ kind: 'done' })
  })

  it('a card already taken over is refused until it is released', () => {
    const { made } = ownerStoppedCard()
    takeover(made)

    expect(takeover(made)).toMatchObject({ kind: 'refused', detail: expect.stringContaining('release it before a takeover') as unknown })
    expect(eventsOf(made.db, CARD_TAKEOVER)).toHaveLength(1)
  })

  it('a card whose draft pull request holds it is refused until it is released', () => {
    const { made } = ownerStoppedCard()
    made.gitHub.open({ number: PR_OF_THE_CARD, draft: true })
    made.tick()

    expect(takeover(made)).toMatchObject({ kind: 'refused', detail: `card #${CARD} has the draft pull request #${PR_OF_THE_CARD}, which is the owner's until it is marked ready; release it before a takeover` })
    expect(heldOrTakenOver(made)).toEqual([])
  })

  it('a takeover names its card and reason at the command line', () => {
    expect(requestOf(['takeover', '--card', String(CARD)])).toBeNull()
    expect(requestOf(['takeover', '--reason', REASON])).toBeNull()
    expect(requestOf(['takeover', '--card', String(CARD), '--reason', REASON])).toEqual({ kind: 'takeover', card: CARD, reason: REASON })
  })
})

describe('a close-delivered request answered end to end by the bus', () => {
  const DELIVERED_BY = 1953
  const DELIVERED_REASON = 'every item is on main'
  type Delivery = 'merged' | 'open' | 'closed unmerged'

  const CARD_OF_THE_DELIVERY = DELIVERED_BY + 100

  function onGitHub(made: MergeBench, delivery: Delivery, body = cardBody(DELIVERED_BY)): void {
    made.gitHub.open({ number: DELIVERED_BY, head: sha('b'), body })
    if (delivery !== 'open')
      made.gitHub.close(DELIVERED_BY, delivery === 'merged')
  }

  function observedDelivery(made: MergeBench, delivery: Delivery): void {
    made.gitHub.open({ number: DELIVERED_BY, head: sha('b') })
    made.tick()
    if (delivery === 'open')
      return
    made.gitHub.close(DELIVERED_BY, delivery === 'merged')
    made.tick()
  }

  function quietCard(delivery: Delivery = 'merged'): MergeBench {
    const { made } = ownerStoppedCard()
    sessionEnded(made)
    observedDelivery(made, delivery)
    return made
  }

  function deliveredBy(made: MergeBench): RequestOutcome {
    requestFromWindow(WINDOW_REQUEST_BUS, made.db, made.clock.now().toISOString(), 'window-1', requestOf(['close-delivered', '--card', String(CARD), '--pr', String(DELIVERED_BY), '--reason', DELIVERED_REASON])!)
    const outcome = new WindowRequests(made.db, made.clock.now, UNUSED_REQUEST_TOOLS, WINDOW_REQUEST_BUS, path.join(tmpdir(), 'unused-owner-channel'), () => null, tmpdir(), made.gitHub.client).run()[0]!
    reduce(made.db, 'pending', projectionsOnTheFake())
    return outcome
  }

  function closingEvents(made: MergeBench): unknown[] {
    return [...eventsOf(made.db, CARD_VERIFIED), ...eventsOf(made.db, CARD_CLOSED)]
  }

  function cardState(made: MergeBench): string | null {
    return (made.db.prepare('SELECT state FROM cards WHERE card_id = ?').get(CARD) as { state: string | null } | undefined)?.state ?? null
  }

  it('a PR the bus observed merged closes the card, and the fold accepts both events', () => {
    const made = quietCard()
    const callsBefore = made.gitHub.calls.length

    expect(deliveredBy(made)).toMatchObject({ kind: 'done', detail: expect.stringContaining(`as delivered by merged PR #${DELIVERED_BY}`) as unknown })
    expect(eventsOf(made.db, CARD_VERIFIED)).toEqual([expect.objectContaining({ pr: DELIVERED_BY, sharedBy: expect.stringContaining('close-delivered request') as unknown })])
    expect(eventsOf(made.db, CARD_CLOSED)).toHaveLength(1)
    expect(eventsOf(made.db, 'reducer.rejected')).toEqual([])
    expect(cardState(made)).toBe(CLOSED_CARD)
    expect(made.gitHub.calls.slice(callsBefore)).not.toContain(`${REPO}/pulls/${DELIVERED_BY}`)
  })

  it.each([
    ['the bus observed merged', () => quietCard()],
    ['only GitHub holds merged', () => unobservedCard('merged')],
  ])('a card with witnesses waits for their run on the head of a PR %s, then closes', (_, cardOn) => {
    const made = cardOn()
    const head = sha('b')
    const text = 'Do it.\n\nWitnesses:\n- `test -f done.txt` exits 0; red on main\n'
    appendEvent(made.db, { ts: made.clock.now().toISOString(), type: CARD_ADMITTED, actor: 'worker:intake:by-hand', cardId: CARD, pr: null, head: null, dedupeKey: `${CARD_ADMITTED}:witnessed:${CARD}`, payload: { card: `#${CARD}`, lane: 'lane-1', text, textSha: textSha(text), bodySha: textSha(text) }, legacy: false })
    const runs = (): object[] => witnessCandidatesOf(made.db, made.clock.now().toISOString()).filter(task => task.cardId === CARD && task.pr === DELIVERED_BY)

    expect(deliveredBy(made)).toMatchObject({ kind: 'refused', detail: expect.stringContaining(WITNESS_RUN_ASKED) as unknown })
    expect(closingEvents(made)).toEqual([])
    expect(runs()).toEqual([expect.objectContaining({ queue: 'witness', head, cardBody: textSha(text) })])

    appendEvent(made.db, { ts: made.clock.now().toISOString(), type: WITNESS_RECORDED, actor: 'worker:witness:w', cardId: CARD, pr: DELIVERED_BY, head, dedupeKey: `${WITNESS_RECORDED}:${CARD}`, payload: { head, base: sha('1'), cardBody: textSha(text), verdict: 'green', detail: 'green' }, legacy: false })
    expect(runs()).toEqual([])
    expect(deliveredBy(made)).toMatchObject({ kind: 'done' })
    expect(closingEvents(made)).toHaveLength(2)
  })

  it('a second request for the closed card is refused and appends nothing', () => {
    const made = quietCard()
    deliveredBy(made)

    expect(deliveredBy(made)).toMatchObject({ kind: 'refused', detail: expect.stringContaining(`card #${CARD} is ${CLOSED_CARD}`) as unknown })
    expect(closingEvents(made)).toHaveLength(2)
  })

  function unobservedCard(delivery: Delivery): MergeBench {
    const { made } = ownerStoppedCard()
    sessionEnded(made)
    onGitHub(made, delivery)
    return made
  }

  it('a PR GitHub holds merged before the bus records it closes the card through the GitHub port', () => {
    const made = unobservedCard('merged')
    expect(pullRequests(made.db).map(pull => pull.pr)).not.toContain(DELIVERED_BY)

    expect(deliveredBy(made)).toMatchObject({ kind: 'done', detail: expect.stringContaining(`as delivered by merged PR #${DELIVERED_BY}`) as unknown })
    expect(made.gitHub.calls).toContain(`repos/{owner}/{repo}/pulls/${DELIVERED_BY}`)
    expect(eventsOf(made.db, PR_CLOSED)).toEqual([expect.objectContaining({ merged: true, merged_at: expect.any(String) as unknown, merged_by: expect.any(String) as unknown, commit: MAIN_2, branch: `feat/card-${CARD_OF_THE_DELIVERY}` })])
    expect(pullRequests(made.db).find(pull => pull.pr === DELIVERED_BY)).toMatchObject({ state: 'merged', card_id: CARD_OF_THE_DELIVERY })
    expect(eventsOf(made.db, 'reducer.rejected')).toEqual([])
    expect(cardState(made)).toBe(CLOSED_CARD)
  })

  it('records the GitHub merge under the observer\'s key, so netwatch\'s later observation of it adds nothing', () => {
    const made = unobservedCard('merged')
    deliveredBy(made)

    const observedByNetwatch = closedPrEvent(made.db, made.clock.now().toISOString(), closedPrOf(made.gitHub.client(`${REPO}/pulls/${DELIVERED_BY}`).body as Parameters<typeof closedPrOf>[0]))
    expect(appendEvent(made.db, observedByNetwatch)).toBe(false)
    expect(eventsOf(made.db, PR_CLOSED)).toHaveLength(1)
  })

  it('records a merged PR GitHub holds under the card its body names, and says when that is another card', () => {
    const delivered = unobservedCard('merged')
    expect(deliveredBy(delivered)).toMatchObject({ kind: 'done', detail: expect.stringContaining(`PR #${DELIVERED_BY} is the PR of card #${CARD_OF_THE_DELIVERY}, which keeps it`) as unknown })

    const { made } = ownerStoppedCard()
    sessionEnded(made)
    onGitHub(made, 'merged', cardBody(CARD - 100))
    const outcome = deliveredBy(made)
    expect(outcome).toMatchObject({ kind: 'done' })
    expect(outcome.detail).not.toContain('which keeps it')
    expect(pullRequests(made.db).find(pull => pull.pr === DELIVERED_BY)).toMatchObject({ state: 'merged', card_id: CARD })
  })

  it('reads no merge from a GitHub reply that is not a pull, whatever its body carries', () => {
    const { made } = ownerStoppedCard()
    sessionEnded(made)
    onGitHub(made, 'merged')
    made.gitHub.limited = { status: 404, headers: {}, body: made.gitHub.client(`${REPO}/pulls/${DELIVERED_BY}`).body }

    expect(deliveredBy(made)).toMatchObject({ kind: 'refused', detail: expect.stringContaining(`PR #${DELIVERED_BY} is not recorded by the bus, not merged`) as unknown })
    expect(closingEvents(made)).toEqual([])
    expect(eventsOf(made.db, PR_CLOSED)).toEqual([])
  })

  const NOT_A_PULL: Record<string, (pull: Record<string, unknown>) => Record<string, unknown>> = {
    'a head that is not an object': pull => ({ ...pull, head: String(sha('b')) }),
    'a state that is not a string': pull => ({ ...pull, state: 7 }),
    'a number that is not a number': pull => ({ ...pull, number: String(DELIVERED_BY) }),
  }

  for (const [shape, reshaped] of Object.entries(NOT_A_PULL)) {
    it(`reads no merge from a 200 reply with ${shape}, though the rest of it says merged`, () => {
      const made = unobservedCard('merged')
      const merged = made.gitHub.client(`${REPO}/pulls/${DELIVERED_BY}`).body as Record<string, unknown>
      made.gitHub.limited = { status: 200, headers: {}, body: reshaped(merged) }

      expect(deliveredBy(made)).toMatchObject({ kind: 'refused', detail: expect.stringContaining(`PR #${DELIVERED_BY} and its GitHub read answered 200: the body is not a pull request`) as unknown })
      expect(closingEvents(made)).toEqual([])
      expect(eventsOf(made.db, PR_CLOSED)).toEqual([])
    })
  }

  it('takes the state GitHub reports over its merged flag, so a PR it calls open is refused and gets no closed reading', () => {
    const { made } = ownerStoppedCard()
    sessionEnded(made)
    made.gitHub.open({ number: DELIVERED_BY, head: sha('b'), merged: true, merge_commit_sha: MAIN_2 })

    expect(deliveredBy(made)).toMatchObject({ kind: 'refused', detail: expect.stringContaining(`PR #${DELIVERED_BY} is open, not merged`) as unknown })
    expect(eventsOf(made.db, PR_CLOSED)).toEqual([])
    expect(closingEvents(made)).toEqual([])
  })

  it('says nothing of another card when the merged PR\'s body names none', () => {
    const { made } = ownerStoppedCard()
    sessionEnded(made)
    onGitHub(made, 'merged', 'a body that names no card')

    const outcome = deliveredBy(made)
    expect(outcome).toMatchObject({ kind: 'done', detail: expect.stringContaining(`as delivered by merged PR #${DELIVERED_BY}`) as unknown })
    expect(outcome.detail).not.toContain('which keeps it')
    expect(outcome.detail).not.toContain('card #null')
  })

  it('records a merge GitHub holds after a reopening the bus saw under the key after that reopening', () => {
    const { made } = ownerStoppedCard()
    sessionEnded(made)
    made.gitHub.open({ number: DELIVERED_BY, head: sha('b') })
    made.tick()
    made.gitHub.close(DELIVERED_BY, false)
    made.tick()
    made.gitHub.reopen(DELIVERED_BY)
    made.tick()
    const reopening = Number((made.db.prepare('SELECT max(id) AS id FROM events WHERE type = \'pr.observed\' AND pr = ?').get(DELIVERED_BY) as { id: number }).id)
    made.db.prepare('DELETE FROM prs WHERE pr = ?').run(DELIVERED_BY)
    made.gitHub.close(DELIVERED_BY, true)

    expect(deliveredBy(made)).toMatchObject({ kind: 'done' })
    const keys = made.db.prepare('SELECT dedupe_key AS key, payload FROM events WHERE type = ? ORDER BY id').all(PR_CLOSED) as { key: string, payload: string }[]
    expect(keys.map(row => [row.key, (JSON.parse(row.payload) as { merged: boolean }).merged])).toEqual([[`pr:${DELIVERED_BY}:closed`, false], [`pr:${DELIVERED_BY}:closed:after-${reopening}`, true]])
  })

  const REFUSALS: Record<Exclude<Delivery, 'merged'>, string> = {
    'open': `PR #${DELIVERED_BY} is open, not merged`,
    'closed unmerged': `PR #${DELIVERED_BY} is closed, not merged`,
  }

  for (const [delivery, refused] of Object.entries(REFUSALS)) {
    for (const [seen, card] of [['the bus observed', quietCard], ['only GitHub holds', unobservedCard]] as const) {
      it(`refuses a delivering PR ${seen} ${delivery} and appends nothing`, () => {
        const made = card(delivery as Delivery)

        expect(deliveredBy(made)).toMatchObject({ kind: 'refused', detail: expect.stringContaining(refused) as unknown })
        expect(closingEvents(made)).toEqual([])
        expect(cardState(made)).not.toBe(CLOSED_CARD)
      })
    }
  }

  it('refuses a delivering PR the bus does not hold and whose GitHub read fails, naming that read', () => {
    const { made } = ownerStoppedCard()
    sessionEnded(made)
    made.gitHub.failing = true

    const outcome = deliveredBy(made)
    expect(outcome).toMatchObject({ kind: 'refused', detail: expect.stringContaining(`the bus has no record of PR #${DELIVERED_BY} and its GitHub read threw: `) as unknown })
    expect(outcome.detail).not.toContain('not recorded by the bus')
    expect(closingEvents(made)).toEqual([])
  })

  it('refuses a card with its own open PR', () => {
    const made = quietCard()
    made.gitHub.open({ number: PR_OF_THE_CARD })
    prOpened(made)
    made.tick()

    expect(deliveredBy(made)).toMatchObject({ kind: 'refused', detail: expect.stringContaining(`has its own open PR #${PR_OF_THE_CARD}`) as unknown })
    expect(closingEvents(made)).toEqual([])
  })

  it('refuses a card whose session is still open', () => {
    const { made } = startedCard()
    observedDelivery(made, 'merged')

    expect(deliveredBy(made)).toMatchObject({ kind: 'refused', detail: expect.stringMatching(/has a live session \(the session started at event \d+ is open\)/) as unknown })
    expect(closingEvents(made)).toEqual([])
  })

  it('refuses a held card with no admitted body', () => {
    const made = quietCard()
    made.db.prepare('DELETE FROM card_bodies WHERE card_id = ?').run(CARD)

    expect(deliveredBy(made)).toMatchObject({ kind: 'refused', detail: expect.stringContaining('has no admitted body') as unknown })
    expect(closingEvents(made)).toEqual([])
  })

  it('names its card, merged PR and reason at the command line', () => {
    const argv = ['close-delivered', '--card', String(CARD), '--pr', String(DELIVERED_BY), '--reason', DELIVERED_REASON]
    expect(requestOf(argv)).toEqual({ kind: 'close-delivered', card: CARD, pr: DELIVERED_BY, reason: DELIVERED_REASON })
    expect(requestOf(argv.slice(0, 4))).toBeNull()
    expect(requestOf(['close-delivered', '--pr', String(DELIVERED_BY), '--reason', DELIVERED_REASON])).toBeNull()
    expect(requestOf(['close-delivered', '--card', String(CARD), '--pr', 'x', '--reason', DELIVERED_REASON])).toBeNull()
  })
})

describe('an amend against a decision on an admitted card', () => {
  const ADMITTED_BODY = 'aaaa1111'
  const AMENDED_BODY = 'bbbb2222'

  function admitBody(made: MergeBench, bodySha: string): void {
    appendEvent(made.db, { ts: made.clock.now().toISOString(), type: CARD_ADMITTED, actor: 'policy', cardId: CARD, pr: null, head: null, dedupeKey: `${CARD_ADMITTED}:${CARD}:${bodySha}`, payload: { lane: 'lane-1', decision: 'auto', contour: 'cheap', depends: [], admission: `admission-${CARD}-${bodySha}`, bodySha }, legacy: false })
  }

  function liveAnswers(made: MergeBench): string[] {
    return (made.db.prepare(`SELECT task_key FROM tasks WHERE card_id = ? AND queue = 'answer' AND state IN ('queued', 'leased') ORDER BY task_key`).all(CARD) as { task_key: string }[]).map(row => row.task_key)
  }

  function redCardOnTheAdmittedBody(): MergeBench {
    const { made } = startedCard()
    admitBody(made, ADMITTED_BODY)
    prOpened(made)
    made.gitHub.open({ number: PR_OF_THE_CARD, required: 'failure', failed: ['required'] })
    made.tick()
    return made
  }

  it('an amend of an admitted card stays a full readmission', () => {
    const made = redCardOnTheAdmittedBody()
    expect(liveAnswers(made)).toEqual([expect.stringMatching(new RegExp(`:card-body-${ADMITTED_BODY}$`))])

    recordDecision(made.db, { ts: made.clock.now().toISOString(), decisionId: 905, text: 'keep the body as admitted', cards: [CARD] }, DECISION_EVENT_READS)
    made.tick()
    expect(cardBodyShaOfCard(made.db, CARD)).toBe(ADMITTED_BODY)

    admitBody(made, AMENDED_BODY)
    made.tick()

    expect(cardBodyShaOfCard(made.db, CARD)).toBe(AMENDED_BODY)
    expect(liveAnswers(made)).toEqual([expect.stringMatching(new RegExp(`:card-body-${AMENDED_BODY}$`))])
  })
})
