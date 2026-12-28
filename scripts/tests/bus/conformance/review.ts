import type { BusEvent } from '../../../core/db.js'
import type { SessionBeatBus } from '../../../core/repositories/session-beat-repository.js'
import type { Review, ReviewedTree, TreeState, TreeTools } from '../../../nodes/review/reviewer.js'
import type { ReviewRunOnFakeStore as ReviewRun, WorkerPartsOnFakeStore as WorkerParts } from '../bus-fake.js'
import type { NodeOnBothBuses } from './shared.js'
import { existsSync } from 'node:fs'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { describe, expect, it, vi } from 'vitest'
import { textSha } from '../../../../src/card/text-sha.js'
import { readAttachRecord } from '../../../../src/commands/attach/record.js'
import { appendEvent, openBus } from '../../../core/db.js'
import { EITHER_JOURNAL, events } from '../../../core/events-query.js'
import { ARTIFACT_REMOVED, BOARD_ALARM, CARD_ADMITTED, PR_CLOSED, PR_OBSERVED, PROCESS_JUDGED, SESSION_HEARTBEAT } from '../../../core/events/events.js'
import { BUS_DB_VARIABLE, busDirOf, defaultBusPath } from '../../../core/layout/bus-path.js'
import * as leaseModule from '../../../core/lease.js'
import { all as pullRequests } from '../../../core/pr/pr-readings.js'
import * as queueModule from '../../../core/queue.js'
import { keyOf } from '../../../core/queue.js'
import { reduce } from '../../../core/reducer.js'
import { shadowReading } from '../../../core/session/report.js'
import { Rejection } from '../../../core/stored.js'
import { REVIEW_NODE } from '../../../nodes/node-rows.js'
import { fullReview } from '../../../nodes/review/review-depth.js'
import { recordLeftovers, ReviewExecutor } from '../../../nodes/review/review-executor.js'
import { busReviewPulse, ReviewNode, reviewsOf, ReviewWorker, runReview, sparingLiveLeases, startReviewWorkers } from '../../../nodes/review/review-root.js'
import * as reviewWorkerModule from '../../../nodes/review/review-worker.js'
import { ReviewFailed } from '../../../nodes/review/reviewer.js'
import { roleStampOf } from '../../../policy/role-contract.js'
import { SWITCH_FLAG } from '../../../ports/bus-process-flags.js'
import { cardIdOfDescription, prBodySha } from '../../../ports/identifier-shapes.js'
import { InMemoryProcessTable } from '../../../ports/process-table.js'
import { factoryText } from '../../../ports/repository-text.js'
import { requiredCheckOf } from '../../../ports/snapshot.js'
import { busProjections, openComposedBus, REVIEW_BUS, reviewLaunch, SESSION_BUS } from '../../../supervisor/composition.js'
import { reviewCandidates } from '../../../supervisor/derive-queues.js'
import { busShadowProblemsOn, startReviewWorkerOn } from '../../../supervisor/review-bg-process.js'
import { busShadowProblems, startReviewWorker } from '../../../supervisor/review-bg.js'
import { busSessionPulseOn, lastHeartbeatOn, lastProcessBeatsOn, recordHeartbeatOn, recordProcessHeartbeatOn, reviewBgBusOf, stillSilent } from '../bound-supervisor.js'
import * as fakeModule from '../bus-fake.js'
import { FakeStaleLease } from '../bus-fake.js'
import { FakeGitHub } from '../github-fake.js'
import { cardBusOnTheFake, cardTransitionsOnTheFake, BUS_CONTRACT as FAKE_CONTRACT, liveBench, projectionsOnTheFake } from '../merge-bench.js'
import { candidatesOnTheFake } from '../merge-detection.js'
import { ACTOR, ADMISSION_AND_TASK, answerOf, at, BODY, CARD, CARDS, event, HEAD, NOW, onPr, onTheFixedTime, OTHER_HEAD, portAt, scratchHome, SILENT_MS, StaleLease, storedEvents } from './shared.js'

const NO_PROCESSES = new InMemoryProcessTable({ rows: [] })

export function reviewBusOnTheFake(): ReturnType<typeof fakeModule.reviewBusOnFakeStore> {
  return fakeModule.reviewBusOnFakeStore(DatabaseSync, Rejection, { cardsOf: cardBusOnTheFake, defaultPath: defaultBusPath })
}

export function reviewCandidatesOnTheFake(db: DatabaseSync, ts: string): ReturnType<typeof reviewCandidates> {
  return reviewCandidates(candidatesOnTheFake(db), ts)
}

export function reviewNodes(): NodeOnBothBuses {
  return { real: ReviewNode, fake: fakeModule.ReviewNodeOnFakeStore }
}

export function reviewCases(): void {
  describe('the node, review, answerer and report parts of the fake answer as the real ones', () => {
    onTheFixedTime()
    const scratch = scratchHome('bus-fake-parts-')
    const FAKE_REVIEW = reviewBusOnTheFake()
    const FAKE_EXECUTOR_BUS = fakeModule.reviewExecutorBusOnFakeStore(Rejection, FAKE_CONTRACT)

    it('the review bus reads the reopening, the close key and the leases of a pull request as the real one does', () => {
      const seen = (key: string, type: string, pr = 40): BusEvent => event({ type, dedupeKey: key, actor: 'netwatch', pr, head: HEAD, payload: { merged: false } })
      const merge = onPr('merge', CARD, 40)
      const steps: readonly ((db: DatabaseSync) => unknown)[] = [
        () => null,
        db => appendEvent(db, seen('seen', PR_OBSERVED)),
        db => appendEvent(db, seen('closed', PR_CLOSED)),
        db => appendEvent(db, seen('another seen', PR_OBSERVED, 41)),
        db => appendEvent(db, seen('reopened', PR_OBSERVED)),
        db => appendEvent(db, seen('seen again', PR_OBSERVED)),
        db => appendEvent(db, seen('closed again', PR_CLOSED)),
        db => queueModule.queueTask(db, at(1), merge),
        db => leaseModule.leaseQueued(db, at(2), keyOf(merge), ACTOR),
      ]
      const read = (bus: Pick<typeof FAKE_REVIEW, 'reopeningOf' | 'closedKey' | 'leasedOn'>, db: DatabaseSync): unknown[] => [40, 41, 42].map((pr) => {
        const reopening = bus.reopeningOf(db)(pr)
        return [reopening, bus.closedKey(pr, reopening), bus.leasedOn(db, 'merge', pr)]
      })
      const db = openBus(':memory:')
      const answers = steps.map((step) => {
        step(db)
        const real = read(REVIEW_BUS, db)
        expect(read(FAKE_REVIEW, db)).toEqual(real)
        return real[0]
      })
      db.close()
      expect(answers[0]).toEqual([null, 'pr:40:closed', false])
      expect(answers[5]).toEqual([4, 'pr:40:closed:after-4', false])
      expect(answers.at(-1)).toEqual([null, 'pr:40:closed', true])
      expect([FAKE_REVIEW.RENEW_MS, FAKE_REVIEW.EITHER_JOURNAL, FAKE_REVIEW.defaultPath()]).toEqual([REVIEW_BUS.RENEW_MS, REVIEW_BUS.EITHER_JOURNAL, REVIEW_BUS.defaultPath()])
      expect([new FakeStaleLease('moved on'), new Error('other')].map(FAKE_REVIEW.isStaleLease)).toEqual([new StaleLease('moved on'), new Error('other')].map(REVIEW_BUS.isStaleLease))
    })

    it('the sessions under live review leases are the ones the real reader names', () => {
      const db = openBus(':memory:')
      const [live, ended] = [onPr('review', CARD, 40), onPr('review', 8, 41)]
      const [, endedLease] = [live, ended].map((of) => {
        queueModule.queueTask(db, NOW, of)
        return leaseModule.leaseQueued(db, NOW, keyOf(of), 'worker:review:w1')!
      })
      const beats: readonly [number, unknown, string, number][] = [
        [CARD, 'live', keyOf(live), 1],
        [CARD, 'of an older lease', keyOf(live), 0],
        [CARD, 'of another task', 'answer:7:40', 1],
        [CARD, 12, keyOf(live), 1],
        [8, 'of a released lease', keyOf(ended), 1],
        [404, 'of no lease', keyOf(live), 1],
      ]
      for (const [cardId, session, beating, leaseGen] of beats)
        appendEvent(db, event({ type: SESSION_HEARTBEAT, dedupeKey: `${SESSION_HEARTBEAT}:${cardId}:${String(session)}`, cardId, payload: { session, task_key: beating, lease_gen: leaseGen } }))
      const readByBoth = (): Set<string> => {
        const real = reviewsOf(db).sessionsUnderLiveLeases()
        expect(fakeModule.sessionsUnderLiveLeasesOnFakeStore(Rejection)(db)).toEqual(real)
        return real
      }
      expect(readByBoth()).toEqual(new Set(['live', 'of a released lease']))
      leaseModule.releaseTask(db, CARDS, at(1), endedLease!, 'restart_cut')
      expect(readByBoth()).toEqual(new Set(['live']))
      db.close()
    })

    it('the review executor bus names the left tree and reads the input of a review key as the real one does', () => {
      const key = `review:${CARD}:40:${HEAD}`
      const keys = [key, `${key}:pr-body-${BODY}:card-body-${BODY}`, `${key}:pr-body-${BODY}:card-body--`]
      expect(FAKE_EXECUTOR_BUS.TREE_LEFT).toBe(REVIEW_BUS.TREE_LEFT)
      expect(keys.map(FAKE_EXECUTOR_BUS.reviewInputOfKey)).toEqual(keys.map(REVIEW_BUS.reviewInputOfKey))
      expect(keys.map(FAKE_EXECUTOR_BUS.reviewInputOfKey)).toEqual([undefined, { prBody: BODY, cardBody: BODY }, { prBody: BODY, cardBody: null }])
    })

    const REVIEW_WIRING: fakeModule.FakeReviewWiring = { rejection: Rejection, bus: FAKE_EXECUTOR_BUS, executor: ReviewExecutor, cards: cardTransitionsOnTheFake(), pullRequests, requiredCheck: () => requiredCheckOf(readAttachRecord), decisionsOnTheCard: reviewWorkerModule.decisionsOnTheCard, textSha }
    type BuiltReviewer = (parts: WorkerParts) => Pick<ReviewWorker, 'actor' | 'step' | 'stepOn'>

    async function reviewedBy(built: BuiltReviewer, review: Pick<Review, 'verdict' | 'findings'>, admittedSha: (text: string) => string): Promise<{ cards: (string | null)[], steps: unknown[], events: unknown[], tasks: unknown[] }> {
      vi.spyOn(console, 'log').mockImplementation(() => {})
      vi.spyOn(console, 'error').mockImplementation(() => {})
      const bench = liveBench()
      const text = 'Make the card right.'
      const cards: (string | null)[] = []
      appendEvent(bench.db, event({ ts: bench.clock.now().toISOString(), type: CARD_ADMITTED, actor: 'policy', dedupeKey: `${CARD_ADMITTED}:${CARD}`, cardId: CARD, payload: { lane: 'lane-a', decision: 'auto', contour: 'cheap', depends: [], admission: 'admission-7', text, textSha: admittedSha(text), bodySha: textSha(text) } }))
      const worker = built({ silentMs: SILENT_MS, db: bench.db, clock: bench.clock.now, session: 'w1', gitHub: bench.gitHub.client, publish: bench.gitHub.publish, isolation: () => ({ level: 'full', mechanism: 'claude-code-sandbox', gaps: [] }), plan: () => fullReview('a fixed plan'), reviewer: async (_lease, _plan, card) => {
        cards.push(card ?? null)
        return { ...review, session: 'reviewer-1' }
      } })
      const steps: unknown[] = [await worker.step()]
      for (const head of [HEAD, OTHER_HEAD]) {
        bench.gitHub.open({ number: 40, head, body: `#${CARD} a-card [implement/construct/S/cheap/auto] · depends — · blocks —` })
        bench.tick()
        const queued = bench.db.prepare(`SELECT task_key FROM tasks WHERE queue = 'review' AND state = 'queued'`).get() as { task_key: string }
        steps.push(head === HEAD ? await worker.step() : await worker.stepOn(queued.task_key), await worker.stepOn(queued.task_key))
      }
      const reviewed = {
        cards,
        steps,
        events: events(bench.db, { legacy: EITHER_JOURNAL }).map(({ payload: _payload, data, ...row }) => ({ ...row, data: { ...data, ms: undefined } })),
        tasks: bench.db.prepare('SELECT task_key, state, lease_gen, lease_until, failures FROM tasks ORDER BY id').all(),
      }
      bench.close()
      return reviewed
    }

    it.each<[string, Pick<Review, 'verdict' | 'findings'>, (text: string) => string, string | null]>([
      ['a pass on the admitted card body', { verdict: 'pass', findings: [] }, textSha, 'Make the card right.'],
      ['changes on the admitted card body', { verdict: 'changes', findings: ['src/a.ts:1 drops a row'] }, textSha, 'Make the card right.'],
      ['a card body whose text is not the admitted one', { verdict: 'pass', findings: [] }, () => BODY, null],
    ])('the review worker leases, reviews and records as the real one does: %s', async (_name, review, admittedSha, card) => {
      const real = await reviewedBy(parts => new ReviewWorker(parts), review, admittedSha)
      expect(await reviewedBy(parts => new fakeModule.ReviewWorkerOnFakeStore(REVIEW_WIRING, parts), review, admittedSha)).toEqual(real)
      const recorded = expect.objectContaining({ kind: 'recorded', verdict: review.verdict })
      expect(real.steps).toEqual([{ kind: 'idle' }, recorded, { kind: 'idle' }, recorded, { kind: 'idle' }])
      expect(real.cards).toEqual([card, card])
    })

    const REVIEWED_PR = 40
    const REVIEW_RUN_WIRING: fakeModule.FakeReviewRunWiring = {
      node: { rejection: Rejection, supply: { ...fakeModule.nodeSupplyOnFakeStore(cardTransitionsOnTheFake(), pullRequests), timers: globalThis }, declared: REVIEW_NODE, scopeOf: reviewWorkerModule.reviewScopeOf, candidates: () => [], review: REVIEW_WIRING, lineOf: reviewWorkerModule.stepLine, recordLeftovers },
      open: fakeModule.busOnFakeStore(DatabaseSync, Rejection).openBus,
      stamp: fakeModule.eventsStampOnFakeStore(Rejection, { read: () => null, write: () => {} }),
      silentMs: SILENT_MS,
      portAt,
      failed: ReviewFailed,
      worker: reviewWorkerModule,
      shapes: { cardIdOfDescription, prBodySha },
    }

    function reviewRunIn(root: string, over: Partial<ReviewRun> = {}): ReviewRun {
      const gitHub = new FakeGitHub()
      gitHub.open({ number: REVIEWED_PR, head: HEAD, body: `#${CARD} a-card [implement/construct/S/cheap/auto] · depends — · blocks —` })
      return {
        busPath: path.join(root, 'bus.db'),
        gitHub: gitHub.client,
        publish: () => {},
        reviewer: async () => ({ verdict: 'pass', findings: [], session: 'reviewer-1' }),
        plan: () => fullReview('a fixed plan'),
        session: 'w1',
        slots: 1,
        pause: async () => Promise.reject(new Error('stopped')),
        clearLeftovers: () => [],
        isolation: () => ({ level: 'full', mechanism: 'claude-code-sandbox', gaps: [] }),
        ...over,
      }
    }

    async function saidBy(work: () => Promise<unknown>): Promise<{ answered: unknown, said: string[] }> {
      const said: string[] = []
      const log = vi.spyOn(console, 'log').mockImplementation(line => void said.push(`log ${String(line)}`))
      const error = vi.spyOn(console, 'error').mockImplementation(line => void said.push(`error ${String(line)}`))
      const answered = await work().catch((thrown: Error) => thrown.message)
      log.mockRestore()
      error.mockRestore()
      return { answered, said }
    }

    it('a dry run reads the admitted body, keeps its record, frees the tree of a failed review and refuses no isolation, as the real one does', async () => {
      const clean: TreeState = { head: HEAD, status: [] }
      const held: ReviewedTree = { path: '/reviews/held', release: () => 'Resource busy', origin: 'cut', before: clean, after: clean, mutated: [] }
      const ran = async (run: typeof runReview): Promise<unknown> => {
        const [absent, admitted] = [scratch(), scratch()]
        const db = openBus(path.join(admitted, 'bus.db'))
        appendEvent(db, event({ type: CARD_ADMITTED, actor: 'policy', dedupeKey: `${CARD_ADMITTED}:${CARD}`, cardId: CARD, payload: { text: 'a body', textSha: textSha('a body'), bodySha: BODY } }))
        const before = storedEvents(db).length
        const leases: unknown[] = []
        const kept: unknown[] = []
        const reviewer: ReviewRun['reviewer'] = async (lease) => {
          leases.push(lease)
          return { verdict: 'pass', findings: [], session: 'reviewer-1', tree: held }
        }
        const dry = async (root: string, over: Partial<ReviewRun> = {}): ReturnType<typeof saidBy> => saidBy(async () => run(['--dry-run', String(REVIEWED_PR)], reviewRunIn(root, { reviewer, keepDryRun: (session, record) => kept.push([session, record]), ...over })))
        const answers = [
          await dry(absent),
          await dry(admitted),
          await dry(admitted, { isolation: () => ({ level: 'none', why: 'no sandbox' }) }),
          await dry(admitted, { reviewer: async () => Promise.reject(new ReviewFailed('no verdict', held)) }),
          await dry(admitted, { reviewer: async () => Promise.reject(new Error('no session')) }),
        ]
        const written = storedEvents(db).length - before
        db.close()
        return { answers, leases, kept, written, created: existsSync(path.join(absent, 'bus.db')) }
      }
      const real = await ran(runReview)
      expect(await ran(async (argv, run) => fakeModule.runReviewOnFakeStore(REVIEW_RUN_WIRING, argv, run))).toEqual(real)
      expect(real).toMatchObject({
        answers: [{ answered: 0 }, { answered: 0 }, { answered: 1, said: [expect.stringContaining('no runtime isolation: no sandbox; nothing reviewed')] }, { answered: 'no verdict', said: [expect.stringContaining('/reviews/held was not removed: Resource busy')] }, { answered: 'no session', said: [] }],
        leases: [{ taskKey: expect.stringMatching(/:card-body--$/) }, { taskKey: expect.stringMatching(new RegExp(`:card-body-${BODY}$`)) }],
        kept: Array.from({ length: 2 }, () => ['reviewer-1', { pr: REVIEWED_PR, head: HEAD }]),
        written: 0,
        created: false,
      })
    })

    it('a review node switched on records the trees it cleared and says which queue it takes, as the real one does', async () => {
      const clearLeftovers: ReviewRun['clearLeftovers'] = () => [{ path: '/reviews/killed', left: null }, { path: '/reviews/open', left: 'Resource busy' }]
      const ran = async (run: typeof runReview): Promise<unknown> => {
        const over = reviewRunIn(scratch(), { clearLeftovers })
        const outcome = await saidBy(async () => run([SWITCH_FLAG], over))
        const db = openBus(over.busPath)
        const recorded = events(db, { types: [ARTIFACT_REMOVED, BOARD_ALARM] }).map(({ type, actor, data }) => ({ type, actor, data }))
        db.close()
        return { ...outcome, recorded }
      }
      const real = await ran(runReview)
      expect(await ran(async (argv, run) => fakeModule.runReviewOnFakeStore(REVIEW_RUN_WIRING, argv, run))).toEqual(real)
      expect(real).toMatchObject({ answered: 'stopped', said: [expect.stringContaining('the review node worker:review:w1 takes the review queue')], recorded: [{ type: ARTIFACT_REMOVED, actor: 'worker:review:w1' }, { type: BOARD_ALARM }] })
    })

    it('the tree tools spare the sessions under live review leases, and the review workers are numbered by slot behind a clean report, as the real ones do', () => {
      const file = path.join(scratch(), 'bus.db')
      const db = openBus(file)
      const held = onPr('review', CARD, REVIEWED_PR)
      queueModule.queueTask(db, NOW, held)
      const lease = leaseModule.leaseQueued(db, NOW, keyOf(held), 'worker:review:w1')!
      appendEvent(db, event({ type: SESSION_HEARTBEAT, dedupeKey: `${SESSION_HEARTBEAT}:${CARD}:live`, cardId: CARD, payload: { session: 'live', task_key: lease.taskKey, lease_gen: lease.leaseGen } }))
      const tools: TreeTools = { git: () => {}, prepare: () => {}, state: () => ({ head: HEAD, status: [] }), worktrees: () => ['/reviews/live', '/reviews/left'] }
      const trees = (spared: typeof sparingLiveLeases): string[][] => [file, path.join(scratch(), 'absent.db')].map(busPath => spared(busPath, tools).worktrees('/repo'))
      const real = trees(sparingLiveLeases)
      expect(trees((busPath, given = tools) => fakeModule.sparingLiveLeasesOnFakeStore(Rejection, portAt, busPath, given))).toEqual(real)
      expect(real).toEqual([['/reviews/left'], ['/reviews/live', '/reviews/left']])

      const run = reviewRunIn(scratch())
      const parts: WorkerParts = { silentMs: SILENT_MS, db, clock: () => new Date(NOW), session: 'w1', gitHub: run.gitHub, publish: run.publish, isolation: run.isolation, plan: run.plan, reviewer: run.reviewer }
      const started = (start: typeof startReviewWorkers): unknown => [3, 0].map(slots => start(parts, slots).map(worker => worker.actor))
      const gate = (bus: DatabaseSync): void => {
        const { problems } = shadowReading(bus, busProjections())
        if (problems.length > 0)
          throw new reviewWorkerModule.ShadowNotClean(problems)
      }
      const fakeStart = (given: WorkerParts, slots: number): fakeModule.ReviewWorkerOnFakeStore[] => fakeModule.startReviewWorkersOnFakeStore(REVIEW_WIRING, gate, given, slots)
      expect([3, 0].map(slots => fakeStart(parts, slots).map(worker => worker.actor))).toEqual(started(startReviewWorkers))
      expect(fakeStart(parts, 2).map(worker => worker.actor)).toEqual(['worker:review:w1-1', 'worker:review:w1-2'])
      db.prepare(`UPDATE tasks SET state = 'stopped'`).run()
      const refusals = [startReviewWorkers, fakeStart].map(start => answerOf(() => start(parts, 1)))
      expect(refusals[1]).toEqual(refusals[0])
      expect(refusals[0]).toMatchObject({ message: expect.stringContaining('replay byte-diff') })
      db.close()
    })
  })

  describe('the wiring the tests of root names group 11 build on the fake answers as the roots do', () => {
    onTheFixedTime()
    const scratch = scratchHome('bus-fake-roots-')

    it('the heartbeat bus records, renews and reads the beats, and the review says them, as the real one does', () => {
      const review = onPr('review', CARD, 40)
      const beaten = (bus: SessionBeatBus, reviewPulse: typeof busReviewPulse): unknown => {
        const file = path.join(scratch(), 'bus.db')
        const db = bus.openBus(file)
        queueModule.queueTask(db, NOW, review)
        const lease = leaseModule.leaseQueued(db, at(1), keyOf(review), 'worker:review:w1')!
        const beat = { card: CARD, pr: 40, head: HEAD, step: 'review', session: 's1', lease: { taskKey: lease.taskKey, leaseGen: lease.leaseGen } }
        recordHeartbeatOn(bus, db, at(2), { ...beat, lease: null }, () => ({}))
        recordHeartbeatOn(bus, db, at(3), beat, () => ({}))
        recordProcessHeartbeatOn(bus, db, at(3), 'bus:run')
        appendEvent(db, event({ ts: at(4), type: PROCESS_JUDGED, actor: 'policy', dedupeKey: 'judged', payload: { process: 'bus:run', last_beat: at(3) } }))
        const said: string[] = []
        reviewPulse(file, () => new Date(at(6)), line => said.push(line), () => ({}))(lease, 's1', roleStampOf('review', factoryText))
        const answer = {
          said,
          last: [CARD, 404].map(card => lastHeartbeatOn(bus, db, card)),
          beats: lastProcessBeatsOn(bus, db),
          silent: stillSilent(bus, db),
          tasks: db.prepare('SELECT task_key, lease_gen, lease_until FROM tasks').all(),
          events: storedEvents(db),
        }
        db.close()
        return answer
      }
      const fakeBus = fakeModule.heartbeatBusOnFakeStore(DatabaseSync, Rejection)
      const real = beaten(SESSION_BUS, busReviewPulse)
      expect(beaten(fakeBus, fakeModule.reviewPulseOnFakeStore(fakeBus, { pulseOn: busSessionPulseOn, lineOf: reviewWorkerModule.reviewBeatLine }) as typeof busReviewPulse)).toEqual(real)
      expect(real).toMatchObject({ said: [expect.any(String)], last: [expect.objectContaining({ session: 's1' }), null], silent: [{ process: 'bus:run', lastBeat: at(3) }] })
    })

    it('the review worker is refused over a running one and over a shadow with problems as the real start refuses it', () => {
      const holders = fakeModule.leaseHoldersOnFakeStore(DatabaseSync, Rejection)
      const supervisor = fakeModule.supervisorDbOnFakeStore(DatabaseSync, Rejection, fakeModule.eventsStampOnFakeStore(Rejection, { read: () => null, write: () => {} }))
      const projections = projectionsOnTheFake()
      const reported = { ...projections, report: fakeModule.reportBusOnFakeStore(DatabaseSync, Rejection, { pullRequests, projections }) }
      const launch = reviewLaunch(() => [])
      const fakeBus = reviewBgBusOf(supervisor, holders, fakeModule.REVIEW_INSTANCE_FILE, launch.markers, db => shadowReading(db, reported, reviewWorkerModule.REVIEW_READS).problems)
      const refusedBy = (start: typeof startReviewWorker, problemsOf: typeof busShadowProblems): unknown => {
        const root = scratch()
        const [file, absent] = [path.join(root, 'bus.db'), path.join(root, 'absent.db')]
        const db = openComposedBus(file)
        ADMISSION_AND_TASK.forEach(each => appendEvent(db, each))
        reduce(db, 'pending', busProjections())
        db.prepare('UPDATE prs SET head = ?').run(OTHER_HEAD)
        db.close()
        const problems = [absent, file].map(problemsOf)
        const env = { [BUS_DB_VARIABLE]: file }
        const running = [{ pid: 4401, args: `node ${launch.markers[0]}`, bus: file }]
        const starts = [
          start(launch, busDirOf(file), env, () => running, NO_PROCESSES, Date.now),
          start({ ...launch, preflight: () => problemsOf(absent) }, busDirOf(file), env, () => [], NO_PROCESSES, Date.now),
        ]
        return JSON.parse(JSON.stringify({ problems, starts }).replaceAll(root, 'ROOT')) as unknown
      }
      const real = refusedBy(startReviewWorker, busShadowProblems)
      expect(refusedBy((asked, busDir, env, processes, table, now) => startReviewWorkerOn(fakeBus, asked, busDir, env, processes, { table, now }), file => busShadowProblemsOn(fakeBus.openSupervisor, file))).toEqual(real)
      expect(real).toMatchObject({ problems: [[expect.stringContaining('there is no bus.db')], [expect.any(String)]], starts: [{ exitCode: 1 }, { exitCode: 1 }] })
    })
  })
}
