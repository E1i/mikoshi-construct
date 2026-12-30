import type { AnswererTools } from '../../nodes/answer/answerer-contract.js'
import type { AnswerRun } from '../../nodes/answer/duties/index.js'
import type { DetachedSpawn, StarterPorts } from '../../nodes/launch/launch-starter.js'
import type { ClientAdapter } from '../../ports/client/contract.js'
import type { SpawnSessionParams } from '../../ports/session.js'
import type { MergeBench } from '../bus/merge-bench.js'
import { execFileSync } from 'node:child_process'
import { chmodSync, existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import process from 'node:process'
import { DatabaseSync } from 'node:sqlite'
import { vi } from 'vitest'
import { textSha } from '../../../src/card/text-sha.js'
import { readAttachRecord } from '../../../src/commands/attach/record.js'
import { CARD_ADMITTED, CARD_STARTED, CARD_STOPPED, QUESTION_AGENT } from '../../core/events/events.js'
import { Rejection } from '../../core/events/stored-event.js'
import { all as pullRequests } from '../../core/pr/pr-readings.js'
import { MachineSessions } from '../../core/quality/machine-sessions.js'
import { claudeAnswerer } from '../../nodes/answer/answerer.js'
import { ShiftCardStarter } from '../../nodes/launch/launch-starter.js'
import { LaunchDuty } from '../../nodes/launch/launch-worker.js'
import { launchLogPath, usageLimitAtTheEnd } from '../../nodes/launch/report-collect.js'
import { fullReview } from '../../nodes/review/review-depth.js'
import { ReviewExecutor } from '../../nodes/review/review-executor.js'
import { ReviewTrees } from '../../nodes/review/review-trees.js'
import { decisionsOnTheCard } from '../../nodes/review/review-worker.js'
import { claudeReviewer } from '../../nodes/review/reviewer.js'
import { isVariableOfAnyClient } from '../../ports/client/index.js'
import { DISK_FLOOR_BYTES } from '../../ports/disk.js'
import { MACHINE_DIR_NAME_VARIABLE } from '../../ports/machine-limit-file.js'
import { sessionFence } from '../../ports/shift-settings.js'
import { requiredCheckOf } from '../../ports/snapshot.js'
import { SILENT_MS } from '../../supervisor/liveness-sites.js'
import { AnswerExecutorOnTheFake as AnswerExecutor } from '../bus/answer-detection.js'
import { busOnFakeStore, LaunchNodeOnFakeStore, reviewExecutorBusOnFakeStore, ReviewWorkerOnFakeStore } from '../bus/bus-fake.js'
import { sha } from '../bus/github-fake.js'
import { BUS_CONTRACT, cardTransitionsOnTheFake, LAUNCH_BUS, mergeBench, projectionsOnTheFake } from '../bus/merge-bench.js'
import { detectReview, reviewStartOnTheFake } from '../bus/review-detection.js'

const { appendEvent, leaseNext, queueTask, reduce } = busOnFakeStore(DatabaseSync, Rejection)
const REVIEW = { rejection: Rejection, bus: reviewExecutorBusOnFakeStore(Rejection, BUS_CONTRACT), executor: ReviewExecutor, cards: cardTransitionsOnTheFake(), pullRequests, requiredCheck: () => requiredCheckOf(readAttachRecord), decisionsOnTheCard, textSha }
const MISSING = 'report-missing: no report was written'

export interface Launched {
  made: MergeBench
  pass: () => number[]
  continued: string[]
  spawned: DetachedSpawn[]
}

export interface Stepped {
  made: MergeBench
  step: unknown
  taskKey: string
  runs: AnswerRun[]
  reviews: SpawnSessionParams[]
}

export class NodesOnAStream {
  root = ''
  tree = ''
  private readonly benches: MergeBench[] = []

  constructor(private readonly client: ClientAdapter, readonly card: number, readonly session: string) {}

  open(): void {
    vi.spyOn(console, 'log').mockImplementation(() => {})
    vi.spyOn(console, 'error').mockImplementation(() => {})
    this.root = realpathSync(mkdtempSync(path.join(tmpdir(), 'nodes-on-a-stream-')))
    this.tree = path.join(this.root, `mc-${this.card}`)
    execFileSync('git', ['init', '-q', this.tree])
    execFileSync('git', ['-C', this.tree, 'config', 'user.name', 'Client'])
    execFileSync('git', ['-C', this.tree, 'config', 'user.email', 'client@example.invalid'])
    const bin = path.join(this.root, 'bin')
    mkdirSync(bin)
    for (const program of this.client.processes.processNames) {
      writeFileSync(path.join(bin, program), '#!/bin/sh\n')
      chmodSync(path.join(bin, program), 0o755)
    }
    for (const variable of Object.keys(process.env).filter(isVariableOfAnyClient))
      vi.stubEnv(variable, undefined)
    vi.stubEnv(MACHINE_DIR_NAME_VARIABLE, path.join(this.root, 'machine'))
    vi.stubEnv('HOME', path.join(this.root, 'home'))
    vi.stubEnv('PATH', `${bin}${path.delimiter}${process.env.PATH}`)
    vi.stubEnv('TZ', 'UTC')
  }

  close(): void {
    vi.unstubAllEnvs()
    vi.restoreAllMocks()
    for (const bench of this.benches.splice(0))
      bench.close()
    rmSync(this.root, { recursive: true, force: true })
  }

  private bench(detect?: Parameters<typeof mergeBench>[1]): MergeBench {
    const made = mergeBench(undefined, detect)
    this.benches.push(made)
    return made
  }

  private recorded(made: MergeBench, type: string, payload: Record<string, unknown>): number {
    appendEvent(made.db, { ts: made.clock.now().toISOString(), type, actor: 'worker:launch:node-1', cardId: this.card, pr: null, head: null, dedupeKey: `${type}:${this.card}`, payload, legacy: false })
    reduce(made.db, 'pending', projectionsOnTheFake())
    return Number((made.db.prepare('SELECT max(id) AS id FROM events WHERE type = ?').get(type) as { id: number }).id)
  }

  private starter(text: string, changed: string[], spawned: DetachedSpawn[]): ShiftCardStarter {
    const ports: Partial<StarterPorts> = { client: this.client, fence: sessionFence(), read: () => text, base: () => sha('f'), spawnDetached: (run) => {
      spawned.push(run)
      return 4343
    }, pgidOf: pid => pid, kill: () => {}, uuid: () => `${this.session}-next`, envOf: () => ({}), prompt: () => 'go on', cardSessions: () => [this.session], changedPaths: () => changed, readReport: () => null, readTranscript: () => null, treeFile: () => null, unfinishedMerge: () => null }
    return new ShiftCardStarter({ launchDir: this.root, treePr: 'true' }, ports as StarterPorts, {})
  }

  launched(log: string, { missing = MISSING, handedOff = false, changed = [] }: { missing?: string | null, handedOff?: boolean, changed?: string[] } = {}): Launched {
    const made = this.bench()
    const text = `card: #${this.card} a-card [implement/construct/S/cheap/auto] · depends — · blocks —\nbranch: feat/a-card\ntouches: src/shared.ts\ncontinue: auto\nwho: shift\n\nDo the thing.\n`
    this.recorded(made, CARD_ADMITTED, { card: `#${this.card}`, lane: 'lane-1', decision: 'auto', contour: 'cheap', depends: [], admission: 'admission-1', text, textSha: textSha(text) })
    this.recorded(made, CARD_STARTED, { session: this.session, worktree: this.tree, branch: 'feat/a-card', base: sha('f'), pid: 4242, pgid: 4242, contour: 'cheap' })
    writeFileSync(launchLogPath(this.root, this.card), log)
    const continued: string[] = []
    const spawned: DetachedSpawn[] = []
    const starter = this.starter(text, changed, spawned)
    const node = new LaunchNodeOnFakeStore({ rejection: Rejection, bus: LAUNCH_BUS, duty: LaunchDuty }, {
      silentMs: SILENT_MS,
      db: made.db,
      starter: { start: () => {
        throw new Error('no new card starts here')
      }, stop: () => {} },
      continuer: { continueFrom: (card, from, ended) => {
        continued.push(from.session)
        return starter.continueFrom(card, from, ended)
      } },
      clock: made.clock.now,
      session: 'node-1',
      mode: 'live',
      env: {},
      processes: { commandLine: () => null, signalGroup: () => {} },
      pidAlive: () => false,
      collected: () => missing,
      handedOff: () => handedOff,
      resulted: () => handedOff,
      usageLimitedUntil: usageLimitAtTheEnd(this.root, this.client, process.env),
      machine: new MachineSessions(path.join(this.root, 'machine'), () => false, 4, made.clock.now, { read: () => ({ busy: 0, cores: 4 }) }),
      thermal: { level: () => 'nominal' },
      disk: () => ({ bavail: 1, bsize: DISK_FLOOR_BYTES }),
      isolation: () => ({ level: 'full', mechanism: 'claude-code-sandbox', gaps: [] }),
    })
    const pass = (): number[] => {
      const stopped = node.stopOverdue()
      reduce(made.db, 'pending', projectionsOnTheFake())
      return stopped
    }
    return { made, pass, continued, spawned }
  }

  async answered(stream: string): Promise<Stepped> {
    const made = this.bench()
    this.recorded(made, CARD_STARTED, { session: this.session, worktree: this.tree, branch: 'feat/a-card', base: sha('1') })
    const stop = this.recorded(made, CARD_STOPPED, { reason: QUESTION_AGENT, detail: 'which name to keep' })
    queueTask(made.db, made.clock.now().toISOString(), { queue: 'answer', cardId: this.card, stop })
    const lease = leaseNext(made.db, pullRequests(made.db), made.clock.now().toISOString(), 'answer', 'worker:answer:1')!
    const runs: AnswerRun[] = []
    const tools: AnswererTools = { client: this.client, cardText: () => null, available: () => false, remoteHead: () => null, newSession: () => this.session, now: Date.now, publish: () => {}, spawn: async (run) => {
      runs.push(run)
      writeFileSync(run.stdoutPath, stream)
      return 1
    } }
    const trees = { home: this.root, exists: existsSync, branchOf: () => 'feat/a-card', recreate: () => {}, bringTo: () => {} }
    const executor = new AnswerExecutor({ silentMs: SILENT_MS, db: made.db, cards: cardTransitionsOnTheFake(), answerer: claudeAnswerer(path.join(this.root, 'answers'), tools), ownerMerges: () => '', clock: made.clock.now, trees, dirty: () => false, liveSession: () => null, ready: () => ({ said: null, broken: null }) })
    return { made, step: await executor.answer(lease), taskKey: lease.taskKey, runs, reviews: [] }
  }

  async reviewed(stream: string): Promise<Stepped> {
    const made = this.bench(detectReview)
    made.gitHub.open({ number: 1 })
    made.tick()
    const taskKey = (made.db.prepare(`SELECT task_key FROM tasks WHERE queue = 'review'`).get() as { task_key: string }).task_key
    const dir = path.join(this.root, 'reviews')
    const held = new Set<string>()
    const trees = new ReviewTrees('/repo', dir, { git: (_cwd, args) => {
      const added = args.includes('add') ? args.find(word => word.startsWith(dir)) : undefined
      if (added !== undefined) {
        mkdirSync(added, { recursive: true })
        held.add(added)
      }
    }, worktrees: () => [...held], prepare: () => {}, state: () => ({ head: sha('a'), status: [] }) })
    const reviews: SpawnSessionParams[] = []
    const reviewer = claudeReviewer(this.client, trees, { ...reviewStartOnTheFake(), env: { PATH: process.env.PATH }, gate: { start: async () => true, release: () => {} }, keep: () => true, joinWorkers: () => 1, leaveWorkers: () => {} }, async (params) => {
      reviews.push(params)
      writeFileSync(params.stdoutPath, stream)
      return 1
    })
    const worker = new ReviewWorkerOnFakeStore(REVIEW, { silentMs: SILENT_MS, isolation: () => ({ level: 'full', mechanism: 'claude-code-sandbox', gaps: [] }), db: made.db, gitHub: made.gitHub.client, publish: () => {}, reviewer, plan: () => fullReview('a fixed plan'), clock: made.clock.now, session: 'worker-1' })
    return { made, step: await worker.step(), taskKey, runs: [], reviews }
  }
}
