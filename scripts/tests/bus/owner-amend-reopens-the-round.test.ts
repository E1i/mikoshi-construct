import type { AmendFlags } from '../../../src/commands/intake/amend.js'
import type { MergeBench } from './merge-bench.js'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, describe, expect, it } from 'vitest'
import { parkingFileText, parseParkingFile } from '../../../src/card/parking.js'
import { AMEND_SOURCE } from '../../../src/commands/intake/admit.js'
import { amendedText } from '../../../src/commands/intake/amend.js'
import { bodySha } from '../../../src/commands/intake/confirm.js'
import { admittedRecord } from '../../../src/commands/intake/index.js'
import { appendCardEvent } from '../../core/card-bodies.js'
import { REVIEW_RECORDED } from '../../core/events.js'
import { Rejection } from '../../core/stored-event.js'
import { closedByRounds } from '../../policy/round-limit-decision.js'
import { busOnFakeStore, roundReadsOnFakeStore } from './bus-fake.js'
import { sha } from './github-fake.js'
import { BUS_CONTRACT, liveBench } from './merge-bench.js'

const RULE_READS = roundReadsOnFakeStore(Rejection)
const { appendEvent } = busOnFakeStore(DatabaseSync, Rejection)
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

function openQueues(bench: MergeBench, head: string | null): string[] {
  return ROUND_QUEUES.filter(queue => !closedByRounds(bench.db, RULE_READS, bench.clock.now().toISOString(), queue, PR, head))
}

function queued(bench: MergeBench, queue: string): { head: string }[] {
  return bench.db.prepare(`SELECT head FROM tasks WHERE pr = ? AND queue = ? AND state = 'queued'`).all(PR, queue) as { head: string }[]
}

function answerTasks(bench: MergeBench): { task_key: string, head: string, state: string }[] {
  return bench.db.prepare(`SELECT task_key, head, state FROM tasks WHERE pr = ? AND queue = 'answer' ORDER BY task_key`).all(PR) as { task_key: string, head: string, state: string }[]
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
})
