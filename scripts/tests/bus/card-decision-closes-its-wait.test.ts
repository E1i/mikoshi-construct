import type { Question } from '../../core/question.js'
import type { MergeBench } from './merge-bench.js'
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, describe, expect, it } from 'vitest'
import { textSha } from '../../../src/card/text-sha.js'
import { CARD_ADMITTED, CARD_STARTED, CARD_STOPPED, DECISION_RECORDED, OPEN_QUESTION, OUTSIDE_TOUCHES, OWNER_WAIT_CLOSED, QUESTION_AGENT } from '../../core/events.js'
import { ANSWER_SOURCE } from '../../core/inbox.js'
import { all as pullRequests } from '../../core/pr-readings.js'
import { QUEUE_ACTOR, Rejection } from '../../core/stored-event.js'
import { heldSessionStop } from '../../nodes/launch/launch-worker.js'
import { sameDecisionWords, sayToOwnerChannel } from '../../owner/channel.js'
import { recordDecision } from '../../policy/decisions/index.js'
import { decisionsAdder } from '../../policy/decisions/projection.js'
import { cardDecisionCommand } from '../../policy/shards.js'
import { requestFromWindow, runRequest, WindowRequests } from '../../window/window-requests.js'
import { questionRecord } from '../nodes/question-report.js'
import { busOnFakeStore, decisionEventReadsOnFakeStore, openOwnerWaitOnFakeStore, windowRequestBusOnFakeStore } from './bus-fake.js'
import { sha } from './github-fake.js'
import { BUS_CONTRACT, cardBusOnTheFake, cardTransitionsOnTheFake, eventsOf, LAUNCH_BUS, mergeBench, projectionsOnTheFake } from './merge-bench.js'
import { ownerChooses } from './option-answer.js'

const DECISION_EVENT_READS = decisionEventReadsOnFakeStore(DatabaseSync, Rejection)
const WINDOW_REQUEST_BUS = windowRequestBusOnFakeStore(Rejection, { contract: BUS_CONTRACT, cardBusOf: cardBusOnTheFake, launch: LAUNCH_BUS })
const { closeOwnerWait } = WINDOW_REQUEST_BUS.ownerWaits
const openOwnerWait = openOwnerWaitOnFakeStore(Rejection)
const { appendEvent, completeTask, leaseNext, reduce } = busOnFakeStore(DatabaseSync, Rejection)

const CARD = 1784
const PR = 1684
const TOUCHED = 'scripts/a.ts'
const OUTSIDE = 'eslint.config.mjs'
const QUESTION = 'may the retry back off?'
const ANSWERED = 'the retry backs off twice, then stops'
const DECISION = 481
const ASKED = questionRecord(QUESTION, { card: CARD })
const DECIDED = `option 1 — as asked and commented: "yes: the card goes on — ${ANSWERED}"`
const OUTSIDE_STOP = { reason: QUESTION_AGENT, detail: `the touches do not cover ${OUTSIDE}; widen them`, code: OUTSIDE_TOUCHES, paths: [OUTSIDE] }

interface Card {
  made: MergeBench
  root: string
  wait: string
}

interface Outcome {
  kind: string
  detail: string
}

const cards: Card[] = []

afterEach(() => {
  for (const { made, root } of cards.splice(0)) {
    made.close()
    rmSync(root, { recursive: true, force: true })
  }
})

function body(): string {
  return `card: #${CARD} a-card [implement/construct/M/cheap/auto] · depends — · blocks —\nbranch: feat/card-${CARD}\ntouches: ${TOUCHED}\ncontinue: auto\nwho: shift\n\nDo it.\n`
}

function stoppedByItsAgent(stop: Record<string, unknown> = { reason: QUESTION_AGENT, detail: QUESTION }, withAPr = true, question: Question | null = ASKED): Card {
  const made = mergeBench()
  const root = mkdtempSync(path.join(tmpdir(), 'card-decision-closes-its-wait-'))
  const ts = made.clock.now().toISOString()
  const text = body()
  appendEvent(made.db, { ts, type: CARD_ADMITTED, actor: 'worker:intake:by-hand', cardId: CARD, pr: null, head: null, dedupeKey: `${CARD_ADMITTED}:${CARD}`, payload: { card: `#${CARD}`, lane: 'lane-1', decision: 'auto', contour: 'cheap', depends: [], admission: `admission-${CARD}`, text, textSha: textSha(text) }, legacy: false })
  appendEvent(made.db, { ts, type: CARD_STARTED, actor: 'worker:launch:launch-1', cardId: CARD, pr: null, head: null, dedupeKey: `${CARD_STARTED}:${CARD}`, payload: { session: 'card-session-1', worktree: path.join(root, `mc-${CARD}`), branch: `feat/card-${CARD}`, base: sha('1') }, legacy: false })
  if (withAPr)
    made.gitHub.open({ number: PR, head: sha('a'), review: 'success' })
  made.tick()
  appendEvent(made.db, { ts: made.clock.now().toISOString(), type: CARD_STOPPED, actor: 'worker:launch:launch-1', cardId: CARD, pr: withAPr ? PR : null, head: withAPr ? sha('a') : null, dedupeKey: `${CARD_STOPPED}:${CARD}`, payload: stop, legacy: false })
  made.tick()
  const round = leaseNext(made.db, pullRequests(made.db), made.clock.now().toISOString(), 'answer', 'worker:answer:worker-1')
  if (round !== null)
    completeTask(made.db, cardTransitionsOnTheFake(), made.clock.now().toISOString(), round, [])
  const wait = openOwnerWait(made.db, made.clock.now().toISOString(), 'worker:answer:worker-1', { need: 'decision', text: `card #${CARD} waits for the owner: an answer round after its ${QUESTION_AGENT} stop left nothing`, command: cardDecisionCommand(CARD), card: CARD, ...(withAPr ? { pr: PR } : {}), ...(question === null ? {} : { question }) })
  made.tick()
  const card = { made, root, wait }
  cards.push(card)
  return card
}

function waitOf(db: DatabaseSync, wait: string): { state: string, answer: string | null } {
  reduce(db, 'pending', projectionsOnTheFake())
  return db.prepare('SELECT state, answer FROM owner_waits WHERE id = ?').get(wait) as { state: string, answer: string | null }
}

function answerTasks(db: DatabaseSync): string[] {
  return (db.prepare(`SELECT task_key FROM tasks WHERE queue = 'answer' AND card_id = ? AND state IN ('queued', 'leased') ORDER BY task_key`).all(CARD) as { task_key: string }[]).map(row => row.task_key)
}

function decided({ made }: Card, text = ANSWERED): void {
  recordDecision(made.db, { ts: made.clock.now().toISOString(), decisionId: DECISION, text, cards: [CARD] }, DECISION_EVENT_READS)
  made.tick()
  made.tick()
}

function windowOf({ made, root }: Card): { channel: string, run: (...argv: string[]) => Outcome, chooses: (wait: string, option: number, comment?: string) => Outcome } {
  const channel = path.join(root, 'owner-answers')
  const decisions = path.join(root, 'owner-decisions.md')
  writeFileSync(decisions, '# Owner decisions\n\n- D-1 · 2026-10-08 — first. · decisions:add\n')
  const refuse = (): never => {
    throw new Error('the owner word on a wait uses no tool but the decisions adder')
  }
  const tools = { treeOf: refuse, exists: existsSync, cutTree: refuse, dryRunOf: refuse, addDecision: decisionsAdder(made.db, decisions, made.clock.now, DECISION_EVENT_READS), causeHolds: refuse, closePr: refuse, closeDropped: () => [] }
  const executed = (): Outcome => {
    const [outcome] = new WindowRequests(made.db, made.clock.now, tools, WINDOW_REQUEST_BUS, channel).run()
    made.tick()
    made.tick()
    return outcome!
  }
  return {
    channel,
    run: (...argv) => {
      expect(runRequest(WINDOW_REQUEST_BUS, argv, made.db, made.clock.now(), 'test', () => {})).toBe(0)
      return executed()
    },
    chooses: (wait, option, comment) => {
      requestFromWindow(WINDOW_REQUEST_BUS, made.db, made.clock.now().toISOString(), 'test', ownerChooses(made.db, channel, wait, option, made.clock.now(), comment ?? null))
      return executed()
    },
  }
}

describe('one owner word on a card is one act', () => {
  it('a --card decision after the cut-over leaves the question.agent wait of its card open', () => {
    const card = stoppedByItsAgent()
    expect(waitOf(card.made.db, card.wait).state).toBe('open')

    decided(card)

    expect(waitOf(card.made.db, card.wait)).toEqual({ state: 'open', answer: null })
  })

  it('a --card decision after the cut-over closes neither the wait it names nor another', () => {
    const card = stoppedByItsAgent()
    const other = openOwnerWait(card.made.db, card.made.clock.now().toISOString(), QUEUE_ACTOR, { need: 'command', text: 'which lane?', command: 'pnpm lanes:check', card: CARD })
    reduce(card.made.db, 'pending', projectionsOnTheFake())

    decided(card, `${card.wait}: ${ANSWERED}`)

    expect(waitOf(card.made.db, card.wait).state).toBe('open')
    expect(waitOf(card.made.db, other).state).toBe('open')
  })

  it('a --card decision on a question.agent stop queues one answer task for its card', () => {
    const card = stoppedByItsAgent()
    expect(answerTasks(card.made.db)).toEqual([])

    decided(card)

    const tasks = answerTasks(card.made.db)
    expect(tasks).toHaveLength(1)
    expect(tasks[0]).toMatch(new RegExp(`:decision-${DECISION}$`))
  })

  it('the owner option on Q<N> binds a decision to the card of the wait and queues one answer task', () => {
    const card = stoppedByItsAgent()
    const window = windowOf(card)

    expect(window.chooses(card.wait, 1, ANSWERED).kind).toBe('done')

    expect(waitOf(card.made.db, card.wait).state).toBe('closed')
    const recorded = eventsOf(card.made.db, DECISION_RECORDED)
    expect(recorded).toEqual([expect.objectContaining({ decision_id: 2, scope: [CARD], text: `${card.wait}: ${DECIDED}` })])
    const tasks = answerTasks(card.made.db)
    expect(tasks).toHaveLength(1)
    expect(tasks[0]).toMatch(/:decision-2$/)

    sayToOwnerChannel(window.channel, `${card.wait}: ${DECIDED}`, card.made.clock.now())
    expect(window.run('decisions:add', '--from', ANSWER_SOURCE, '--card', `#${CARD}`, `[owner] ${card.wait}: ${DECIDED}`).kind).toBe('done')

    expect(eventsOf(card.made.db, DECISION_RECORDED)).toHaveLength(1)
    expect(answerTasks(card.made.db)).toEqual(tasks)
  })

  it('an owner answer that widens nothing lifts the outside touches launch hold', () => {
    const byDecision = stoppedByItsAgent(OUTSIDE_STOP)
    expect(heldSessionStop(LAUNCH_BUS.launches(byDecision.made.db), CARD)).toMatchObject({ code: OUTSIDE_TOUCHES, paths: [OUTSIDE] })
    decided(byDecision, 'расширение не нужно')
    expect(heldSessionStop(LAUNCH_BUS.launches(byDecision.made.db), CARD)).toBeNull()

    const byOption = stoppedByItsAgent(OUTSIDE_STOP, true, null)
    expect(heldSessionStop(LAUNCH_BUS.launches(byOption.made.db), CARD)).not.toBeNull()
    expect(windowOf(byOption).chooses(byOption.wait, 1).kind).toBe('done')
    expect(eventsOf(byOption.made.db, DECISION_RECORDED)).toEqual([])
    expect(heldSessionStop(LAUNCH_BUS.launches(byOption.made.db), CARD)).toBeNull()
  })

  it('an answer that chose the widen, or one stored before the record, leaves the outside touches hold to the amend', () => {
    const widen = questionRecord(QUESTION, { kind: 'owner-path', card: CARD, paths: [OUTSIDE], options: [{ label: 'widen', effect: 'the touches grow', action: 'widen' }, { label: 'cut', effect: 'the edit moves to another card' }] })
    for (const [option, held] of [[1, true], [2, false], [null, true]] as const) {
      const { made, root, wait } = stoppedByItsAgent(OUTSIDE_STOP, true, widen)
      const now = made.clock.now()
      const asWritten = option === null
        ? { kind: 'owner.answer', id: wait, text: 'no widening is needed', from: ANSWER_SOURCE }
        : ownerChooses(made.db, path.join(root, 'owner-answers'), wait, option, now)
      const request = requestFromWindow(WINDOW_REQUEST_BUS, made.db, now.toISOString(), 'test', asWritten)
      closeOwnerWait(made.db, now.toISOString(), QUEUE_ACTOR, wait, 'no widening is needed', request)
      reduce(made.db, 'pending', projectionsOnTheFake())
      expect(heldSessionStop(LAUNCH_BUS.launches(made.db), CARD) !== null, `option ${option}`).toBe(held)
    }
  })

  it('the owner option closing a command wait of the card binds a decision to the card', () => {
    const card = stoppedByItsAgent()
    const command = openOwnerWait(card.made.db, card.made.clock.now().toISOString(), QUEUE_ACTOR, { need: 'command', text: 'widen the touches?', command: 'pnpm intake --admit <draft>', card: CARD, question: ASKED })
    reduce(card.made.db, 'pending', projectionsOnTheFake())

    expect(windowOf(card).chooses(command, 1, ANSWERED).kind).toBe('done')

    expect(waitOf(card.made.db, command).state).toBe('closed')
    expect(eventsOf(card.made.db, DECISION_RECORDED)).toEqual([expect.objectContaining({ scope: [CARD], text: `${command}: ${DECIDED}` })])
  })

  it('the same words for the card and another card write a new decision when the bound one names only the card', () => {
    const card = stoppedByItsAgent()
    const window = windowOf(card)
    expect(window.chooses(card.wait, 1, ANSWERED).kind).toBe('done')
    expect(eventsOf(card.made.db, DECISION_RECORDED)).toEqual([expect.objectContaining({ scope: [CARD] })])

    sayToOwnerChannel(window.channel, `${card.wait}: ${DECIDED}`, card.made.clock.now())
    expect(window.run('decisions:add', '--from', ANSWER_SOURCE, '--supersedes', 'D-2', '--card', `#${CARD}`, '--card', `#${CARD + 1}`, `[owner] ${card.wait}: ${DECIDED}`).kind).toBe('done')

    expect(eventsOf(card.made.db, DECISION_RECORDED)).toEqual([expect.objectContaining({ scope: [CARD] }), expect.objectContaining({ scope: [CARD, CARD + 1] })])
  })

  it('an amend that closes the question wait of a card lifts its open-question launch hold', () => {
    const card = stoppedByItsAgent({ reason: QUESTION_AGENT, detail: QUESTION, code: OPEN_QUESTION }, false)
    reduce(card.made.db, 'pending', projectionsOnTheFake())
    expect(heldSessionStop(LAUNCH_BUS.launches(card.made.db), CARD)).toMatchObject({ code: OPEN_QUESTION })

    const text = `${body()}Amended.\n`
    appendEvent(card.made.db, { ts: card.made.clock.now().toISOString(), type: CARD_ADMITTED, actor: 'worker:intake:by-hand', cardId: CARD, pr: null, head: null, dedupeKey: `${CARD_ADMITTED}:${CARD}:amend`, payload: { card: `#${CARD}`, lane: 'lane-1', decision: 'auto', contour: 'cheap', depends: [], admission: `amend-${CARD}`, source: 'amend', text, textSha: textSha(text) }, legacy: false })

    expect(waitOf(card.made.db, card.wait)).toEqual({ state: 'closed', answer: `card #${CARD} amended` })
    expect(eventsOf(card.made.db, OWNER_WAIT_CLOSED)).toEqual([])
    expect(heldSessionStop(LAUNCH_BUS.launches(card.made.db), CARD)).toBeNull()
  })

  it('a wait of the card closed before an outside touches stop does not lift that stop', () => {
    const card = stoppedByItsAgent(OUTSIDE_STOP, true, null)
    expect(windowOf(card).chooses(card.wait, 1).kind).toBe('done')
    expect(heldSessionStop(LAUNCH_BUS.launches(card.made.db), CARD)).toBeNull()
    card.made.tick()

    appendEvent(card.made.db, { ts: card.made.clock.now().toISOString(), type: CARD_STOPPED, actor: 'worker:launch:launch-1', cardId: CARD, pr: PR, head: sha('a'), dedupeKey: `${CARD_STOPPED}:${CARD}:again`, payload: OUTSIDE_STOP, legacy: false })
    reduce(card.made.db, 'pending', projectionsOnTheFake())

    expect(heldSessionStop(LAUNCH_BUS.launches(card.made.db), CARD)).toMatchObject({ code: OUTSIDE_TOUCHES, paths: [OUTSIDE] })
  })

  it('a --card decision on a question.agent stop of a card with no open pull request queues no answer task', () => {
    const card = stoppedByItsAgent({ reason: QUESTION_AGENT, detail: QUESTION }, false)

    decided(card)

    expect(waitOf(card.made.db, card.wait)).toEqual({ state: 'open', answer: null })
    expect(answerTasks(card.made.db)).toEqual([])
  })

  it('two different named waits with no words of their own are not the same decision words', () => {
    expect(sameDecisionWords('Q1:', '[owner] Q2')).toBe(false)
  })
})
