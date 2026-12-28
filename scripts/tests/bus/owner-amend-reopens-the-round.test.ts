import type { AmendFlags } from '../../../src/commands/intake/amend.js'
import type { MergeBench } from './merge-bench.js'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, describe, expect, it } from 'vitest'
import { OWNER_WORDS_PREFIX } from '../../../src/card/grammar.js'
import { parkingFileText, parseParkingFile } from '../../../src/card/parking.js'
import { AMEND_SOURCE } from '../../../src/commands/intake/admit.js'
import { amendedText } from '../../../src/commands/intake/amend.js'
import { bodySha } from '../../../src/commands/intake/confirm.js'
import { admittedRecord } from '../../../src/commands/intake/index.js'
import { appendCardEvent } from '../../core/card/card-bodies.js'
import { REVIEW_RECORDED, TASK_COMPLETED, UPDATE_DONE } from '../../core/events/events.js'
import { Rejection } from '../../core/events/stored-event.js'
import { all as pullRequests } from '../../core/pr/pr-readings.js'
import { busOnFakeStore, roundReadsOnFakeStore } from './bus-fake.js'
import { sha } from './github-fake.js'
import { BUS_CONTRACT, liveBench } from './merge-bench.js'
import { closedByRounds } from './rules-on.js'

const RULE_READS = roundReadsOnFakeStore(Rejection)
const { appendEvent, leaseNext } = busOnFakeStore(DatabaseSync, Rejection)
const REVIEW_ROUNDS = RULE_READS.reviewRounds
const ROUND_QUEUES = ['answer', 'review', 'merge'] as const

const PR = 973
const CARD = PR + 100
const HEAD = sha('a')
const PUSHED = sha('b')
const NEXT_PUSH = sha('c')
const FINDING = 'scripts/a.ts:run drops the second row'
const OWNER_WORDS: AmendFlags = { ownerWords: 'keep the second row, one more round' }
const MORE_OWNER_WORDS: AmendFlags = { ownerWords: 'and keep the third row too' }
const WINDOW_EDIT: AmendFlags = { note: 'the window points at the row reader' }
const FIRST_BODY = parkingFileText({
  card: `#${CARD} a-card [implement/netwatch/M/cheap/auto] · depends — · blocks —`,
  branch: `feat/card-${CARD}`,
  touches: ['scripts/a.ts'],
  continue: 'stop',
  who: 'shift',
  body: 'Keep every row.',
})
const benches: MergeBench[] = []

afterEach(() => {
  for (const bench of benches.splice(0))
    bench.close()
})

function admit(bench: MergeBench, text: string, source?: string): void {
  const parsed = parseParkingFile(`${CARD}.md`, text)
  if (parsed.kind === 'refused')
    throw new Error(parsed.reason)
  appendCardEvent(BUS_CONTRACT, bench.db, 'worker:intake:test', admittedRecord({ id: CARD, file: `${CARD}.md`, line: parsed.parked.task.card.line, who: parsed.parked.who, unclear: [], corrections: [], seam: [], risk: [], slices: [], text }, 'auto', bench.clock.now(), source))
  bench.tick()
}

function edited(text: string, flags: AmendFlags): string {
  const next = amendedText(text, flags)
  if (next.kind === 'refused')
    throw new Error(next.why)
  return next.text
}

function amend(bench: MergeBench, text: string, flags: AmendFlags): string {
  const next = edited(text, flags)
  admit(bench, next, AMEND_SOURCE)
  return next
}

function review(bench: MergeBench, head: string, verdict: 'changes' | 'pass', round: string, text: string): void {
  appendEvent(bench.db, { ts: bench.clock.now().toISOString(), type: REVIEW_RECORDED, actor: `worker:review:${round}`, cardId: CARD, pr: PR, head, dedupeKey: `${REVIEW_RECORDED}:${round}`, payload: { head, verdict, reviewer_session: round, findings: verdict === 'pass' ? [] : [FINDING], card_body: bodySha(text) }, legacy: false })
}

function roundLimited(text: string | null = FIRST_BODY): MergeBench {
  const bench = liveBench()
  benches.push(bench)
  if (text !== null)
    admit(bench, text)
  bench.gitHub.open({ number: PR, head: HEAD, review: 'failure' })
  for (let round = 1; round < REVIEW_ROUNDS; round += 1)
    review(bench, sha(String(round)), 'changes', `round-${round}`, text ?? FIRST_BODY)
  review(bench, HEAD, 'changes', `round-${REVIEW_ROUNDS}`, text ?? FIRST_BODY)
  bench.tick()
  return bench
}

function push(bench: MergeBench, head: string, verdict: 'failure' | 'success' = 'failure'): void {
  bench.gitHub.open({ number: PR, head, review: verdict })
  bench.tick()
}

function update(bench: MergeBench, from: string, to: string, verdict: 'failure' | 'success', clean = true): void {
  appendEvent(bench.db, { ts: bench.clock.now().toISOString(), type: UPDATE_DONE, actor: 'worker:update:test', cardId: CARD, pr: PR, head: to, dedupeKey: `${UPDATE_DONE}:${from}:${to}`, payload: { from, to, clean }, legacy: false })
  push(bench, to, verdict)
}

function completeTheAnswer(bench: MergeBench): void {
  const lease = leaseNext(bench.db, pullRequests(bench.db), bench.clock.now().toISOString(), 'answer', 'worker:answer:test')
  if (lease === null)
    throw new Error('no answer was queued')
  appendEvent(bench.db, { ts: bench.clock.now().toISOString(), type: TASK_COMPLETED, actor: lease.actor, cardId: CARD, pr: PR, head: lease.head, dedupeKey: `${TASK_COMPLETED}:${lease.taskKey}:${lease.leaseGen}`, payload: { task_key: lease.taskKey, queue: 'answer', lease_gen: lease.leaseGen }, legacy: false })
  bench.tick()
}

function openQueues(bench: MergeBench, head: string | null): string[] {
  return ROUND_QUEUES.filter(queue => !closedByRounds(bench.db, RULE_READS, bench.clock.now().toISOString(), queue, PR, head))
}

function queued(bench: MergeBench, queue: string): { head: string }[] {
  return bench.db.prepare(`SELECT head FROM tasks WHERE pr = ? AND queue = ? AND state = 'queued'`).all(PR, queue) as { head: string }[]
}

function answerTasks(bench: MergeBench): { task_key: string, head: string, state: string }[] {
  return bench.db.prepare(`SELECT task_key, head, state FROM tasks WHERE pr = ? AND queue = 'answer' ORDER BY task_key`).all(PR) as { task_key: string, head: string, state: string }[]
}

function liveAnswers(bench: MergeBench): { task_key: string, head: string, state: string }[] {
  return answerTasks(bench).filter(task => task.state === 'queued')
}

describe('an owner amend past the review round limit', () => {
  it('an owner amend at the round limit queues exactly one answer on the new body', () => {
    const bench = roundLimited()
    expect(queued(bench, 'answer')).toEqual([])
    expect(openQueues(bench, HEAD)).toEqual([])

    const text = amend(bench, FIRST_BODY, OWNER_WORDS)
    bench.tick()
    bench.tick()

    expect(answerTasks(bench)).toEqual([{ task_key: expect.stringContaining(bodySha(text)), head: HEAD, state: 'queued' }])
    expect(openQueues(bench, HEAD)).toEqual(['answer'])
  })

  it('the push after an owner amend is reviewed and merges only after a pass on it', () => {
    const bench = roundLimited()
    const text = amend(bench, FIRST_BODY, OWNER_WORDS)
    push(bench, PUSHED)

    expect(openQueues(bench, PUSHED)).toEqual(['review'])
    expect(queued(bench, 'merge')).toEqual([])

    review(bench, PUSHED, 'pass', 'after-amend', text)
    push(bench, PUSHED, 'success')

    expect(openQueues(bench, PUSHED)).toContain('merge')
    expect(queued(bench, 'merge')).toEqual([{ head: PUSHED }])
  })

  it('an amend with no new owner words reopens nothing past the round limit', () => {
    const withOwnerWords = edited(FIRST_BODY, OWNER_WORDS)
    for (const [text, flags] of [[FIRST_BODY, WINDOW_EDIT], [FIRST_BODY, { priority: 'p1' }], [FIRST_BODY, { touches: '+scripts/b.ts' }], [withOwnerWords, WINDOW_EDIT]] as const) {
      const bench = roundLimited(text)
      amend(bench, text, flags)
      bench.tick()

      expect(queued(bench, 'answer'), JSON.stringify(flags)).toEqual([])
      expect(openQueues(bench, HEAD), JSON.stringify(flags)).toEqual([])
      push(bench, PUSHED)
      expect(openQueues(bench, PUSHED), JSON.stringify(flags)).toEqual([])
    }
  })

  it('a changes review on the push closes the three queues again', () => {
    const bench = roundLimited()
    const text = amend(bench, FIRST_BODY, OWNER_WORDS)
    push(bench, PUSHED)
    review(bench, PUSHED, 'changes', 'after-amend', text)
    bench.tick()

    expect(openQueues(bench, PUSHED)).toEqual([])
    push(bench, NEXT_PUSH)
    expect(openQueues(bench, NEXT_PUSH)).toEqual([])
  })

  it('a pass under the body before the amend, or on another head, opens no merge', () => {
    const underTheOldBody = roundLimited()
    amend(underTheOldBody, FIRST_BODY, OWNER_WORDS)
    push(underTheOldBody, PUSHED)
    review(underTheOldBody, PUSHED, 'pass', 'old-body', FIRST_BODY)
    push(underTheOldBody, PUSHED, 'success')
    expect(openQueues(underTheOldBody, PUSHED)).not.toContain('merge')

    const onAnotherHead = roundLimited()
    const text = amend(onAnotherHead, FIRST_BODY, OWNER_WORDS)
    push(onAnotherHead, PUSHED)
    review(onAnotherHead, PUSHED, 'pass', 'other-head', text)
    push(onAnotherHead, NEXT_PUSH)
    expect(openQueues(onAnotherHead, NEXT_PUSH)).toEqual(['review'])
  })

  it('owner words after the pass close the merge, and a window edit after it does not', () => {
    const passed = (): { bench: MergeBench, text: string } => {
      const bench = roundLimited()
      const text = amend(bench, FIRST_BODY, OWNER_WORDS)
      push(bench, PUSHED)
      review(bench, PUSHED, 'pass', 'after-amend', text)
      push(bench, PUSHED, 'success')
      return { bench, text }
    }

    const amendedAgain = passed()
    amend(amendedAgain.bench, amendedAgain.text, MORE_OWNER_WORDS)
    expect(openQueues(amendedAgain.bench, PUSHED)).toEqual(['review'])

    const editedByTheWindow = passed()
    amend(editedByTheWindow.bench, editedByTheWindow.text, WINDOW_EDIT)
    expect(openQueues(editedByTheWindow.bench, PUSHED)).toContain('merge')
  })

  it('the owner repeating a line the reviewed body carried is a new word', () => {
    const text = edited(FIRST_BODY, OWNER_WORDS)
    const bench = roundLimited(text)
    amend(bench, text, OWNER_WORDS)

    expect(openQueues(bench, HEAD)).toEqual(['answer'])
  })

  it('owner words reopen nothing unless an amend carries them after a body in force at the review', () => {
    const notAnAmend = roundLimited()
    admit(notAnAmend, edited(FIRST_BODY, OWNER_WORDS))
    expect(openQueues(notAnAmend, HEAD)).toEqual([])

    const noBodyInForce = roundLimited(null)
    amend(noBodyInForce, FIRST_BODY, OWNER_WORDS)
    expect(openQueues(noBodyInForce, HEAD)).toEqual([])
  })

  it('a head the bus never observed, or no head, opens no queue', () => {
    const bench = roundLimited()
    amend(bench, FIRST_BODY, OWNER_WORDS)

    expect(openQueues(bench, NEXT_PUSH)).toEqual([])
    expect(openQueues(bench, null)).toEqual([])
  })

  it('a changes review of a head the bus never observed opens no queue on the observed one', () => {
    const bench = roundLimited()
    review(bench, NEXT_PUSH, 'changes', 'unobserved-head', FIRST_BODY)
    amend(bench, FIRST_BODY, OWNER_WORDS)

    expect(openQueues(bench, HEAD)).toEqual([])
  })

  it('a window edit after a review of the owner-amended body opens no queue', () => {
    const bench = roundLimited()
    const text = amend(bench, FIRST_BODY, OWNER_WORDS)
    review(bench, HEAD, 'changes', 'under-the-owner-words', text)
    amend(bench, text, WINDOW_EDIT)

    expect(openQueues(bench, HEAD)).toEqual([])
  })

  it('owner words admitted before the last review open no queue, even when the reviewed body lost them', () => {
    const bench = roundLimited()
    amend(bench, FIRST_BODY, OWNER_WORDS)
    const text = amend(bench, FIRST_BODY, WINDOW_EDIT)
    review(bench, HEAD, 'changes', 'without-the-owner-words', text)

    expect(openQueues(bench, HEAD)).toEqual([])
  })

  it('a pass under the owner amend holds across a clean update of the passed head, and across no other', () => {
    for (const clean of [true, false]) {
      const bench = roundLimited()
      const text = amend(bench, FIRST_BODY, OWNER_WORDS)
      push(bench, PUSHED)
      review(bench, PUSHED, 'pass', 'after-amend', text)
      update(bench, PUSHED, NEXT_PUSH, 'success', clean)

      expect(openQueues(bench, NEXT_PUSH).includes('merge'), `clean ${clean}`).toBe(clean)
      expect(queued(bench, 'merge'), `clean ${clean}`).toEqual(clean ? [{ head: NEXT_PUSH }] : [])
    }
  })

  it('a clean update of the reviewed head, before or after the owner amend, leaves one live answer on the updated head', () => {
    const updatedFirst = roundLimited()
    update(updatedFirst, HEAD, PUSHED, 'failure')
    const amendedAfter = amend(updatedFirst, FIRST_BODY, OWNER_WORDS)

    const amendedFirst = roundLimited()
    const amendedBefore = amend(amendedFirst, FIRST_BODY, OWNER_WORDS)
    update(amendedFirst, HEAD, PUSHED, 'failure')

    for (const [bench, text] of [[updatedFirst, amendedAfter], [amendedFirst, amendedBefore]] as const) {
      bench.tick()
      expect(liveAnswers(bench)).toEqual([{ task_key: expect.stringContaining(bodySha(text)), head: PUSHED, state: 'queued' }])
      expect(openQueues(bench, PUSHED)).toEqual(['answer'])
    }
  })

  it('a window edit after the answer to the owner amend ended starts no second answer, and new owner words do', () => {
    const bench = roundLimited()
    const text = amend(bench, FIRST_BODY, OWNER_WORDS)
    completeTheAnswer(bench)
    const noted = amend(bench, text, WINDOW_EDIT)
    bench.tick()

    expect(answerTasks(bench).map(task => task.state)).toEqual(['completed'])
    expect(openQueues(bench, HEAD)).toEqual([])

    const again = amend(bench, noted, MORE_OWNER_WORDS)
    bench.tick()

    expect(liveAnswers(bench)).toEqual([{ task_key: expect.stringContaining(bodySha(again)), head: HEAD, state: 'queued' }])
  })

  it('a window edit before the answer to the owner amend leaves one live answer, and its end closes the queue', () => {
    const bench = roundLimited()
    const text = amend(bench, FIRST_BODY, OWNER_WORDS)
    const noted = amend(bench, text, WINDOW_EDIT)
    bench.tick()

    expect(liveAnswers(bench)).toEqual([{ task_key: expect.stringContaining(bodySha(noted)), head: HEAD, state: 'queued' }])
    completeTheAnswer(bench)
    expect(openQueues(bench, HEAD)).toEqual([])
  })

  it('an answer that ends under the body before the owner amend leaves the owner words to be answered', () => {
    const bench = roundLimited()
    const text = amend(bench, FIRST_BODY, OWNER_WORDS)
    const [first] = liveAnswers(bench)
    amend(bench, text, MORE_OWNER_WORDS)
    appendEvent(bench.db, { ts: bench.clock.now().toISOString(), type: TASK_COMPLETED, actor: 'worker:answer:test', cardId: CARD, pr: PR, head: HEAD, dedupeKey: `${TASK_COMPLETED}:late`, payload: { task_key: first!.task_key, queue: 'answer', lease_gen: 1 }, legacy: false })

    expect(openQueues(bench, HEAD)).toEqual(['answer'])
  })

  it('a completed witness of the amended body does not answer the owner words', () => {
    const bench = roundLimited()
    const text = amend(bench, FIRST_BODY, OWNER_WORDS)
    appendEvent(bench.db, { ts: bench.clock.now().toISOString(), type: TASK_COMPLETED, actor: 'worker:witness:test', cardId: CARD, pr: PR, head: HEAD, dedupeKey: `${TASK_COMPLETED}:witness`, payload: { task_key: `witness:${CARD}:${PR}:${HEAD}:card-body-${bodySha(text)}`, queue: 'witness', lease_gen: 1 }, legacy: false })

    expect(openQueues(bench, HEAD)).toEqual(['answer'])
  })

  it('a window note that quotes the owner prefix inside its line reopens nothing', () => {
    const bench = roundLimited()
    const text = amend(bench, FIRST_BODY, { note: `the window repeats "${OWNER_WORDS_PREFIX}one more round"` })
    bench.tick()

    expect(text).toContain(OWNER_WORDS_PREFIX)
    expect(queued(bench, 'answer')).toEqual([])
    expect(openQueues(bench, HEAD)).toEqual([])
  })
})
