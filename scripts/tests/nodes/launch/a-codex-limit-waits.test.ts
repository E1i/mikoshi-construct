import type { AnswererTools } from '../../../nodes/answer/answerer-contract.js'
import type { MergeBench } from '../../bus/merge-bench.js'
import { execFileSync } from 'node:child_process'
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import process from 'node:process'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { textSha } from '../../../../src/card/text-sha.js'
import { readAttachRecord } from '../../../../src/commands/attach/record.js'
import { BOARD_ALARM, CARD_ADMITTED, CARD_CONTINUED, CARD_STARTED, CARD_STOPPED, CARD_WAITING, POLICY_DENIED, QUESTION_AGENT } from '../../../core/events/events.js'
import { Rejection } from '../../../core/events/stored-event.js'
import { all as pullRequests } from '../../../core/pr/pr-readings.js'
import { MachineSessions } from '../../../core/quality/machine-sessions.js'
import { claudeAnswerer } from '../../../nodes/answer/answerer.js'
import { spawnDetached } from '../../../nodes/launch/launch-starter.js'
import { LaunchDuty } from '../../../nodes/launch/launch-worker.js'
import { launchLogPath, REPORT_MISSING, usageLimitAtTheEnd } from '../../../nodes/launch/report-collect.js'
import { fullReview } from '../../../nodes/review/review-depth.js'
import { ReviewExecutor } from '../../../nodes/review/review-executor.js'
import { ReviewTrees } from '../../../nodes/review/review-trees.js'
import { decisionsOnTheCard } from '../../../nodes/review/review-worker.js'
import { claudeReviewer } from '../../../nodes/review/reviewer.js'
import { codexAdapter } from '../../../ports/client/codex/adapter.js'
import { UNDATED_LIMIT_RECHECK_MS } from '../../../ports/client/contract.js'
import { isVariableOfAnyClient } from '../../../ports/client/index.js'
import { DISK_FLOOR_BYTES } from '../../../ports/disk.js'
import { MACHINE_DIR_NAME_VARIABLE } from '../../../ports/machine-limit-file.js'
import { requiredCheckOf } from '../../../ports/snapshot.js'
import { SILENT_MS } from '../../../supervisor/liveness-sites.js'
import { AnswerExecutorOnTheFake as AnswerExecutor } from '../../bus/answer-detection.js'
import { busOnFakeStore, LaunchNodeOnFakeStore, reviewExecutorBusOnFakeStore, ReviewWorkerOnFakeStore } from '../../bus/bus-fake.js'
import { sha } from '../../bus/github-fake.js'
import { BUS_CONTRACT, cardTransitionsOnTheFake, eventsOf, LAUNCH_BUS, mergeBench, projectionsOnTheFake, taskState } from '../../bus/merge-bench.js'
import { detectReview, reviewStartOnTheFake } from '../../bus/review-detection.js'

const { appendEvent, leaseNext, queueTask, reduce } = busOnFakeStore(DatabaseSync, Rejection)
const REVIEW = { rejection: Rejection, bus: reviewExecutorBusOnFakeStore(Rejection, BUS_CONTRACT), executor: ReviewExecutor, cards: cardTransitionsOnTheFake(), pullRequests, requiredCheck: () => requiredCheckOf(readAttachRecord), decisionsOnTheCard, textSha }

const CARD = 3547
const SESSION = 's-3547'
const RESET_SAID = 'Jan 9th, 2027 1:49 AM'
const RESET = '2027-01-09T01:49:00.000Z'
const LIMIT = readFileSync(path.join(import.meta.dirname, '..', '..', 'client', 'fixtures', 'codex-usage-limit.jsonl'), 'utf8')
const MISSING = 'report-missing: no report was written'

let root = ''
let tree = ''
const benches: MergeBench[] = []

beforeEach(() => {
  vi.spyOn(console, 'log').mockImplementation(() => {})
  vi.spyOn(console, 'error').mockImplementation(() => {})
  root = realpathSync(mkdtempSync(path.join(tmpdir(), 'codex-limit-')))
  tree = path.join(root, `mc-${CARD}`)
  execFileSync('git', ['init', '-q', tree])
  execFileSync('git', ['-C', tree, 'config', 'user.name', 'Codex'])
  execFileSync('git', ['-C', tree, 'config', 'user.email', 'codex@example.invalid'])
  const bin = path.join(root, 'bin')
  mkdirSync(bin)
  writeFileSync(path.join(bin, codexAdapter.id), '#!/bin/sh\n')
  chmodSync(path.join(bin, codexAdapter.id), 0o755)
  for (const variable of Object.keys(process.env).filter(isVariableOfAnyClient))
    vi.stubEnv(variable, undefined)
  vi.stubEnv(MACHINE_DIR_NAME_VARIABLE, path.join(root, 'machine'))
  vi.stubEnv('HOME', path.join(root, 'home'))
  vi.stubEnv('PATH', `${bin}${path.delimiter}${process.env.PATH}`)
  vi.stubEnv('TZ', 'UTC')
})

afterEach(() => {
  vi.unstubAllEnvs()
  vi.restoreAllMocks()
  for (const bench of benches.splice(0))
    bench.close()
  rmSync(root, { recursive: true, force: true })
})

function benchOf(detect?: Parameters<typeof mergeBench>[1]): MergeBench {
  const made = mergeBench(undefined, detect)
  benches.push(made)
  return made
}

function recordedOn(made: MergeBench, type: string, payload: Record<string, unknown>): number {
  appendEvent(made.db, { ts: made.clock.now().toISOString(), type, actor: 'worker:launch:node-1', cardId: CARD, pr: null, head: null, dedupeKey: `${type}:${CARD}`, payload, legacy: false })
  reduce(made.db, 'pending', projectionsOnTheFake())
  return Number((made.db.prepare('SELECT max(id) AS id FROM events WHERE type = ?').get(type) as { id: number }).id)
}

interface Launched {
  made: MergeBench
  pass: () => number[]
  continued: string[]
}

function launchedWith(log: string, { missing = MISSING, handedOff = false }: { missing?: string | null, handedOff?: boolean } = {}): Launched {
  const made = benchOf()
  const text = `card: #${CARD} a-card [implement/construct/S/cheap/auto] · depends — · blocks —\nbranch: feat/a-card\ntouches: src/shared.ts\ncontinue: auto\nwho: shift\n\nDo the thing.\n`
  recordedOn(made, CARD_ADMITTED, { card: `#${CARD}`, lane: 'lane-1', decision: 'auto', contour: 'cheap', depends: [], admission: 'admission-1', text, textSha: textSha(text) })
  recordedOn(made, CARD_STARTED, { session: SESSION, worktree: tree, branch: 'feat/a-card', base: sha('f'), pid: 4242, pgid: 4242, contour: 'cheap' })
  writeFileSync(launchLogPath(root, CARD), log)
  const continued: string[] = []
  const node = new LaunchNodeOnFakeStore({ rejection: Rejection, bus: LAUNCH_BUS, duty: LaunchDuty }, {
    silentMs: SILENT_MS,
    db: made.db,
    starter: { start: () => {
      throw new Error('no new card starts here')
    }, stop: () => {} },
    continuer: { continueFrom: (_card, from) => {
      continued.push(from.session)
      return { kind: 'started', card: { ...from, session: `${SESSION}-next` } }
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
    usageLimitedUntil: usageLimitAtTheEnd(root, codexAdapter, process.env),
    machine: new MachineSessions(path.join(root, 'machine'), () => false, 4, made.clock.now, { read: () => ({ busy: 0, cores: 4 }) }),
    thermal: { level: () => 'nominal' },
    disk: () => ({ bavail: 1, bsize: DISK_FLOOR_BYTES }),
    isolation: () => ({ level: 'full', mechanism: 'claude-code-sandbox', gaps: [] }),
  })
  const pass = (): number[] => {
    const stopped = node.stopOverdue()
    reduce(made.db, 'pending', projectionsOnTheFake())
    return stopped
  }
  return { made, pass, continued }
}

function expectNoFailure({ made }: Pick<Launched, 'made'>): void {
  expect(eventsOf(made.db, CARD_STOPPED)).toEqual([])
  expect(eventsOf(made.db, BOARD_ALARM)).toEqual([])
}

describe('a launched session that ended on the limit', () => {
  it('waits until the reset and is continued after it, with no failure', () => {
    const launched = launchedWith(LIMIT)
    expect(launched.pass()).toEqual([])
    expect(eventsOf(launched.made.db, CARD_WAITING)).toEqual([expect.objectContaining({ code: 'usage-limit', detail: expect.stringContaining(`resets at ${RESET}`) as string })])
    launched.made.clock.advance(Date.parse(RESET) - launched.made.clock.now().getTime() - 1000)
    launched.pass()
    expect(launched.continued).toEqual([])
    launched.made.clock.advance(2000)
    launched.pass()
    expect(launched.continued).toEqual([SESSION])
    expect(eventsOf(launched.made.db, CARD_CONTINUED)).toHaveLength(1)
    expectNoFailure(launched)
  })

  it('waits with no date when it cannot read one, shows the message and is looked at again', () => {
    const launched = launchedWith(LIMIT.replaceAll(RESET_SAID, 'some time soon'))
    expect(launched.pass()).toEqual([])
    const [wait] = eventsOf(launched.made.db, CARD_WAITING)
    expect(wait?.detail).toContain('try again at some time soon')
    expect(wait?.detail).not.toContain('resets at')
    launched.pass()
    expect(launched.continued).toEqual([])
    launched.made.clock.advance(UNDATED_LIMIT_RECHECK_MS + 1000)
    launched.pass()
    expect(launched.continued).toEqual([SESSION])
    expectNoFailure(launched)
  })

  it('with a handoff written it waits too, and spends no continuation on the limit', () => {
    const launched = launchedWith(LIMIT, { missing: null, handedOff: true })
    launched.pass()
    expect(launched.continued).toEqual([])
    expect(eventsOf(launched.made.db, CARD_WAITING)).toHaveLength(1)
    expectNoFailure(launched)
  })

  it('a limit an earlier session of the log hit, whose reset has passed, holds nothing', () => {
    const launched = launchedWith(LIMIT.replaceAll(RESET_SAID, 'Jan 9th, 2020 1:49 AM'))
    expect(launched.pass()).toEqual([CARD])
    expect(eventsOf(launched.made.db, CARD_STOPPED)).toMatchObject([{ code: REPORT_MISSING }])
  })

  it.each([RESET_SAID, 'some time soon'])('a session that never started after one the limit (%s) ended is a fault, and waits for nothing', async (said) => {
    const log = launchLogPath(root, CARD)
    const session = async (id: string, prints: string): Promise<void> => new Promise((resolve) => {
      spawnDetached({ command: 'sh', args: ['-c', 'cat'], cwd: root, env: { PATH: process.env.PATH }, input: prints, log, session: id, ended: () => resolve() })
    })
    await session('s-earlier', LIMIT.replaceAll(RESET_SAID, said))
    const limitOf = usageLimitAtTheEnd(root, codexAdapter, process.env)
    expect(limitOf({ session: 's-earlier', worktree: tree }, { cardId: CARD })).toEqual(said === RESET_SAID ? RESET : { undated: expect.stringContaining(said) as string })
    await session(SESSION, 'error: not logged in\n')
    const launched = launchedWith(readFileSync(log, 'utf8'))
    expect(launched.pass()).toEqual([CARD])
    expect(eventsOf(launched.made.db, CARD_WAITING)).toEqual([])
    expect(eventsOf(launched.made.db, CARD_STOPPED)).toMatchObject([{ code: REPORT_MISSING }])
  })

  it('another failed turn is a fault as before', () => {
    const launched = launchedWith('{"type":"thread.started","thread_id":"t"}\n{"type":"turn.failed","error":{"message":"The model is not supported."}}\n')
    expect(launched.pass()).toEqual([CARD])
    expect(eventsOf(launched.made.db, CARD_WAITING)).toEqual([])
  })
})

async function answeredWith(stream: string): Promise<{ made: MergeBench, step: unknown, taskKey: string }> {
  const made = benchOf()
  recordedOn(made, CARD_STARTED, { session: SESSION, worktree: tree, branch: 'feat/a-card', base: sha('1') })
  const stop = recordedOn(made, CARD_STOPPED, { reason: QUESTION_AGENT, detail: 'which name to keep' })
  queueTask(made.db, made.clock.now().toISOString(), { queue: 'answer', cardId: CARD, stop })
  const lease = leaseNext(made.db, pullRequests(made.db), made.clock.now().toISOString(), 'answer', 'worker:answer:1')!
  const tools: AnswererTools = { client: codexAdapter, cardText: () => null, available: () => false, remoteHead: () => null, newSession: () => SESSION, now: Date.now, publish: () => {}, spawn: async (run) => {
    writeFileSync(run.stdoutPath, stream)
    return 1
  } }
  const trees = { home: root, exists: existsSync, branchOf: () => 'feat/a-card', recreate: () => {}, bringTo: () => {} }
  const executor = new AnswerExecutor({ silentMs: SILENT_MS, db: made.db, cards: cardTransitionsOnTheFake(), answerer: claudeAnswerer(path.join(root, 'answers'), tools), ownerMerges: () => '', clock: made.clock.now, trees, dirty: () => false, liveSession: () => null, ready: () => ({ said: null, broken: null }) })
  return { made, step: await executor.answer(lease), taskKey: lease.taskKey }
}

async function reviewedWith(stream: string): Promise<{ made: MergeBench, step: unknown, taskKey: string }> {
  const made = benchOf(detectReview)
  made.gitHub.open({ number: 1 })
  made.tick()
  const taskKey = (made.db.prepare(`SELECT task_key FROM tasks WHERE queue = 'review'`).get() as { task_key: string }).task_key
  const reviews = path.join(root, 'reviews')
  const held = new Set<string>()
  const trees = new ReviewTrees('/repo', reviews, { git: (_cwd, args) => {
    const added = args.includes('add') ? args.find(word => word.startsWith(reviews)) : undefined
    if (added !== undefined) {
      mkdirSync(added, { recursive: true })
      held.add(added)
    }
  }, worktrees: () => [...held], prepare: () => {}, state: () => ({ head: sha('a'), status: [] }) })
  const reviewer = claudeReviewer(codexAdapter, trees, { ...reviewStartOnTheFake(), env: { PATH: process.env.PATH }, gate: { start: async () => true, release: () => {} }, keep: () => true, joinWorkers: () => 1, leaveWorkers: () => {} }, async (params) => {
    writeFileSync(params.stdoutPath, stream)
    return 1
  })
  const worker = new ReviewWorkerOnFakeStore(REVIEW, { silentMs: SILENT_MS, isolation: () => ({ level: 'full', mechanism: 'claude-code-sandbox', gaps: [] }), db: made.db, gitHub: made.gitHub.client, publish: () => {}, reviewer, plan: () => fullReview('a fixed plan'), clock: made.clock.now, session: 'worker-1' })
  return { made, step: await worker.step(), taskKey }
}

describe.each([['answer', answeredWith], ['review', reviewedWith]] as const)('a session of %s that ended on the limit', (_node, run) => {
  it('releases its task until the reset and counts no failure', async () => {
    const { made, step, taskKey } = await run(LIMIT)
    expect(step).toMatchObject({ kind: 'waiting', taskKey })
    expect(JSON.stringify(step)).toContain(RESET)
    expect(JSON.stringify(step)).toContain('You’ve hit your usage limit')
    expect(taskState(made.db, taskKey)).toMatchObject({ state: 'queued', failures: 0 })
    expect(eventsOf(made.db, POLICY_DENIED)).toEqual([])
  })

  it('another failed turn counts as a failure as before', async () => {
    const { made, step, taskKey } = await run('{"type":"turn.failed","error":{"message":"The model is not supported."}}\n')
    expect(step).toMatchObject({ kind: 'denied' })
    expect(taskState(made.db, taskKey)).toMatchObject({ failures: 1 })
  })
})
