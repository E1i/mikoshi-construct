import type { CardTreeTools } from '../../../nodes/answer/card-tree.js'
import type { MergeBench } from '../../bus/merge-bench.js'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, describe, expect, it } from 'vitest'
import { textSha } from '../../../../src/card/text-sha.js'
import { CARD_ADMITTED, CARD_STARTED, MAIN_SETTLED, OWNER_WAIT_OPENED, PR_CLOSED, PR_OBSERVED, REVIEW_RECORDED } from '../../../core/events/events.js'
import { Rejection } from '../../../core/events/stored-event.js'
import { all as pullRequests } from '../../../core/pr/pr-readings.js'
import { TICK_MS } from '../../../core/session/cadence.js'
import { AnswerSources } from '../../../nodes/answer/duties/source.js'
import { SILENT_MS } from '../../../supervisor/liveness-sites.js'
import { openRedMainWaits, redMainWaitText } from '../../../supervisor/release-waits.js'
import { answerCandidatesOf, AnswerExecutorOnTheFake } from '../../bus/answer-detection.js'
import { busOnFakeStore, releaseWaitsOnFakeStore } from '../../bus/bus-fake.js'
import { sha } from '../../bus/github-fake.js'
import { cardTransitionsOnTheFake, eventsOf, mergeBench, projectionsOnTheFake, taskState } from '../../bus/merge-bench.js'

const { appendEvent, leaseNext, queueTask, reduce } = busOnFakeStore(DatabaseSync, Rejection)

const CARD = 3538
const PR = 938
const HEAD = sha('a')
const MERGE_PR = 937
const [GREEN, RED, RED_AGAIN, HEALED, RED_LATER] = ['4', '5', '6', '7', '8'].map(sha) as [string, string, string, string, string]
const ON_MAIN = 'scripts/tests/a.test.ts > a law > holds'
const ALSO_ON_MAIN = 'scripts/tests/b.test.ts > another law > holds'
const ITS_OWN = 'scripts/tests/c.test.ts > the change > works'

const benches: MergeBench[] = []

afterEach(() => {
  for (const made of benches.splice(0))
    made.close()
})

type Payload = Record<string, unknown>

class RedPull {
  readonly made = mergeBench()
  sessions = 0
  private written = 0

  constructor(failures: string[] | undefined, observed: Payload = {}) {
    benches.push(this.made)
    const text = `card: #${CARD} card-${CARD} [implement/construct/M/cheap/auto] · depends — · blocks —\nbranch: feat/card-${CARD}\ntouches: scripts/a.ts\ncontinue: stop\nwho: shift\n\nAnswer it.\n`
    this.happened(CARD_ADMITTED, { cardId: CARD }, { card: `#${CARD}`, lane: 'lane-1', text, textSha: textSha(text) })
    this.happened(CARD_STARTED, { cardId: CARD }, { session: 'card-session-1', worktree: '/nowhere', branch: `feat/card-${CARD}`, base: sha('1') })
    this.happened(PR_OBSERVED, { cardId: CARD, pr: PR, head: HEAD }, { card_id: CARD, base: 'main', head: HEAD, mergeable: 'clean', ci: 'red', failed_checks: ['vitest 3/8'], ...(failures === undefined ? {} : { failures }), auto_merge: false, draft: false, body_sha: 'b', ...observed })
  }

  private get ts(): string {
    return this.made.clock.now().toISOString()
  }

  happened(type: string, on: { cardId?: number, pr?: number, head?: string }, payload: Payload): void {
    this.written += 1
    appendEvent(this.made.db, { ts: this.ts, type, actor: 'worker:launch:red-base', cardId: on.cardId ?? null, pr: on.pr ?? null, head: on.head ?? null, dedupeKey: `red-base:${this.written}`, payload, legacy: false })
    reduce(this.made.db, 'pending', projectionsOnTheFake())
  }

  mainSettled(commit: string, ci: 'green' | 'red', failures: string[] = []): void {
    this.happened(MAIN_SETTLED, {}, { sha: commit, ci, failures })
  }

  tasks(): ReturnType<typeof answerCandidatesOf> {
    return answerCandidatesOf(this.made.db, this.ts).filter(task => task.pr === PR)
  }

  queued(): void {
    for (const task of this.tasks())
      queueTask(this.made.db, this.ts, task)
  }

  lease(): NonNullable<ReturnType<typeof leaseNext>> | null {
    return leaseNext(this.made.db, pullRequests(this.made.db), this.ts, 'answer', 'worker:answer:worker-1')
  }

  sources(): AnswerSources {
    return new AnswerSources({ answers: cardTransitionsOnTheFake().bus.answers(this.made.db), clock: this.made.clock.now })
  }

  executor(): AnswerExecutorOnTheFake {
    const trees: CardTreeTools = { home: '/nowhere', exists: () => true, branchOf: () => `feat/card-${CARD}`, recreate: () => {}, bringTo: () => {} }
    const answerer = async (): Promise<never> => {
      this.sessions += 1
      throw new Error('no session may run')
    }
    return new AnswerExecutorOnTheFake({ silentMs: SILENT_MS, db: this.made.db, cards: cardTransitionsOnTheFake(), answerer, ownerMerges: () => '', clock: this.made.clock.now, trees, dirty: () => false, liveSession: () => null })
  }

  alarms(): string[] {
    openRedMainWaits(releaseWaitsOnFakeStore(Rejection, this.made.db), this.ts)
    return eventsOf(this.made.db, OWNER_WAIT_OPENED).map(wait => String(wait.text))
  }
}

describe('a red pull request on a red main', () => {
  it.each([
    { name: 'the same failures', failures: [ON_MAIN, ALSO_ON_MAIN] },
    { name: 'some of them', failures: [ALSO_ON_MAIN] },
  ])('$name as main open no answer task', ({ failures }) => {
    const pull = new RedPull(failures)
    expect(pull.tasks()).toHaveLength(1)
    pull.mainSettled(RED, 'red', [ON_MAIN, ALSO_ON_MAIN])
    expect(pull.tasks()).toEqual([])
  })

  it('one failure of its own opens the answer task', () => {
    const pull = new RedPull([ON_MAIN, ITS_OWN])
    pull.mainSettled(RED, 'red', [ON_MAIN, ALSO_ON_MAIN])
    expect(pull.tasks()).toEqual([expect.objectContaining({ queue: 'answer', cardId: CARD, pr: PR, head: HEAD })])
  })

  it.each([
    { name: 'were not recorded', failures: undefined, main: [ON_MAIN] },
    { name: 'could not be read', failures: [], main: [ON_MAIN] },
    { name: 'of main could not be read', failures: [ON_MAIN], main: [] },
  ])('failures that $name open the answer task as before', ({ failures, main }) => {
    const pull = new RedPull(failures)
    pull.mainSettled(RED, 'red', main)
    expect(pull.tasks()).toHaveLength(1)
  })

  it('a changes verdict opens its task though every failure is on main', () => {
    const pull = new RedPull([ON_MAIN], { verdict_on_head: 'changes' })
    pull.happened(REVIEW_RECORDED, { cardId: CARD, pr: PR, head: HEAD }, { head: HEAD, verdict: 'changes', findings: ['a defect'] })
    pull.mainSettled(RED, 'red', [ON_MAIN])
    expect(pull.tasks()).toHaveLength(1)
  })

  it('a green main opens the answer task again on the same head', () => {
    const pull = new RedPull([ON_MAIN])
    pull.mainSettled(RED, 'red', [ON_MAIN])
    expect(pull.tasks()).toEqual([])
    pull.mainSettled(HEALED, 'green')
    expect(pull.tasks()).toHaveLength(1)
  })

  it('a task queued before main settled red waits at the lease with no session, and is answered once main is green', async () => {
    const pull = new RedPull([ON_MAIN])
    pull.queued()
    pull.mainSettled(RED, 'red', [ON_MAIN])
    const lease = pull.lease()!

    expect(pull.sources().sourceOf(lease)).toBeNull()
    expect(await pull.executor().answer(lease)).toMatchObject({ kind: 'waiting', reason: 'fails_only_with_main' })
    expect(pull.sessions).toBe(0)
    expect(taskState(pull.made.db, lease.taskKey)).toMatchObject({ state: 'queued', failures: 0 })
    expect(pull.lease()).toBeNull()

    pull.mainSettled(HEALED, 'green')
    pull.made.clock.advance(10 * TICK_MS)
    expect(pull.sources().sourceOf(pull.lease()!)).toMatchObject({ kind: 'ci', failedChecks: ['vitest 3/8'] })
  })
})

describe('the alarm of a red main', () => {
  it('a red stretch raises one alarm that names the first red merge, and the next stretch raises its own', () => {
    const pull = new RedPull([ON_MAIN])
    pull.happened(PR_CLOSED, { pr: MERGE_PR }, { merged: true, commit: RED })
    pull.mainSettled(GREEN, 'green')
    expect(pull.alarms()).toEqual([])

    pull.mainSettled(RED, 'red', [ON_MAIN])
    expect(pull.alarms()).toEqual([redMainWaitText(RED, MERGE_PR)])
    expect(pull.alarms()[0]).toContain(`#${MERGE_PR}`)
    expect(pull.alarms()[0]).toContain(RED)

    pull.mainSettled(RED_AGAIN, 'red', [ON_MAIN])
    expect(pull.alarms()).toHaveLength(1)

    pull.mainSettled(HEALED, 'green')
    pull.mainSettled(RED_LATER, 'red')
    expect(pull.alarms()).toEqual([redMainWaitText(RED, MERGE_PR), redMainWaitText(RED_LATER)])
  })
})
