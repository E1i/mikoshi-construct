import type { RequestOutcome, RequestTools } from '../../window/window-requests.js'
import type { MergeBench } from '../bus/merge-bench.js'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { parkingFileText, parseParkingFile } from '../../../src/card/parking.js'
import { downgradeAction } from '../../../src/commands/intake/admit.js'
import { admittedRecord } from '../../../src/commands/intake/index.js'
import { appendCardEvent } from '../../core/card-bodies.js'
import { downgradeWaitId } from '../../core/downgrade-wait.js'
import { CARD_ADMITTED, CARD_WAITING, WITNESS_DOWNGRADE } from '../../core/events.js'
import { ANSWER_SOURCE } from '../../core/inbox.js'
import { Rejection } from '../../core/stored-event.js'
import { roundLimitQuestion } from '../../nodes/review/round-limit-question.js'
import { runOwnerAnswer } from '../../owner/answer-process.js'
import { decisionOnAWait, sayToOwnerChannel } from '../../owner/channel.js'
import { decisionsFileOf } from '../../policy/decisions/decisions.js'
import { decisionsAdderOfBus, decisionsSettlerOfBus } from '../../policy/decisions/projection.js'
import { allowMergeOfPrAtHead, closedByRounds, mergeDecidedPastRoundLimit } from '../../policy/round-limit-decision.js'
import { decisionsInForceAt } from '../../policy/shards.js'
import { ownerAnswerReads, requestFromWindow, runRequest, WindowRequests } from '../../window/window-requests.js'
import { answerCandidatesOf } from '../bus/answer-detection.js'
import { busOnFakeStore, decisionEventReadsOnFakeStore, openBusWaitOnFakeStore, openOwnerWaitOnFakeStore, roundReadsOnFakeStore, windowRequestBusOnFakeStore } from '../bus/bus-fake.js'
import { sha } from '../bus/github-fake.js'
import { BUS_CONTRACT, cardBusOnTheFake, LAUNCH_BUS, liveBench, projectionsOnTheFake, spendReviewRounds } from '../bus/merge-bench.js'

const DECISION_EVENT_READS = decisionEventReadsOnFakeStore(DatabaseSync, Rejection)
const RULE_READS = roundReadsOnFakeStore(Rejection)
const WINDOW_REQUEST_BUS = windowRequestBusOnFakeStore(Rejection, { contract: BUS_CONTRACT, cardBusOf: cardBusOnTheFake, launch: LAUNCH_BUS })
const openBusWait = openBusWaitOnFakeStore(Rejection)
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

function tools(room: Room): RequestTools {
  return { treeOf: refuse, exists: refuse, cutTree: refuse, dryRunOf: refuse, addDecision: decisionsAdderOfBus(room.bench.db, room.bench.busPath, room.bench.clock.now, DECISION_EVENT_READS), settleDecisions: decisionsSettlerOfBus(room.bench.db, room.bench.busPath, room.bench.clock.now, projectionsOnTheFake(), DECISION_EVENT_READS), causeHolds: refuse, closePr: refuse, closeDropped: () => [] }
}

function said(room: Room, named: string, words: string): { code: number, lines: string } {
  const lines: string[] = []
  const code = runOwnerAnswer([named, ...words.split(' ')], room.bench.db, room.channel, room.bench.clock.now(), line => lines.push(line), requestFromWindow.bind(null, WINDOW_REQUEST_BUS), ownerAnswerReads.bind(null, WINDOW_REQUEST_BUS))
  projected(room)
  return { code, lines: lines.join('\n') }
}

function answer(room: Room, named: string, words: string): RequestOutcome {
  expect(said(room, named, words).code).toBe(0)
  const [outcome] = new WindowRequests(room.bench.db, room.bench.clock.now, tools(room), WINDOW_REQUEST_BUS, room.channel, () => null, room.repo, room.bench.gitHub.client).run()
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
  return answerCandidatesOf(room.bench.db, room.bench.clock.now().toISOString()).filter(task => task.cardId === CARD).length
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

function decidedBy(room: Room, words: string): void {
  expect(tools(room).addDecision(['--card', `#${CARD}`, `[owner] ${words}`]).code).toBe(0)
  projected(room)
}

const SAID = [CUT, ACCEPT, 'merge', 'continue: fix the second row']

function nothingMoved(room: Room): void {
  expect(decisionsOn(room)).toEqual([])
  expect([queued(room, 'merge'), queued(room, 'answer'), roundsOpen(room), answersPlanned(room)]).toEqual([[], [], [], 0])
  expect(admittedBodies(room)).toEqual([BODY])
}

describe('an accepted round limit goes to the merge', () => {
  it('accept past the round limit queues the merge, opens no answer round and leaves the card body unchanged', () => {
    const room = roundsSpent()
    const question = roundLimitQuestion({ cardId: CARD, pr: PR, head: HEAD, line: `PR #${PR} reached the review round limit (D-104).`, blocking: ['scripts/a.ts:rowsOf drops the second row'], repeats: false, offersACut: false })
    const wait = openBusWait(room.bench.db, [], room.bench.clock.now().toISOString(), 'worker:review:s1', { need: 'decision', question, card: CARD, pr: PR, lift: { on: ['decision'] } })
    projected(room)

    const outcome = answer(room, wait, '1')

    expect(outcome, outcome.detail).toMatchObject({ kind: 'done', detail: expect.stringContaining(`closed ${wait}: option 1`) })
    expect(queued(room, 'merge'), outcome.detail).toEqual([{ pr: PR, head: HEAD }])
    expect(mergeDecidedPastRoundLimit(room.bench.db, RULE_READS, room.bench.clock.now().toISOString(), PR, HEAD)).not.toBeNull()
    expect(admittedBodies(room)).toEqual([BODY])
    expect(decisionsOn(room)).toEqual([expect.stringContaining(`${allowMergeOfPrAtHead(PR, HEAD)} — ${wait}: option 1`)])
    expect([roundsOpen(room), queued(room, 'answer'), answersPlanned(room)]).toEqual([[], [], 0])
  })
})

describe('words said to a round-limit wait stored without a question decide nothing', () => {
  it.each(SAID)('owner:answer "%s" is refused with the options by the wait and with the actions by its card', (words) => {
    const { room, wait } = pastTheRoundLimit()

    expect(said(room, wait, words)).toEqual({ code: 2, lines: expect.stringContaining('1. leave it to the window') })
    expect(said(room, `#${CARD}`, words)).toEqual({ code: 2, lines: expect.stringContaining(`${wait} is open on the card`) })

    expect(stateOf(room, wait)).toBe('open')
    nothingMoved(room)
  })

  it.each(SAID)('owner.wait.close "%s" is refused with the options', (words) => {
    const { room, wait } = pastTheRoundLimit()

    expect(closedByTheWindow(room, wait, words)).toMatchObject({ kind: 'refused', detail: expect.stringContaining('words are not a choice') })

    expect(stateOf(room, wait)).toBe('open')
    nothingMoved(room)
  })

  it('its one closing option hands it to the window and allows neither a merge nor a round', () => {
    const { room, wait } = pastTheRoundLimit()

    expect(answer(room, wait, '1 merge it')).toMatchObject({ kind: 'done', detail: expect.stringContaining('the owner leaves it to the window') })

    expect(stateOf(room, wait)).toBe('closed')
    nothingMoved(room)
  })

  it('an allow-merge and a continue-fixes are each a decision the bus reads at that head', () => {
    const merge = pastTheRoundLimit()
    decidedBy(merge.room, allowMergeOfPrAtHead(PR, HEAD))
    expect(mergeDecidedPastRoundLimit(merge.room.bench.db, RULE_READS, merge.room.bench.clock.now().toISOString(), PR, HEAD)).not.toBeNull()
    expect(roundsOpen(merge.room)).toEqual([])

    const fixes = pastTheRoundLimit()
    decidedBy(fixes.room, `${CONTINUE_FIXES} PR #${PR} at ${HEAD}`)
    expect(roundsOpen(fixes.room)).toEqual(['answer'])
    expect(answersPlanned(fixes.room)).toBe(1)
  })

  it.each(['merge', ACCEPT, 'continue: fix the second row'])('owner:answer "%s" by the card past the round limit, with no open wait, moves nothing', (words) => {
    const room = roundsSpent()

    expect(said(room, `#${CARD}`, words)).toEqual({ code: 2, lines: expect.stringContaining('words move nothing') })

    nothingMoved(room)
  })

  it('option 1 by the card on a witness-downgrade wait past the round limit queues no merge and no continue-fixes', () => {
    const room = roundsSpent()
    const wait = downgradeWait(room)

    expect(answer(room, `#${CARD}`, '1 merge it')).toMatchObject({ kind: 'done', detail: expect.stringContaining(`closed ${wait}: option 1`) })

    nothingMoved(room)
  })
})
