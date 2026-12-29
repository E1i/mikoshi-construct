import type { ReviewPlan } from '../../nodes/review/review-depth.js'
import type { ReviewStart, TreeTools } from '../../nodes/review/reviewer.js'
import type { ClientAdapter, RoleStamp } from '../../ports/client/contract.js'
import type { SpawnSessionParams } from '../../ports/session.js'
import type { Heartbeat, HeldLease, LastHeartbeat, SessionMeasure } from '../../supervisor/heartbeat.js'
import type { SessionGauges } from '../../window/eddies-measure.js'
import type { Lease } from './bus-fake.js'
import { spawnSync } from 'node:child_process'
import { appendFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import process from 'node:process'
import { DatabaseSync } from 'node:sqlite'
import { pathToFileURL } from 'node:url'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { PROCESS_HEARTBEAT, SESSION_HEARTBEAT, TASK_EXPIRED } from '../../core/events/events.js'
import { Rejection } from '../../core/events/stored-event.js'
import { BUS_DB_VARIABLE } from '../../core/layout/bus-path.js'
import { cardFields } from '../../intake/card-contract.js'
import { claudeAnswerer } from '../../nodes/answer/answerer.js'
import { fullReview } from '../../nodes/review/review-depth.js'
import { osDescendants, reviewSession } from '../../nodes/review/review-session.js'
import { ReviewTrees } from '../../nodes/review/review-trees.js'
import { reviewBeatLine } from '../../nodes/review/review-worker.js'
import { claudeReviewer, recordReviewSessionBegan, reviewSessionGauges } from '../../nodes/review/reviewer.js'
import { PROJECT_VARIABLE } from '../../ports/client/claude/adapter.js'
import { measuredSpent } from '../../ports/client/claude/transcript.js'
import { codexAdapter } from '../../ports/client/codex/adapter.js'
import { InMemoryProcessTable } from '../../ports/process-table.js'
import { CARD_VARIABLE } from '../../ports/session.js'
import { HEAD_VARIABLE, heartbeatEnv, heartbeatOf, LEASE_GEN_VARIABLE, LEASE_VARIABLE, measureCardSession, measureSession, PR_VARIABLE, ROLE_STAMP_VARIABLE, STEP_VARIABLE } from '../../supervisor/heartbeat.js'
import { SILENT_MS } from '../../supervisor/liveness-sites.js'
import { GAUGES_UNREAD, NO_TRANSCRIPT } from '../../window/eddies-measure.js'
import { cardGauges } from '../../window/window-heartbeat.js'
import { claudeClient } from '../client/claude-client.js'
import { waitFor } from '../wait-for.js'
import { busSessionPulseOn, lastHeartbeatOn, lastProcessBeatsOn, recordHeartbeatOn, recordProcessHeartbeatOn, runHeartbeatOn, stillSilent } from './bound-supervisor.js'
import { AnswerNodeOnFakeStore as AnswerNode, busOnFakeStore, CloseNodeOnFakeStore as CloseNode, heartbeatBusOnFakeStore, LEASE_MS, MergeNodeOnFakeStore as MergeNode, RENEW_MS, ReviewNodeOnFakeStore as ReviewNode, reviewPulseOnFakeStore, UpdateNodeOnFakeStore as UpdateNode, windowBoardReadsOnFakeStore } from './bus-fake.js'
import { cardTransitionsOnTheFake as cardTransitions, WINDOW_BOARD_PARTS } from './merge-bench.js'
import { reviewReadingsOnTheFake, reviewStartOnTheFake } from './review-detection.js'

const changing = vi.hoisted(() => ({ eachRead: false, reads: 0 }))

vi.mock('../../policy/role-contract.js', async (importOriginal) => {
  const real = await importOriginal<typeof import('../../policy/role-contract.js')>()
  const stampOf: typeof real.roleStampOf = (role, read) => changing.eachRead ? { role, role_version: real.ROLE_CONTRACTS[role].version, instruction_sha: `read-${++changing.reads}` } : real.roleStampOf(role, read)
  return { ...real, roleStampOf: stampOf }
})

const { expireLeases, leaseWhileFree, openBus, renewLease } = busOnFakeStore(DatabaseSync, Rejection)
const HEARTBEAT_BUS = heartbeatBusOnFakeStore(DatabaseSync, Rejection)
const REVIEW_STAMP: RoleStamp = { role: 'review', role_version: 3, instruction_sha: 'c'.repeat(64) }
const boardReadsOfTheBus = windowBoardReadsOnFakeStore(Rejection, { ...WINDOW_BOARD_PARTS, stillSilent: db => stillSilent(HEARTBEAT_BUS, db) })
const busReviewPulse = reviewPulseOnFakeStore(HEARTBEAT_BUS, { pulseOn: busSessionPulseOn, lineOf: reviewBeatLine })

function lastHeartbeat(db: DatabaseSync, card: number): LastHeartbeat | null {
  return lastHeartbeatOn(HEARTBEAT_BUS, db, card)
}

function lastProcessBeats(db: DatabaseSync): ReturnType<typeof lastProcessBeatsOn> {
  return lastProcessBeatsOn(HEARTBEAT_BUS, db)
}

function recordHeartbeat(db: DatabaseSync, ts: string, beat: Heartbeat, measure: SessionMeasure): void {
  recordHeartbeatOn(HEARTBEAT_BUS, db, ts, beat, measure)
}

function recordProcessHeartbeat(db: DatabaseSync, ts: string, name: string, capacity?: { queue: string, slots: number }): boolean {
  return recordProcessHeartbeatOn(HEARTBEAT_BUS, db, ts, name, capacity)
}

function busSessionPulse(busPath: string, clock: () => Date, measure: SessionMeasure): ReturnType<typeof busSessionPulseOn> {
  return busSessionPulseOn(HEARTBEAT_BUS, busPath, clock, measure)
}

function runHeartbeat(client: ClientAdapter, env: NodeJS.ProcessEnv, session: string | undefined, busPath: string, now: () => Date, home?: string, root?: string): number {
  return runHeartbeatOn(HEARTBEAT_BUS, client, env, session, busPath, now, home, root)
}

const LOCK_STATEMENT = /^(?:BEGIN|COMMIT|ROLLBACK)(?! TO)/

const HEARTBEATS = 'heartbeats'

const REPO_ROOT = path.resolve(import.meta.dirname, '../../..')
const HOOK = path.join(REPO_ROOT, '.claude', 'hooks', 'heartbeat.mjs')
const HOOK_MEASURE = path.join(REPO_ROOT, '.claude', 'hooks', 'eddies-measure.mjs')
const BEAT_ENV = { [CARD_VARIABLE]: '1110', [STEP_VARIABLE]: 'implement' }
const START = Date.parse('2026-10-20T02:00:00.000Z')
const HEAD = 'a'.repeat(40)
const LONG_TRANSCRIPT_TURNS = 50_000
const roots: string[] = []

afterEach(() => {
  changing.eachRead = false
  vi.unstubAllEnvs()
  for (const root of roots.splice(0))
    rmSync(root, { recursive: true, force: true })
})

function bus(): { db: DatabaseSync, file: string } {
  const root = mkdtempSync(path.join(tmpdir(), 'heartbeat-'))
  roots.push(root)
  const file = path.join(root, 'bus.db')
  return { db: openBus(file), file }
}

function at(ms: number): string {
  return new Date(START + ms).toISOString()
}

function taskState(db: DatabaseSync, lease: Lease): { state: string, lease_until: string | null } {
  return db.prepare('SELECT state, lease_until FROM tasks WHERE task_key = ?').get(lease.taskKey) as { state: string, lease_until: string | null }
}

function reviewLease(db: DatabaseSync, pr = 940, ms = 0): Lease {
  return leaseWhileFree(db, at(ms), { queue: 'review', cardId: 1110, pr, head: HEAD }, 'worker:review:node-1', 3)!
}

function heldBy(lease: Lease): HeldLease {
  return { taskKey: lease.taskKey, leaseGen: lease.leaseGen }
}

function beat(db: DatabaseSync, ms: number, lease: Lease | null, session = 'session-1'): void {
  recordHeartbeat(db, at(ms), { card: lease?.cardId ?? 1110, pr: lease?.pr ?? null, head: lease?.head ?? null, step: lease?.queue ?? 'launch', session, lease: lease === null ? null : heldBy(lease) }, measureCardSession(claudeClient, process.env))
}

interface Tokens {
  input: number
  cacheWrite: number
  cacheRead: number
}

interface HookMeasure {
  readTranscript: (root: string, transcript: string) => { tokens: Tokens, last: Tokens }
  sumTranscripts: (root: string, files: string[]) => Tokens
  agentTranscriptsUnder: (dir: string) => string[]
  addTokens: (into: Tokens, tokens: Tokens) => Tokens
  contextOf: (tokens: Tokens) => number
  spentOf: (tokens: Tokens) => number
}

function usageLine(requestId: string, usage: { input: number, cacheWrite?: number, cacheRead?: number }): string {
  return JSON.stringify({ type: 'assistant', requestId, message: { role: 'assistant', usage: { input_tokens: usage.input, cache_creation_input_tokens: usage.cacheWrite ?? 0, cache_read_input_tokens: usage.cacheRead ?? 0 } } })
}

function sessionTree(session: string, lines: string[]): { home: string, root: string, transcript: string } {
  const home = mkdtempSync(path.join(tmpdir(), 'heartbeat-home-'))
  const root = mkdtempSync(path.join(tmpdir(), 'heartbeat-tree-'))
  roots.push(home, root)
  const transcript = path.join(home, '.claude', 'projects', '-repo', `${session}.jsonl`)
  mkdirSync(path.dirname(transcript), { recursive: true })
  writeFileSync(transcript, `${lines.join('\n')}\n`)
  vi.stubEnv('HOME', home)
  return { home, root, transcript }
}

function heartbeatPayloads(file: string): Record<string, number | string>[] {
  const db = openBus(file)
  try {
    return (db.prepare(`SELECT payload FROM events WHERE type = '${SESSION_HEARTBEAT}' ORDER BY id`).all() as { payload: string }[]).map(row => JSON.parse(row.payload) as Record<string, number | string>)
  }
  finally {
    db.close()
  }
}

function renewsByTimer(node: { prototype: object }): boolean {
  return (node.prototype as { renewsByTimer: () => boolean }).renewsByTimer()
}

describe('a session holds its lease by the heartbeat its hook writes on every turn', () => {
  it('a lease whose process lives and whose session makes no turn expires and its task is queued again', () => {
    const { db } = bus()
    const lease = reviewLease(db)
    beat(db, 60_000, lease)
    expect(expireLeases(db, cardTransitions(), at(60_000 + LEASE_MS - 1), SILENT_MS)).toEqual([])
    expect(expireLeases(db, cardTransitions(), at(60_000 + LEASE_MS + 1), SILENT_MS)).toEqual([lease.taskKey])
    expect(taskState(db, lease)).toEqual({ state: 'queued', lease_until: null })
    expect(db.prepare(`SELECT count(*) AS n FROM events WHERE type = '${TASK_EXPIRED}'`).get()).toEqual({ n: 1 })
    db.close()
  })

  it('a lease whose session makes a turn within each lease term holds', () => {
    const { db } = bus()
    const lease = reviewLease(db)
    const turn = LEASE_MS - 60_000
    for (let ms = turn; ms <= 4 * LEASE_MS; ms += turn) {
      beat(db, ms, lease)
      expect(expireLeases(db, cardTransitions(), at(ms + turn - 1), SILENT_MS)).toEqual([])
    }
    expect(taskState(db, lease).state).toBe('leased')
    expect(renewsByTimer(ReviewNode)).toBe(false)
    db.close()
  })

  it('a heartbeat holds only the lease its session was given, not another lease of the card or of another card', () => {
    const { db } = bus()
    const ours = reviewLease(db, 940)
    const sibling = reviewLease(db, 941)
    const otherCard = leaseWhileFree(db, at(0), { queue: 'review', cardId: 1111, pr: 942, head: HEAD }, 'worker:review:node-1', 3)!
    beat(db, RENEW_MS, ours)
    expect(expireLeases(db, cardTransitions(), at(LEASE_MS + 1), SILENT_MS)).toEqual([sibling.taskKey, otherCard.taskKey])
    expect(taskState(db, ours).state).toBe('leased')
    db.close()
  })

  it('a zombie session of an expired lease does not hold the new lease of its task', () => {
    const { db } = bus()
    const old = reviewLease(db)
    expect(expireLeases(db, cardTransitions(), at(LEASE_MS + 1), SILENT_MS)).toEqual([old.taskKey])
    const renewed = leaseWhileFree(db, at(LEASE_MS + 2), { queue: 'review', cardId: 1110, pr: 940, head: HEAD }, 'worker:review:node-2', 3)!
    expect(renewed.leaseGen).toBe(old.leaseGen + 1)
    beat(db, LEASE_MS + RENEW_MS, old, 'zombie')
    expect(expireLeases(db, cardTransitions(), at(2 * LEASE_MS + 3), SILENT_MS)).toEqual([renewed.taskKey])
    db.close()
  })

  it('a launch session, whose heartbeat names no pull request and no lease, holds no lease of its card', () => {
    const { db } = bus()
    const review = reviewLease(db)
    const merge = leaseWhileFree(db, at(0), { queue: 'merge', cardId: 1110, pr: 940, head: HEAD }, 'worker:merge:node-1', 1)!
    beat(db, RENEW_MS, null, 'launch-session')
    expect(expireLeases(db, cardTransitions(), at(LEASE_MS + 1), SILENT_MS)).toEqual([review.taskKey, merge.taskKey])
    expect(lastHeartbeat(db, 1110)).toMatchObject({ pr: null, step: 'launch', session: 'launch-session' })
    db.close()
  })

  it('a heartbeat naming its lease holds the lease of every queue, a queue the timer renews included', () => {
    const { db } = bus()
    const merge = leaseWhileFree(db, at(0), { queue: 'merge', cardId: 1110, pr: 940, head: HEAD }, 'worker:merge:node-1', 1)!
    beat(db, RENEW_MS, merge)
    expect(expireLeases(db, cardTransitions(), at(LEASE_MS + 1), SILENT_MS)).toEqual([])
    expect(expireLeases(db, cardTransitions(), at(RENEW_MS + LEASE_MS + 1), SILENT_MS)).toEqual([merge.taskKey])
    db.close()
  })

  it('the review session carries no card in its environment; the worker beats for it, holding its lease and printing a line per beat', () => {
    const { db, file } = bus()
    const lease = reviewLease(db)
    const plan: ReviewPlan = { depth: 'diff', round: 'first', why: 'a fixed plan', since: HEAD, touchFindings: [], touchNotes: [] }
    const session = reviewSession(claudeClient, REPO_ROOT, tmpdir(), 'reviewer-1', lease, plan, { [CARD_VARIABLE]: '1146' })
    expect(session.env).not.toHaveProperty(CARD_VARIABLE)

    const lines: string[] = []
    busReviewPulse(file, () => new Date(at(RENEW_MS)), line => lines.push(line), measureCardSession(claudeClient, process.env))(lease, 'reviewer-1', REVIEW_STAMP)
    expect(lines).toEqual([reviewBeatLine(lease, 'reviewer-1', at(RENEW_MS))])
    expect(lastHeartbeat(db, 1110)).toEqual({ ts: at(RENEW_MS), pr: 940, head: HEAD, step: 'review', session: 'reviewer-1' })
    expect(expireLeases(db, cardTransitions(), at(LEASE_MS + 1), SILENT_MS)).toEqual([])
    expect(expireLeases(db, cardTransitions(), at(RENEW_MS + LEASE_MS + 1), SILENT_MS)).toEqual([lease.taskKey])
    db.close()
  })

  it('a merge task with no hook holds its lease by the timer', () => {
    const { db } = bus()
    const lease = leaseWhileFree(db, at(0), { queue: 'merge', cardId: 1110, pr: 940, head: HEAD }, 'worker:merge:node-1', 1)!
    for (let ms = RENEW_MS; ms <= 4 * LEASE_MS; ms += RENEW_MS) {
      renewLease(db, at(ms), lease)
      expect(expireLeases(db, cardTransitions(), at(ms + RENEW_MS), SILENT_MS)).toEqual([])
    }
    expect(taskState(db, lease).state).toBe('leased')
    expect([MergeNode, UpdateNode, CloseNode, AnswerNode].map(renewsByTimer)).toEqual([true, true, true, true])
    db.close()
  })

  it('cardContract returns the last heartbeat of the card', () => {
    const { db } = bus()
    const lease = reviewLease(db)
    beat(db, 60_000, null, 'session-1')
    beat(db, 120_000, lease, 'session-2')
    recordHeartbeat(db, at(180_000), { card: 1111, pr: null, head: null, step: 'launch', session: 'session-3', lease: null }, measureCardSession(claudeClient, process.env))
    const last = lastHeartbeat(db, 1110)
    expect(last).toEqual({ ts: at(120_000), pr: 940, head: HEAD, step: 'review', session: 'session-2' })
    expect(lastHeartbeat(db, 1112)).toBeNull()
    const parked = { task: { card: { id: 1110, name: 'n', kind: 'k', milestone: 'm', size: 'S', contour: 'cheap', decision: 'auto', depends: [], blocks: [], line: 'l' }, branch: 'b', touches: [], continue: 'stop', body: '' }, who: 'window', priority: null, creates: [] }
    const fields = cardFields(parked as unknown as Parameters<typeof cardFields>[0], { admissionEventId: 1, text: '', textSha: '', lane: null, state: null, lastHeartbeat: last })
    expect(fields.lastHeartbeat).toEqual(last)
    db.close()
  })

  it('the heartbeat CLI records nothing and exits 0 with no card, and records one beat with one', () => {
    const { db, file } = bus()
    db.close()
    const now = (): Date => new Date(START)
    expect(runHeartbeat(claudeClient, {}, 'session-1', file, now)).toBe(0)
    expect(runHeartbeat(claudeClient, { [CARD_VARIABLE]: '1110' }, undefined, file, now)).toBe(0)
    const env = { ...heartbeatEnv({ cardId: 1110, pr: 940, head: HEAD, queue: 'review', taskKey: 'review:1110:940', leaseGen: 2 }) }
    expect(env).toEqual({ [CARD_VARIABLE]: '1110', [PR_VARIABLE]: '940', [HEAD_VARIABLE]: HEAD, [STEP_VARIABLE]: 'review', [LEASE_VARIABLE]: 'review:1110:940', [LEASE_GEN_VARIABLE]: '2' })
    expect(heartbeatOf(env, 'session-1')?.lease).toEqual({ taskKey: 'review:1110:940', leaseGen: 2 })
    expect(heartbeatOf(env, 'bad session')).toBeNull()
    expect(runHeartbeat(claudeClient, env, 'session-1', file, now)).toBe(0)
    const reopened = openBus(file)
    expect(reopened.prepare(`SELECT count(*) AS n FROM events WHERE type = '${SESSION_HEARTBEAT}'`).get()).toEqual({ n: 1 })
    expect(lastHeartbeat(reopened, 1110)).toEqual({ ts: at(0), pr: 940, head: HEAD, step: 'review', session: 'session-1' })
    reopened.close()
  })

  it('a live session heartbeat carries context and spent below the warn threshold', () => {
    const { db, file } = bus()
    db.close()
    const { home, root } = sessionTree('session-1', [usageLine('r1', { input: 1_000, cacheWrite: 20_000 }), usageLine('r2', { input: 500, cacheRead: 21_000 })])
    expect(runHeartbeat(claudeClient, BEAT_ENV, 'session-1', file, () => new Date(START), home, root)).toBe(0)
    const payload = heartbeatPayloads(file)[0]!
    expect(payload).toEqual({ step: 'implement', session: 'session-1', start_context: 21_000, read_before_edit: null, context: 21_500, model: GAUGES_UNREAD, spent: 1_000 + 20_000 * 1.25 + 500 + 21_000 * 0.1 })
    const limits = JSON.parse(readFileSync(path.join(REPO_ROOT, '.claude', 'eddies.json'), 'utf8')) as { contextLimit: number, sessionSpend: number, warnRatio: number }
    expect(payload.context).toBeLessThan(limits.contextLimit * limits.warnRatio)
    expect(payload.spent).toBeLessThan(limits.sessionSpend * limits.warnRatio)
    expect(existsSync(path.join(root, '.construct', 'eddies.jsonl'))).toBe(false)
  })

  it('the heartbeat gauges equal the hook measure of the same transcript', async () => {
    const { db, file } = bus()
    db.close()
    const { home, root, transcript } = sessionTree('session-1', [usageLine('r1', { input: 3_000, cacheWrite: 40_000 }), usageLine('r1', { input: 3_100, cacheWrite: 41_000 }), usageLine('r2', { input: 200, cacheRead: 44_000 })])
    const subagents = path.join(transcript.replace(/\.jsonl$/, ''), 'subagents')
    mkdirSync(subagents, { recursive: true })
    writeFileSync(path.join(subagents, 'agent-a1.jsonl'), `${usageLine('s1', { input: 7_000, cacheWrite: 9_000 })}\n`)
    expect(runHeartbeat(claudeClient, BEAT_ENV, 'session-1', file, () => new Date(START), home, root)).toBe(0)
    const measure = await import(pathToFileURL(HOOK_MEASURE).href) as HookMeasure
    const hookRoot = mkdtempSync(path.join(tmpdir(), 'heartbeat-hook-root-'))
    roots.push(hookRoot)
    const parent = measure.readTranscript(hookRoot, transcript)
    const spend = measure.addTokens({ ...parent.tokens }, measure.sumTranscripts(hookRoot, measure.agentTranscriptsUnder(subagents)))
    expect(heartbeatPayloads(file)[0]).toEqual({ step: 'implement', session: 'session-1', start_context: 43_000, read_before_edit: null, context: measure.contextOf(parent.last), model: GAUGES_UNREAD, spent: measure.spentOf(spend), subagents: [{ name: 'agent-a1', context: 16_000, spent: 18_250, at: expect.any(String) as string }] })
    expect(measure.contextOf(parent.last)).toBe(44_200)
  })

  it('with no transcript the session heartbeat goes out with no-transcript in place of the fields and is no refusal or fault', () => {
    const { db, file } = bus()
    db.close()
    const { home, root } = sessionTree('session-2', [usageLine('r1', { input: 5 })])
    expect(runHeartbeat(claudeClient, BEAT_ENV, 'session-1', file, () => new Date(START), home, root)).toBe(0)
    const empty = mkdtempSync(path.join(tmpdir(), 'heartbeat-home-'))
    roots.push(empty)
    expect(runHeartbeat(claudeClient, BEAT_ENV, 'session-1', file, () => new Date(START + 1000), empty, root)).toBe(0)
    const reopened = openBus(file)
    const rows = reopened.prepare(`SELECT type, payload FROM events ORDER BY id`).all() as { type: string, payload: string }[]
    reopened.close()
    expect(rows.map(row => row.type)).toEqual([SESSION_HEARTBEAT, SESSION_HEARTBEAT])
    const unreadBeat = { step: 'implement', session: 'session-1', start_context: null, read_before_edit: null, reason: NO_TRANSCRIPT, model: GAUGES_UNREAD, spent: GAUGES_UNREAD }
    expect(rows.map(row => JSON.parse(row.payload))).toEqual([unreadBeat, unreadBeat])
  })

  it('a session heartbeat reads its gauges outside the write lock', () => {
    const { db } = bus()
    const lease = reviewLease(db)
    const { home, root } = sessionTree('session-1', Array.from({ length: LONG_TRANSCRIPT_TURNS }, (_, turn) => usageLine(`r${turn}`, { input: 3_000 + turn, cacheRead: 40_000 })))
    const executed = vi.spyOn(db, 'exec')
    const lockHeldAtRead: boolean[] = []
    recordHeartbeat(db, at(60_000), { card: lease.cardId, pr: lease.pr, head: lease.head, step: lease.queue, session: 'session-1', lease: heldBy(lease) }, (session) => {
      lockHeldAtRead.push(db.isTransaction)
      return measureSession(claudeClient, session, { HOME: home, [PROJECT_VARIABLE]: root })
    })

    expect(lockHeldAtRead).toEqual([false])
    expect(executed.mock.calls.map(([sql]) => sql).filter(sql => LOCK_STATEMENT.test(sql))).toEqual(['BEGIN IMMEDIATE', 'COMMIT'])
    expect(taskState(db, lease).lease_until).not.toBeNull()
    expect(lastHeartbeat(db, lease.cardId)?.ts).toBe(at(60_000))
  })
})

interface HeartbeatHook {
  heartbeatArgv: (root: string, session: string) => string[]
  sessionOf: (text: string) => string | null
}

async function hook(): Promise<HeartbeatHook> {
  return await import(pathToFileURL(HOOK).href) as HeartbeatHook
}

function fakeProject(): { root: string, marker: string } {
  const root = mkdtempSync(path.join(tmpdir(), 'heartbeat-hook-'))
  roots.push(root)
  mkdirSync(path.join(root, 'scripts', 'supervisor'), { recursive: true })
  symlinkSync(path.join(REPO_ROOT, 'node_modules'), path.join(root, 'node_modules'))
  const marker = path.join(root, 'beat')
  writeFileSync(path.join(root, 'scripts', 'supervisor', 'heartbeat.ts'), `import { appendFileSync } from 'node:fs'\nappendFileSync(${JSON.stringify(marker)}, (process.argv[2] ?? '') + '\\n')\n`)
  return { root, marker }
}

function runHook(root: string, card: string | undefined, input: object): void {
  const env: NodeJS.ProcessEnv = { ...process.env, CLAUDE_PROJECT_DIR: root }
  delete env[CARD_VARIABLE]
  if (card !== undefined)
    env[CARD_VARIABLE] = card
  expect(spawnSync(process.execPath, [HOOK], { input: JSON.stringify(input), env, encoding: 'utf8' }).status).toBe(0)
}

describe('a process heartbeat goes into the heartbeat table, not into events', () => {
  it('a node heartbeat updates one row per node in the heartbeat table and appends nothing to events', () => {
    const { db } = bus()
    const eventsBefore = Number((db.prepare('SELECT count(*) AS n FROM events').get() as { n: number }).n)
    recordProcessHeartbeat(db, at(0), 'bus:merge', { queue: 'merge', slots: 1 })
    recordProcessHeartbeat(db, at(1_000), 'bus:merge', { queue: 'merge', slots: 2 })
    recordProcessHeartbeat(db, at(500), 'bus:review', { queue: 'review', slots: 3 })
    expect(recordProcessHeartbeat(db, at(-1_000), 'bus:merge', { queue: 'merge', slots: 9 })).toBe(false)

    const rows = db.prepare(`SELECT process, type, ts, payload FROM ${HEARTBEATS} ORDER BY process`).all() as { process: string, type: string, ts: string, payload: string }[]
    expect(rows.map(row => ({ ...row, payload: JSON.parse(row.payload) as unknown }))).toEqual([
      { process: 'bus:merge', type: PROCESS_HEARTBEAT, ts: at(1_000), payload: { process: 'bus:merge', queue: 'merge', slots: 2 } },
      { process: 'bus:review', type: PROCESS_HEARTBEAT, ts: at(500), payload: { process: 'bus:review', queue: 'review', slots: 3 } },
    ])
    expect(Number((db.prepare('SELECT count(*) AS n FROM events').get() as { n: number }).n)).toBe(eventsBefore)
    expect(lastProcessBeats(db)).toEqual([{ process: 'bus:merge', ts: at(1_000) }, { process: 'bus:review', ts: at(500) }])
  })
})

describe('the PostToolUse hook starts the heartbeat CLI only in a session of a card', () => {
  it('heartbeatArgv runs the heartbeat CLI of the project under tsx with the session id', async () => {
    const { heartbeatArgv } = await hook()
    expect(heartbeatArgv('/repo', 'session-1')).toEqual(['--import', 'tsx', path.join('/repo', 'scripts', 'supervisor', 'heartbeat.ts'), 'session-1'])
  })

  it('sessionOf takes a plain session_id from the hook input and nothing else', async () => {
    const { sessionOf } = await hook()
    expect(sessionOf(JSON.stringify({ session_id: 'f0aa540b-5d0c-4041' }))).toBe('f0aa540b-5d0c-4041')
    expect(sessionOf(JSON.stringify({ session_id: 'a b' }))).toBeNull()
    expect(sessionOf(JSON.stringify({ session_id: 7 }))).toBeNull()
    expect(sessionOf('not json')).toBeNull()
    expect(sessionOf('')).toBeNull()
  })

  it('with no CONSTRUCT_CARD the hook starts nothing, and with one it starts the CLI with the session id', async () => {
    const { root, marker } = fakeProject()
    runHook(root, undefined, { session_id: 'session-0' })
    runHook(root, '1110', { session_id: 'session-1' })
    await waitFor(() => existsSync(marker) && readFileSync(marker, 'utf8').includes('session-1'), () => `${marker} written by the spawned CLI`, 10_000)
    expect(readFileSync(marker, 'utf8')).toBe('session-1\n')
  })

  it('heartbeat.ts, the file the hook names, hands over to its root, which records the beat of the card on the bus of its environment', () => {
    const { db, file } = bus()
    db.close()
    const env = { ...process.env, ...BEAT_ENV, [BUS_DB_VARIABLE]: file }
    const run = spawnSync(process.execPath, ['--import', 'tsx', path.join(REPO_ROOT, 'scripts', 'supervisor', 'heartbeat.ts'), 'session-1'], { cwd: REPO_ROOT, env, encoding: 'utf8' })
    expect({ status: run.status, stderr: run.stderr }).toEqual({ status: 0, stderr: expect.not.stringContaining('Error') as unknown })
    expect(heartbeatPayloads(file)).toEqual([expect.objectContaining({ step: 'implement', session: 'session-1' })])
  }, 60_000)

  it('a session.heartbeat with step review or answer carries context and spent equal to the gauges measured on the same transcript', () => {
    const { db, file } = bus()
    const review = reviewLease(db)
    const answer = leaseWhileFree(db, at(0), { queue: 'answer', cardId: 1111 }, 'worker:answer:node-1', 1)!
    db.close()
    const { home, root } = sessionTree('session-1', [usageLine('r1', { input: 2_000, cacheWrite: 30_000 }), usageLine('r2', { input: 300, cacheRead: 32_000 })])
    const measure = (session: string): SessionGauges => measureSession(claudeClient, session, { HOME: home, [PROJECT_VARIABLE]: root })
    busReviewPulse(file, () => new Date(at(RENEW_MS)), () => {}, measure)(review, 'session-1', REVIEW_STAMP)
    busSessionPulse(file, () => new Date(at(RENEW_MS)), measure)(answer, 'session-1', { ...REVIEW_STAMP, role: 'answer' })
    const gauges = measureSession(claudeClient, 'session-1', { HOME: home, [PROJECT_VARIABLE]: root })
    expect(gauges).toEqual({ context: 32_300, spent: expect.any(Number) as unknown })
    expect(heartbeatPayloads(file).map(({ step, context, spent }) => ({ step, context, spent }))).toEqual([{ step: 'review', ...gauges }, { step: 'answer', ...gauges }])
  })

  it('with no transcript the heartbeat is written with its spend unread and nothing fails', () => {
    const { db, file } = bus()
    const review = reviewLease(db)
    db.close()
    const empty = mkdtempSync(path.join(tmpdir(), 'heartbeat-home-'))
    roots.push(empty)
    const lines: string[] = []
    busReviewPulse(file, () => new Date(at(RENEW_MS)), line => lines.push(line), session => measureSession(claudeClient, session, { HOME: empty, [PROJECT_VARIABLE]: empty }))(review, 'reviewer-1', REVIEW_STAMP)
    busSessionPulse(file, () => new Date(at(RENEW_MS + 1)), session => measureSession(claudeClient, session, { HOME: empty, [PROJECT_VARIABLE]: empty }))(review, 'reviewer-1', REVIEW_STAMP)
    expect(lines).toEqual([reviewBeatLine(review, 'reviewer-1', at(RENEW_MS))])
    expect(heartbeatPayloads(file).map(({ step, session, context, spent, reason }) => ({ step, session, context, spent, reason }))).toEqual([
      { step: 'review', session: 'reviewer-1', context: undefined, spent: GAUGES_UNREAD, reason: NO_TRANSCRIPT },
      { step: 'review', session: 'reviewer-1', context: undefined, spent: GAUGES_UNREAD, reason: NO_TRANSCRIPT },
    ])
  })
})

const STAMP_KEYS = ['role', 'role_version', 'instruction_sha', 'instruction_unread', 'asked_model', 'asked_effort']
const NONE_ASKED = { asked_model: 'client-default', asked_effort: 'client-default' }

function stampIn(payload: Record<string, unknown>): Record<string, unknown> {
  return Object.fromEntries(Object.entries(payload).filter(([key]) => STAMP_KEYS.includes(key)))
}

function stampsBeaten(file: string): Record<string, unknown>[] {
  return heartbeatPayloads(file).map(stampIn)
}

describe('a session beat names its role contract', () => {
  const LAUNCH = { cardId: 1110, pr: null, head: null, queue: 'launch' } as const

  function beatOf(env: NodeJS.ProcessEnv): Record<string, unknown> {
    const { db, file } = bus()
    db.close()
    const { home, root } = emptyClientHome()
    expect(runHeartbeat(claudeClient, env, 'session-1', file, () => new Date(START), home, root)).toBe(0)
    return stampsBeaten(file)[0]!
  }

  it('a beat of a card session carries the role stamp the session was started with', () => {
    const read: RoleStamp = { role: 'launch', role_version: 900, instruction_sha: 'd'.repeat(64) }
    const unread: RoleStamp = { role: 'ladder', role_version: 901, instruction_unread: 'the file is missing' }
    expect(beatOf(heartbeatEnv(LAUNCH, read))).toEqual(read)
    expect(beatOf(heartbeatEnv(LAUNCH, unread))).toEqual(unread)
  })

  it('a beat carries the asked model and effort the session was started with, and names none for a session started before them', () => {
    const stamp: RoleStamp = { role: 'launch', role_version: 900, instruction_sha: 'd'.repeat(64) }
    const asked = { asked_model: 'opus', asked_effort: 'high' }
    expect(beatOf(heartbeatEnv(LAUNCH, { ...stamp, ...asked }))).toEqual({ ...stamp, ...asked })
    expect(beatOf(heartbeatEnv(LAUNCH, stamp))).not.toHaveProperty('asked_model')
  })

  it('an environment with no stamp, or one that is no stamp, gives a beat with no stamp', () => {
    expect(heartbeatEnv(LAUNCH)).not.toHaveProperty(ROLE_STAMP_VARIABLE)
    expect(beatOf(heartbeatEnv(LAUNCH))).toEqual({})
    const broken = ['', '{', 'null', '7', '{"role_version":1,"instruction_sha":"d"}', '{"role":"nobody","role_version":1,"instruction_sha":"d"}', '{"role":"toString","role_version":1,"instruction_sha":"d"}', '{"role":"launch","role_version":"1","instruction_sha":"d"}', '{"role":"launch","role_version":1}', '{"role":"launch","role_version":1,"instruction_sha":2}', '{"role":"launch","role_version":1,"instruction_unread":2}']
    for (const text of broken)
      expect(heartbeatOf({ ...heartbeatEnv(LAUNCH), [ROLE_STAMP_VARIABLE]: text }, 'session-1'), text).not.toHaveProperty('stamp')
  })

  it('every beat of an answer or a review session carries one role stamp', async () => {
    changing.eachRead = true
    const { db, file } = bus()
    const root = path.dirname(file)
    const review = reviewLease(db)
    const answer = leaseWhileFree(db, at(0), { queue: 'answer', cardId: 1111 }, 'worker:answer:node-1', 1)!
    const measure: SessionMeasure = () => ({})
    let ticks = 0
    const clock = (): Date => new Date(at(++ticks))
    const { home, root: tree } = emptyClientHome()
    const beatsIn = (session: string): Record<string, unknown>[] => heartbeatPayloads(file).filter(payload => payload.session === session)

    const dir = path.join(root, 'reviews')
    const tools: TreeTools = { git: () => {}, worktrees: () => [], prepare: () => {}, state: () => ({ head: review.head!, status: [] }) }
    const start: ReviewStart = { ...reviewStartOnTheFake(file), gate: { start: async () => true, release: () => {} }, keep: () => true, joinWorkers: () => 1, leaveWorkers: () => {}, descendants: osDescendants(new InMemoryProcessTable({})), verdictPollMs: 10 }
    const reviewing = async (params: SpawnSessionParams): Promise<number> => {
      for (const beats of [2, 3]) {
        appendFileSync(params.stdoutPath, '{}\n')
        await waitFor(() => beatsIn(params.sessionId!).length >= beats, () => `beat ${beats} of the review session`, 10_000)
      }
      writeFileSync(path.join(dir, `${params.sessionId}.verdict.json`), '{"verdict":"pass","findings":[]}')
      return 0
    }
    const reviewed = await claudeReviewer(claudeClient, new ReviewTrees('/repo', dir, tools), start, reviewing, busReviewPulse(file, clock, () => {}, measure), 5)(review, fullReview('plan'))

    const answerer = claudeAnswerer(path.join(root, 'answers'), {
      client: claudeClient,
      cardText: () => null,
      available: () => true,
      remoteHead: () => HEAD,
      spawn: async (run) => {
        for (let hook = 0; hook < 2; hook++)
          runHeartbeat(claudeClient, run.env!, 'answer-1', file, clock, home, tree)
        writeFileSync(run.stdoutPath, `${JSON.stringify({ type: 'result', subtype: 'success', result: 'answered' })}\n`)
        return 0
      },
      newSession: () => 'unused',
      now: Date.now,
      publish: () => {},
      pulse: busSessionPulse(file, clock, measure),
    })
    const answered = await answerer({ lease: answer, source: { kind: 'question', detail: 'which file?', widen: null, events: [], decisions: [] }, widened: null, card: { session: 'answer-1', worktree: tree, branch: 'feat/card-1111' } })
    db.close()

    const stampsOf = (session: string): unknown[] => beatsIn(session).map(stampIn)
    expect(reviewed.input?.stamp).toMatchObject({ role: 'review', instruction_sha: 'read-1' })
    expect(stampsOf(reviewed.session).length).toBeGreaterThanOrEqual(3)
    expect(new Set(stampsOf(reviewed.session).map(stamp => JSON.stringify(stamp)))).toEqual(new Set([JSON.stringify(reviewed.input?.stamp)]))
    expect(answered.input?.stamp).toMatchObject({ role: 'answer', instruction_sha: 'read-2' })
    expect(answered.input?.stamp).not.toHaveProperty('asked_model')
    expect(stampsOf('answer-1')).toEqual(Array.from({ length: 3 }, () => ({ ...answered.input?.stamp, ...NONE_ASKED })))
  })

  it('one session id beaten under two tasks carries the stamp of each', () => {
    const { db, file } = bus()
    const review = reviewLease(db)
    const answer = leaseWhileFree(db, at(0), { queue: 'answer', cardId: 1111 }, 'worker:answer:node-1', 1)!
    db.close()
    const answerStamp: RoleStamp = { role: 'answer', role_version: 4, instruction_unread: 'the file is missing' }
    let ticks = 0
    const pulse = busSessionPulse(file, () => new Date(at(++ticks)), () => ({}))
    pulse(review, 'session-1', REVIEW_STAMP)
    pulse(answer, 'session-1', answerStamp)
    pulse(review, 'session-1', REVIEW_STAMP)
    expect(stampsBeaten(file)).toEqual([REVIEW_STAMP, answerStamp, REVIEW_STAMP])
  })
})

const REPLY_MODEL = 'claude-opus-5-5'

function replyLine(requestId: string, input: number, cacheWrite: number): string {
  return JSON.stringify({ type: 'assistant', requestId, message: { role: 'assistant', model: REPLY_MODEL, usage: { input_tokens: input, cache_creation_input_tokens: cacheWrite, cache_read_input_tokens: 0 } } })
}

function emptyClientHome(): { home: string, root: string } {
  const home = mkdtempSync(path.join(tmpdir(), 'heartbeat-empty-home-'))
  const root = mkdtempSync(path.join(tmpdir(), 'heartbeat-tree-'))
  roots.push(home, root)
  vi.stubEnv('HOME', home)
  return { home, root }
}

function reviewBeganPayload(db: DatabaseSync): Record<string, unknown> {
  return JSON.parse((db.prepare(`SELECT payload FROM events WHERE type = ?`).get(SESSION_HEARTBEAT) as { payload: string }).payload) as Record<string, unknown>
}

describe('every session heartbeat carries the model and the spend the client reported, or says unread', () => {
  it('the supervisor heartbeat writes the model and the spend the client port read from the transcript', () => {
    const { db, file } = bus()
    db.close()
    const { home, root, transcript } = sessionTree('session-1', [replyLine('r1', 1_000, 20_000), replyLine('r2', 500, 0)])
    expect(runHeartbeat(claudeClient, BEAT_ENV, 'session-1', file, () => new Date(START), home, root)).toBe(0)
    const [payload] = heartbeatPayloads(file)
    expect(payload).toMatchObject({ model: REPLY_MODEL, spent: measuredSpent(root, transcript) })
    expect(payload!.spent).toBeGreaterThan(0)
  })

  it('the reviewer start beat writes the model and the spend the client port read', () => {
    const { db } = bus()
    const lease = reviewLease(db)
    const { root, transcript } = sessionTree('reviewer-1', [replyLine('r1', 2_000, 30_000)])
    const gauges = reviewSessionGauges(claudeClient, root, 'reviewer-1', process.env)
    expect(gauges).toEqual({ model: REPLY_MODEL, spent: measuredSpent(root, transcript) })
    expect(recordReviewSessionBegan(reviewReadingsOnTheFake(db).append, at(1), lease, 'reviewer-1', gauges, REVIEW_STAMP)).toBe(true)
    expect(reviewBeganPayload(db)).toEqual({ step: 'review', session: 'reviewer-1', task_key: lease.taskKey, lease_gen: lease.leaseGen, ...REVIEW_STAMP, model: REPLY_MODEL, spent: gauges.spent })
    db.close()
  })

  it('a session the client holds no transcript for, or one with no reply yet, is written unread', () => {
    const { db, file } = bus()
    db.close()
    const { home, root } = emptyClientHome()
    expect(runHeartbeat(claudeClient, BEAT_ENV, 'session-gone', file, () => new Date(START), home, root)).toBe(0)
    const quiet = sessionTree('session-quiet', [JSON.stringify({ type: 'user', message: { role: 'user', content: 'go' } })])
    expect(runHeartbeat(claudeClient, BEAT_ENV, 'session-quiet', file, () => new Date(START + 1), quiet.home, quiet.root)).toBe(0)
    for (const payload of heartbeatPayloads(file))
      expect(payload).toMatchObject({ model: GAUGES_UNREAD, spent: GAUGES_UNREAD })
  })

  it('a measure that brings no model and no spend, or spend 0, is written unread, never 0', () => {
    const { db, file } = bus()
    recordHeartbeat(db, at(0), { card: 1110, pr: null, head: null, step: 'launch', session: 's-1', lease: null }, () => ({ context: 12 }))
    recordHeartbeat(db, at(1), { card: 1110, pr: null, head: null, step: 'launch', session: 's-1', lease: null }, () => ({ context: 12, spent: 0 }))
    db.close()
    for (const payload of heartbeatPayloads(file))
      expect(payload).toMatchObject({ model: GAUGES_UNREAD, spent: GAUGES_UNREAD })
  })

  it('the reviewer start beat of a client that reports nothing says unread', () => {
    const { db } = bus()
    const lease = reviewLease(db)
    const { root } = emptyClientHome()
    for (const client of [null, codexAdapter, claudeClient])
      expect(reviewSessionGauges(client, root, 'reviewer-none', process.env)).toEqual({ model: GAUGES_UNREAD, spent: GAUGES_UNREAD })
    recordReviewSessionBegan(reviewReadingsOnTheFake(db).append, at(1), lease, 'reviewer-none', reviewSessionGauges(null, root, 'reviewer-none', process.env), REVIEW_STAMP)
    expect(reviewBeganPayload(db)).toMatchObject({ model: GAUGES_UNREAD, spent: GAUGES_UNREAD })
    db.close()
  })

  it('the board keeps a beat with neither context nor spent and names what is unread', () => {
    const { db } = bus()
    emptyClientHome()
    recordHeartbeat(db, at(0), { card: 1110, pr: null, head: null, step: 'review', session: 's-unread', lease: null }, measureCardSession(claudeClient, process.env))
    expect(cardGauges(boardReadsOfTheBus(db))).toEqual([{ card: 1110, ts: at(0), context: null, spent: null, model: null, unread: ['model', 'spent'] }])
    db.close()
  })
})
