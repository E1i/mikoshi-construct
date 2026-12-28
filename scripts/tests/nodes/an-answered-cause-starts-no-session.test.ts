import type { Answerer } from '../../nodes/answer/answerer-contract.js'
import type { CardTreeTools } from '../../nodes/answer/card-tree.js'
import type { Lease } from '../bus/bus-fake.js'
import type { MergeBench } from '../bus/merge-bench.js'
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { textSha } from '../../../src/card/text-sha.js'
import { AMEND_SOURCE } from '../../../src/commands/intake/admit.js'
import { CARD_ADMITTED, CARD_ANSWERED, CARD_STARTED, CARD_STOPPED, DECISION_RECORDED, OWNER_WAIT_OPENED, POLICY_DENIED, QUESTION_AGENT, REVIEW_RECORDED, TASK_FAILED } from '../../core/events/events.js'
import { Rejection } from '../../core/events/stored-event.js'
import { all as pullRequests } from '../../core/pr/pr-readings.js'
import { SILENT_MS } from '../../supervisor/liveness-sites.js'
import { AnswerExecutorOnTheFake as AnswerExecutor } from '../bus/answer-detection.js'
import { busOnFakeStore } from '../bus/bus-fake.js'
import { sha } from '../bus/github-fake.js'
import { cardTransitionsOnTheFake, eventsOf, mergeBench, taskState } from '../bus/merge-bench.js'

const { appendEvent, leaseNext } = busOnFakeStore(DatabaseSync, Rejection)

const CARD = 3291
const PR = CARD - 100
const JUDGED = sha('a')
const PUSHED = sha('d')
const LAUNCHER = 'worker:launch:launch-1'
const ANSWERER = 'worker:answer:worker-1'

const benches: MergeBench[] = []
const roots: string[] = []

beforeEach(() => {
  vi.spyOn(console, 'log').mockImplementation(() => {})
  vi.spyOn(console, 'error').mockImplementation(() => {})
})

afterEach(() => {
  vi.restoreAllMocks()
  for (const made of benches.splice(0))
    made.close()
  for (const root of roots.splice(0))
    rmSync(root, { recursive: true, force: true })
})

function cardText(note = ''): string {
  return `card: #${CARD} card-${CARD} [implement/construct/M/cheap/auto] · depends — · blocks —\nbranch: feat/card-${CARD}\ntouches: scripts/a.ts\ncontinue: stop\nwho: shift\n\nAnswer it.\n${note}`
}

class AnsweredCard {
  readonly made = mergeBench()
  readonly sessions = vi.fn<Answerer>(async () => ({ session: 'answer-session', resumed: true, before: PUSHED, after: PUSHED, owner: null }))
  private readonly executor: AnswerExecutor
  private written = 0

  constructor() {
    benches.push(this.made)
    const trees = mkdtempSync(path.join(tmpdir(), 'answered-cause-'))
    roots.push(trees)
    const worktree = path.join(trees, `mc-${CARD}`)
    mkdirSync(worktree)
    const text = cardText()
    this.write(CARD_ADMITTED, 'worker:intake:by-hand', { card: `#${CARD}`, lane: 'lane-1', text, textSha: textSha(text) })
    this.write(CARD_STARTED, LAUNCHER, { session: 'card-session-1', worktree, branch: `feat/card-${CARD}`, base: sha('1') })
    const cardTrees: CardTreeTools = { home: trees, exists: () => true, branchOf: () => `feat/card-${CARD}`, recreate: () => {}, bringTo: () => {} }
    this.executor = new AnswerExecutor({ silentMs: SILENT_MS, db: this.made.db, cards: cardTransitionsOnTheFake(), answerer: this.sessions, ownerMerges: () => '', clock: this.made.clock.now, trees: cardTrees, dirty: () => false, liveSession: () => null })
  }

  private write(type: Parameters<typeof appendEvent>[1]['type'], actor: string, payload: Record<string, unknown>, at: { pr?: number, head?: string, cardId?: number | null } = {}): number {
    this.written += 1
    appendEvent(this.made.db, { ts: this.ts(), type, actor, cardId: at.cardId === undefined ? CARD : at.cardId, pr: at.pr ?? null, head: at.head ?? null, dedupeKey: `${type}:${CARD}:${this.written}`, payload, legacy: false })
    return Number((this.made.db.prepare('SELECT max(id) AS id FROM events WHERE type = ?').get(type) as { id: number }).id)
  }

  private ts(): string {
    return this.made.clock.now().toISOString()
  }

  pullRequestAt(head: string): void {
    this.made.gitHub.open({ number: PR, head })
    this.made.tick()
  }

  push(from: string, to: string): number {
    return this.write(CARD_ANSWERED, ANSWERER, { session: 'answer-session-0', from, to }, { pr: PR, head: to })
  }

  changesVerdictOn(head: string): number {
    this.made.gitHub.open({ number: PR, review: 'failure', head })
    const verdict = this.write(REVIEW_RECORDED, 'worker:review:reviewer-1', { head, verdict: 'changes', reviewer_session: 'reviewer-1', findings: ['the fix is missing'] }, { pr: PR, head })
    this.made.tick()
    return verdict
  }

  stop(asked = 'which name to keep'): number {
    return this.write(CARD_STOPPED, LAUNCHER, { reason: QUESTION_AGENT, detail: `card #${CARD} asks ${asked}` })
  }

  amend(): void {
    const text = cardText('Amended.\n')
    this.write(CARD_ADMITTED, 'worker:intake:by-hand', { card: `#${CARD}`, lane: 'lane-1', text, textSha: textSha(text), source: AMEND_SOURCE })
  }

  decide(decision: number, scope: number): void {
    this.write(DECISION_RECORDED, 'owner', { source: 'owner', decision_id: decision, text: `#${scope}: keep the first name`, scope: [scope] }, { cardId: null })
    this.made.tick()
  }

  lease(): Lease | null {
    return leaseNext(this.made.db, pullRequests(this.made.db), this.ts(), 'answer', ANSWERER)
  }

  async round(): Promise<{ taskKey: string, outcome: Awaited<ReturnType<AnswerExecutor['answer']>> }> {
    const lease = this.lease()
    if (lease === null)
      throw new Error('no answer task is queued')
    return { taskKey: lease.taskKey, outcome: await this.executor.answer(lease) }
  }

  expectNoRound(): void {
    expect(this.sessions).not.toHaveBeenCalled()
    expect(eventsOf(this.made.db, OWNER_WAIT_OPENED)).toEqual([])
    expect(eventsOf(this.made.db, TASK_FAILED)).toEqual([])
  }
}

describe('an answer task whose cause an earlier push of the card answered', () => {
  it('a changes verdict on an old head after the answering push starts no session', async () => {
    const card = new AnsweredCard()
    card.pullRequestAt(JUDGED)
    const push = card.push(JUDGED, PUSHED)
    const verdict = card.changesVerdictOn(JUDGED)

    const { taskKey, outcome } = await card.round()

    expect(taskKey).toMatch(new RegExp(`:act-verdict-${verdict}$`))
    expect(outcome).toMatchObject({ kind: 'denied', denial: { kind: 'technical', reason: 'answered_cause' }, next: 'superseded' })
    const [denied] = eventsOf(card.made.db, POLICY_DENIED)
    expect(denied).toMatchObject({ command: 'answer', reason: 'answered_cause' })
    for (const named of [`verdict ${verdict} on ${JUDGED}`, `push ${push}`, PUSHED])
      expect(String(denied?.detail)).toContain(named)
    card.expectNoRound()

    card.made.tick()

    expect(card.lease()).toBeNull()
    expect(taskState(card.made.db, taskKey).state).toBe('superseded')
    card.expectNoRound()
  })

  it('an answered stop set again on the new head starts no session and opens no wait', async () => {
    const card = new AnsweredCard()
    card.pullRequestAt(JUDGED)
    const first = card.stop()
    const push = card.push(JUDGED, PUSHED)
    card.pullRequestAt(PUSHED)
    const copy = card.stop()
    card.made.tick()

    const { taskKey, outcome } = await card.round()

    expect(taskKey).toMatch(new RegExp(`:${PUSHED}:stop-${copy}$`))
    expect(outcome).toMatchObject({ kind: 'denied', denial: { reason: 'answered_cause', detail: expect.stringContaining(`stop ${first}, set again as ${copy}, is older than the push ${push}`) }, next: 'superseded' })
    card.made.tick()
    expect(card.lease()).toBeNull()
    expect(taskState(card.made.db, taskKey).state).toBe('superseded')
    card.expectNoRound()
  })

  it('the same stop after an amend of the body starts a session', async () => {
    const card = new AnsweredCard()
    card.pullRequestAt(JUDGED)
    card.stop()
    card.push(JUDGED, PUSHED)
    card.pullRequestAt(PUSHED)
    const copy = card.stop()
    card.amend()
    card.made.tick()

    const { taskKey } = await card.round()

    expect(taskKey).toMatch(new RegExp(`:stop-${copy}$`))
    expect(card.sessions).toHaveBeenCalled()
  })

  it('a changes verdict on the current head starts a session', async () => {
    const card = new AnsweredCard()
    card.pullRequestAt(JUDGED)
    card.push(JUDGED, PUSHED)
    card.pullRequestAt(PUSHED)
    card.changesVerdictOn(PUSHED)

    await card.round()

    expect(card.sessions).toHaveBeenCalled()
  })

  it('a decision of the owner on the card after the push starts a session', async () => {
    const card = new AnsweredCard()
    card.pullRequestAt(JUDGED)
    card.stop()
    card.push(JUDGED, PUSHED)
    card.pullRequestAt(PUSHED)
    const copy = card.stop()
    card.decide(901, CARD)

    const { taskKey } = await card.round()

    expect(taskKey).toContain(`:stop-${copy}`)
    expect(card.sessions).toHaveBeenCalled()
  })

  it('a decision on another card does not reopen an answered stop', async () => {
    const card = new AnsweredCard()
    card.pullRequestAt(JUDGED)
    card.stop()
    card.push(JUDGED, PUSHED)
    card.pullRequestAt(PUSHED)
    card.stop()
    card.decide(902, CARD + 1)

    expect((await card.round()).outcome).toMatchObject({ denial: { reason: 'answered_cause' } })
    card.expectNoRound()
  })

  it('a round of the card that pushed no new head answers no cause', async () => {
    const card = new AnsweredCard()
    card.pullRequestAt(JUDGED)
    card.push(JUDGED, JUDGED)
    card.changesVerdictOn(JUDGED)

    await card.round()

    expect(card.sessions).toHaveBeenCalled()
  })

  it('a stop younger than the push starts a session', async () => {
    const card = new AnsweredCard()
    card.pullRequestAt(JUDGED)
    card.push(JUDGED, PUSHED)
    card.pullRequestAt(PUSHED)
    card.stop()
    card.made.tick()

    await card.round()

    expect(card.sessions).toHaveBeenCalled()
  })

  it('a different question asked after the push starts a session', async () => {
    const card = new AnsweredCard()
    card.pullRequestAt(JUDGED)
    card.stop()
    card.push(JUDGED, PUSHED)
    card.pullRequestAt(PUSHED)
    card.stop('which file to cut')
    card.made.tick()

    await card.round()

    expect(card.sessions).toHaveBeenCalled()
  })
})
