import type { RequestOutcome, RequestTools } from '../../window/window-requests.js'
import type { MergeBench } from '../bus/merge-bench.js'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { parkingFileText, parseParkingFile, WINDOW_WHO } from '../../../src/card/parking.js'
import { downgradeAction } from '../../../src/commands/intake/admit.js'
import { admittedRecord } from '../../../src/commands/intake/index.js'
import { appendCardEvent } from '../../core/card-bodies.js'
import { withDecidedContinuations } from '../../core/card-decisions.js'
import { CARD_ADMITTED, CARD_WAITING, PR_OBSERVED, WITNESS_DOWNGRADE } from '../../core/events.js'
import { ANSWER_SOURCE } from '../../core/inbox.js'
import { ofCard as pullsOfCard } from '../../core/pr-readings.js'
import { Rejection } from '../../core/stored-event.js'
import { answerCandidates } from '../../nodes/answer/answer-candidates.js'
import { runOwnerAnswer } from '../../owner/answer-process.js'
import { decisionOnAWait, sayToOwnerChannel } from '../../owner/channel.js'
import { decisionsFileOf } from '../../policy/decisions/decisions.js'
import { decisionsAdderOfBus, decisionsSettlerOfBus } from '../../policy/decisions/projection.js'
import { allowMergeOfPrAtHead, closedByRounds, mergeDecidedPastRoundLimit } from '../../policy/round-limit-decision.js'
import { decisionsInForceAt } from '../../policy/shards.js'
import { downgradeWaitId } from '../../supervisor/card-waits.js'
import { ownerAnswerReads, requestFromWindow, runRequest, WindowRequests } from '../../window/window-requests.js'
import { answerPartsOnFakeStore, busOnFakeStore, decisionEventReadsOnFakeStore, openOwnerWaitOnFakeStore, roundReadsOnFakeStore, windowRequestBusOnFakeStore } from '../bus/bus-fake.js'
import { sha } from '../bus/github-fake.js'
import { BUS_CONTRACT, cardBusOnTheFake, LAUNCH_BUS, liveBench, projectionsOnTheFake, spendReviewRounds } from '../bus/merge-bench.js'
import { RULES } from '../bus/merge-detection.js'

const DECISION_EVENT_READS = decisionEventReadsOnFakeStore(DatabaseSync, Rejection)
const RULE_READS = roundReadsOnFakeStore(Rejection)
const WINDOW_REQUEST_BUS = windowRequestBusOnFakeStore(Rejection, { contract: BUS_CONTRACT, cardBusOf: cardBusOnTheFake, launch: LAUNCH_BUS })
const ANSWER = answerPartsOnFakeStore(Rejection, { cardsOf: cardBusOnTheFake, rules: RULES, continued: withDecidedContinuations, pullsOfCard, windowWho: WINDOW_WHO })
const openOwnerWait = openOwnerWaitOnFakeStore(Rejection)
const { appendEvent } = busOnFakeStore(DatabaseSync, Rejection)

const PR = 2043
const CARD = 2403
const HEAD = sha('a')
const TOUCH = 'scripts/a.ts'
const CONTINUE_FIXES = 'continue-fixes'
const OWNER_MARK = /^\[owner\] /
const CUT = 'разрезать — the card merges as it is, the polish goes to a sub-card'
const ACCEPT = 'accept as is: the second row stays out of this card'
const CARD_LINE = `#${CARD} a-card [implement/netwatch/M/cheap/auto] · depends — · blocks —`
const BODY = parkingFileText({ card: CARD_LINE, branch: `feat/card-${CARD}`, touches: [TOUCH], continue: 'stop', who: 'shift', body: 'Keep every row.' })

interface Room {
  bench: MergeBench
  root: string
  repo: string
  channel: string
}

const rooms: Room[] = []

afterEach(() => {
  vi.unstubAllEnvs()
  for (const { bench, root } of rooms.splice(0)) {
    bench.close()
    rmSync(root, { recursive: true, force: true })
  }
})

function admitted(bench: MergeBench): void {
  const parsed = parseParkingFile(`${CARD}.md`, BODY)
  if (parsed.kind === 'refused')
    throw new Error(parsed.reason)
  appendCardEvent(BUS_CONTRACT, bench.db, 'worker:intake:test', admittedRecord({ id: CARD, file: `${CARD}.md`, line: parsed.parked.task.card.line, who: parsed.parked.who, unclear: [], corrections: [], seam: [], risk: [], slices: [], text: BODY }, 'auto', bench.clock.now()))
  bench.tick()
}

function pastTheRoundLimit(): { room: Room, wait: string } {
  const room = roundsSpent()
  const wait = openOwnerWait(room.bench.db, room.bench.clock.now().toISOString(), 'policy', { need: 'decision', text: `PR #${PR} of card #${CARD} reached the review round limit: the owner decides`, card: CARD, pr: PR, lift: { on: ['owner-answer'] } })
  projected(room)
  return { room, wait }
}

function roundsSpent(): Room {
  const root = mkdtempSync(path.join(tmpdir(), 'round-limit-cut-'))
  const repo = path.join(root, 'repo')
  mkdirSync(path.join(repo, 'scripts'), { recursive: true })
  writeFileSync(path.join(repo, TOUCH), '')
  mkdirSync(path.join(root, '.construct', 'parking'), { recursive: true })
  vi.stubEnv('HOME', root)
  const bench = liveBench()
  const room = { bench, root, repo, channel: path.join(root, 'owner-answers') }
  rooms.push(room)
  writeFileSync(decisionsFileOf(bench.busPath), '')
  admitted(bench)
  spendReviewRounds(bench, PR, HEAD, CARD)
  bench.gitHub.open({ number: PR, head: HEAD, body: CARD_LINE, review: 'failure' })
  projected(room)
  return room
}

function projected(room: Room): void {
  room.bench.tick()
}

function refuse(): never {
  throw new Error('an answer uses no other tool')
}

type Adder = RequestTools['addDecision']

function refusingAllowMerge(add: Adder): Adder {
  return args => args.some(arg => arg.includes('allow-merge')) ? { code: 1, lines: ['decisions:add refused the allow-merge'] } : add(args)
}

function tools(room: Room, adder: (add: Adder) => Adder = add => add): RequestTools {
  return { treeOf: refuse, exists: refuse, cutTree: refuse, dryRunOf: refuse, addDecision: adder(decisionsAdderOfBus(room.bench.db, room.bench.busPath, room.bench.clock.now, DECISION_EVENT_READS)), settleDecisions: decisionsSettlerOfBus(room.bench.db, room.bench.busPath, room.bench.clock.now, projectionsOnTheFake(), DECISION_EVENT_READS), causeHolds: refuse, closePr: refuse, closeDropped: () => [] }
}

function answer(room: Room, named: string, words: string, adder?: (add: Adder) => Adder): RequestOutcome {
  expect(runOwnerAnswer([named, words], room.bench.db, room.channel, room.bench.clock.now(), () => {}, requestFromWindow.bind(null, WINDOW_REQUEST_BUS), ownerAnswerReads.bind(null, WINDOW_REQUEST_BUS))).toBe(0)
  const [outcome] = new WindowRequests(room.bench.db, room.bench.clock.now, tools(room, adder), WINDOW_REQUEST_BUS, room.channel, () => null, room.repo, room.bench.gitHub.client).run()
  projected(room)
  return outcome!
}

function closedByTheWindow(room: Room, wait: string, words: string): RequestOutcome {
  sayToOwnerChannel(room.channel, decisionOnAWait(wait, words), room.bench.clock.now())
  expect(runRequest(WINDOW_REQUEST_BUS, ['owner.wait.close', '--id', wait, '--answer', words, '--from', ANSWER_SOURCE], room.bench.db, room.bench.clock.now(), 'test', () => {})).toBe(0)
  const [outcome] = new WindowRequests(room.bench.db, room.bench.clock.now, tools(room), WINDOW_REQUEST_BUS, room.channel, () => null, room.repo, room.bench.gitHub.client).run()
  projected(room)
  return outcome!
}

function decisionsOn(room: Room): string[] {
  return decisionsInForceAt(room.bench.db, room.bench.clock.now()).filter(decision => decision.cards.includes(CARD)).map(decision => decision.text.replace(OWNER_MARK, ''))
}

function queued(room: Room, queue: string): { pr: number | null, head: string | null }[] {
  return room.bench.db.prepare(`SELECT pr, head FROM tasks WHERE queue = ? AND card_id = ? AND state = 'queued'`).all(queue, CARD) as { pr: number | null, head: string | null }[]
}

function roundsOpen(room: Room): string[] {
  return ['answer', 'review'].filter(queue => !closedByRounds(room.bench.db, RULE_READS, room.bench.clock.now().toISOString(), queue, PR, HEAD))
}

function answersPlanned(room: Room): number {
  return answerCandidates(room.bench.db, room.bench.clock.now().toISOString(), ANSWER).filter(task => task.cardId === CARD).length
}

function admittedBodies(room: Room): string[] {
  return room.bench.db.prepare(`SELECT json_extract(payload, '$.text') AS text FROM events WHERE type = ? AND card_id = ? ORDER BY id`).all(CARD_ADMITTED, CARD).map(row => String(row.text))
}

function stateOf(room: Room, wait: string): string {
  return (room.bench.db.prepare('SELECT state FROM owner_waits WHERE id = ?').get(wait) as { state: string }).state
}

function downgradeWait(room: Room): string {
  const witness = 'the owner allows lowering this witness'
  appendEvent(room.bench.db, { ts: room.bench.clock.now().toISOString(), type: CARD_WAITING, actor: 'worker:intake:s1', cardId: CARD, pr: null, head: null, dedupeKey: `${CARD_WAITING}:${WITNESS_DOWNGRADE}:${CARD}:sha`, payload: { reason: WITNESS_DOWNGRADE, witnesses: [witness], actions: [downgradeAction(CARD, witness, [witness])], bodySha: 'sha' }, legacy: false })
  projected(room)
  const [wait] = cardBusOnTheFake(room.bench.db).openWaitsOfCard(CARD).map(open => open.id)
  expect(wait).toBe(downgradeWaitId(Number((room.bench.db.prepare('SELECT max(id) AS id FROM events WHERE type = ?').get(CARD_WAITING) as { id: number }).id)))
  return wait!
}

function closedPrSeenAfterTheProjection(room: Room): void {
  appendEvent(room.bench.db, { ts: room.bench.clock.now().toISOString(), type: PR_OBSERVED, actor: 'worker:netwatch:test', cardId: CARD, pr: PR, head: HEAD, dedupeKey: `${PR_OBSERVED}:${PR}:closed-after`, payload: { card_id: CARD, head: HEAD, state: 'closed' }, legacy: false })
}

describe('an owner answer to a round-limit wait is a continue-fixes decision only when it says continue', () => {
  it('an answer that cuts the card is bound as the words of the owner with no continue-fixes', () => {
    const { room, wait } = pastTheRoundLimit()
    const reviewsBefore = queued(room, 'review')

    const outcome = answer(room, wait, CUT)

    expect(outcome, outcome.detail).toMatchObject({ kind: 'done', detail: expect.stringContaining(`closed ${wait}: ${CUT}`) })
    expect(outcome.detail).not.toContain(CONTINUE_FIXES)
    expect(decisionsOn(room)).toEqual([`${wait}: ${CUT}`])
    expect(roundsOpen(room)).toEqual([])
    expect(queued(room, 'review')).toEqual(reviewsBefore)
    expect(queued(room, 'merge')).toEqual([])
  })

  it('accept past the round limit queues the merge, opens no answer round and leaves the card body unchanged', () => {
    const { room, wait } = pastTheRoundLimit()

    const outcome = answer(room, wait, ACCEPT)

    expect(outcome, outcome.detail).toMatchObject({ kind: 'done', detail: expect.stringContaining(`closed ${wait}: ${ACCEPT}`) })
    expect(queued(room, 'merge'), outcome.detail).toEqual([{ pr: PR, head: HEAD }])
    expect(mergeDecidedPastRoundLimit(room.bench.db, RULE_READS, room.bench.clock.now().toISOString(), PR, HEAD)).not.toBeNull()
    expect(admittedBodies(room)).toEqual([BODY])
    expect(decisionsOn(room)).toEqual([`${allowMergeOfPrAtHead(PR, HEAD)} — ${decisionOnAWait(wait, ACCEPT)}`])
    expect(roundsOpen(room)).toEqual([])
    expect(queued(room, 'answer')).toEqual([])
    expect(answersPlanned(room)).toBe(0)
  })

  it('owner.answer merge on a round-limit wait queues the merge with no continue-fixes', () => {
    const { room, wait } = pastTheRoundLimit()

    const outcome = answer(room, wait, 'merge')

    expect(outcome, outcome.detail).toMatchObject({ kind: 'done', detail: expect.stringContaining(`closed ${wait}: merge`) })
    expect(queued(room, 'merge'), outcome.detail).toEqual([{ pr: PR, head: HEAD }])
    expect(decisionsOn(room).filter(decision => decision.startsWith(CONTINUE_FIXES))).toEqual([])
    expect(queued(room, 'answer')).toEqual([])
  })

  it('owner.answer continue on a round-limit wait stays a continue-fixes decision on the current head', () => {
    const { room, wait } = pastTheRoundLimit()

    const outcome = answer(room, wait, 'continue: fix the second row')

    expect(outcome, outcome.detail).toMatchObject({ kind: 'done' })
    expect(decisionsOn(room)).toEqual([`${CONTINUE_FIXES} PR #${PR} at ${HEAD}: continue: fix the second row`])
    expect(roundsOpen(room)).toEqual(['answer'])
    expect(answersPlanned(room)).toBe(1)
  })

  it('owner.wait.close accept on a round-limit wait queues the merge and leaves the card body unchanged', () => {
    const { room, wait } = pastTheRoundLimit()

    const outcome = closedByTheWindow(room, wait, ACCEPT)

    expect(outcome, outcome.detail).toMatchObject({ kind: 'done' })
    expect(queued(room, 'merge'), outcome.detail).toEqual([{ pr: PR, head: HEAD }])
    expect(admittedBodies(room)).toEqual([BODY])
    expect(decisionsOn(room)).toEqual([`${allowMergeOfPrAtHead(PR, HEAD)} — ${decisionOnAWait(wait, ACCEPT)}`])
    expect(roundsOpen(room)).toEqual([])
  })

  it.each(['merge', ACCEPT])('owner.answer %s by the card past the round limit, with no open wait, queues the merge', (words) => {
    const room = roundsSpent()

    const outcome = answer(room, `#${CARD}`, words)

    expect(outcome, outcome.detail).toMatchObject({ kind: 'done', detail: expect.stringContaining(`; queued the merge task on PR #${PR} at ${HEAD}`) })
    expect(queued(room, 'merge'), outcome.detail).toEqual([{ pr: PR, head: HEAD }])
    expect(decisionsOn(room).filter(decision => decision.startsWith(CONTINUE_FIXES))).toEqual([])
  })

  it.each(['accept nothing', 'merge it', 'continue: lower it'])('owner.answer %s by the card on a witness-downgrade wait past the round limit queues no merge and no continue-fixes', (words) => {
    const room = roundsSpent()
    const wait = downgradeWait(room)

    const outcome = answer(room, `#${CARD}`, words)

    expect(outcome, outcome.detail).toMatchObject({ kind: 'done', detail: expect.stringContaining(`closed ${wait}: ${words}`) })
    expect(queued(room, 'merge')).toEqual([])
    expect(decisionsOn(room).filter(decision => decision.startsWith('allow-merge') || decision.startsWith(CONTINUE_FIXES))).toEqual([])
    expect(decisionsOn(room)).toEqual([`${wait}: ${words}`])
  })

  it('owner.answer merge on an open round-limit wait whose PR is closed closes the wait and binds the words to the card', () => {
    const { room, wait } = pastTheRoundLimit()
    room.bench.gitHub.close(PR, false)
    projected(room)

    const outcome = answer(room, wait, 'merge')

    expect(outcome, outcome.detail).toMatchObject({ kind: 'done', detail: expect.stringContaining(`closed ${wait}: merge`) })
    expect(outcome.detail).toContain('so no merge task is queued')
    expect(stateOf(room, wait)).toBe('closed')
    expect(queued(room, 'merge')).toEqual([])
    expect(decisionsOn(room)).toEqual([`${wait}: merge`])
  })

  it('owner.answer accept by the card with no open wait, on a PR seen closed after the projection, binds the words to the card and queues no merge', () => {
    const room = roundsSpent()
    closedPrSeenAfterTheProjection(room)

    const outcome = answer(room, `#${CARD}`, ACCEPT)

    expect(outcome, outcome.detail).toMatchObject({ kind: 'done', detail: expect.stringContaining('so no merge task is queued') })
    expect(queued(room, 'merge')).toEqual([])
    expect(decisionsOn(room)).toEqual([`#${CARD}: ${ACCEPT}`])
  })

  it('a refused allow-merge on an open round-limit wait leaves the wait open and the owner word unused', () => {
    const { room, wait } = pastTheRoundLimit()

    const outcome = answer(room, wait, 'merge', refusingAllowMerge)

    expect(outcome, outcome.detail).toMatchObject({ kind: 'refused', detail: expect.stringContaining('the owner\'s allow-merge is not written') })
    expect(outcome.detail).toContain('left unused')
    expect(stateOf(room, wait)).toBe('open')
    expect(queued(room, 'merge')).toEqual([])
    expect(decisionsOn(room)).toEqual([])
  })

  it('owner.answer merge by the card that has an open round-limit wait names the wait in the allow-merge', () => {
    const { room, wait } = pastTheRoundLimit()

    const outcome = answer(room, `#${CARD}`, 'merge')

    expect(outcome, outcome.detail).toMatchObject({ kind: 'done', detail: expect.stringContaining(`closed ${wait}: merge`) })
    expect(queued(room, 'merge')).toEqual([{ pr: PR, head: HEAD }])
    expect(decisionsOn(room)).toEqual([`${allowMergeOfPrAtHead(PR, HEAD)} — ${decisionOnAWait(wait, 'merge')}`])
  })
})
