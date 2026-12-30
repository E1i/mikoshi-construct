import type { MachineGate } from '../../core/quality/machine-sessions.js'
import type { ReviewChildLog, ReviewReadings, ReviewStartRecords } from '../../core/repositories/review-repository.js'
import type { ClientAdapter, ReportedGauges, SessionReading, SessionStamp, UsageLimitReached } from '../../ports/client/contract.js'
import type { ProcessTable } from '../../ports/process-table.js'
import type { SessionInput } from '../../ports/prompt-store.js'
import type { SpawnSessionParams } from '../../ports/session.js'
import type { TreeOrigin } from '../../ports/worktree.js'
import type { Lease } from './depth-sources.js'
import type { ReviewPlan } from './review-depth.js'
import type { ReviewRecord } from './review-record.js'
import type { ReviewTrees } from './review-trees.js'
import { randomUUID } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, statSync } from 'node:fs'
import process from 'node:process'
import { SESSION_HEARTBEAT } from '../../core/events/events.js'
import { busNameOf, machineGate, machineSessions } from '../../core/quality/machine-sessions.js'
import { askedModelOf } from '../../policy/model-policy.js'
import { policyOf, roleStampOf } from '../../policy/role-contract.js'
import { readGauges, reportedGauges, UNREAD_GAUGES, waitWithNoFailureIn } from '../../ports/client/contract.js'
import { spawnedIdentity } from '../../ports/process-table.js'
import { factoryText } from '../../ports/repository-text.js'
import { sessionSpawner, streamReading } from '../../ports/session.js'
import { sessionFence } from '../../ports/shift-settings.js'
import { joinReviewTree, leaveReviewTree, WORKER_LIMIT_VARIABLE } from '../../quality/lock.js'
import { pidAlive } from '../../quality/pid-alive.js'
import { reviewOf } from './review-record.js'
import { missedCeilingAlarmLine, osDescendants, PREFIX, raiseCeilingAlarm, REVIEW_CEILING_MS, reviewSession, watchingDescendants } from './review-session.js'
import { mutatedPaths } from './review-trees.js'

export interface TreeState {
  head: string
  status: string[]
}

export interface HeldTree {
  path: string
  release: () => string | null
}

export interface ReviewedTree extends HeldTree {
  origin: TreeOrigin
  before: TreeState
  after: TreeState
  mutated: string[]
}

export interface Review extends ReviewRecord {
  model?: string
  cache?: CacheTokens
  tree?: ReviewedTree
  input?: SessionInput
}

export interface CacheTokens {
  cache_w: number | null
  cache_r: number | null
}

export class ReviewFailed extends Error {
  constructor(message: string, readonly held: HeldTree, readonly ceiling = false, readonly limit: UsageLimitReached | null = null) {
    super(message)
  }
}

export interface LimitedReview {
  kind: 'limited'
  limit: UsageLimitReached
}

export const REVIEW_CEILING = 'review_ceiling'

export interface ProvenWitness {
  id: string
  run: string
  test: string
}

export interface CardDecision {
  decisionId: number
  text: string
}

export type Reviewer = (lease: Lease, plan: ReviewPlan, card?: string | null, proven?: readonly ProvenWitness[], decisions?: readonly CardDecision[]) => Promise<Review>

export interface TreeTools {
  git: (cwd: string, args: string[]) => void
  worktrees: (repo: string) => string[]
  prepare: (tree: string) => void
  state: (tree: string) => TreeState
  freeTrees?: number
}

export interface LeftoverTree {
  path: string
  left: string | null
}

export const REVIEW_BEAT_MS = 60_000

export type SessionPulse = (lease: Lease, session: string, stamp: SessionStamp) => void

function sizeOf(file: string): number {
  return existsSync(file) ? statSync(file).size : 0
}

export function missedBeatLine(session: string, error: unknown): string {
  return `${PREFIX}the heartbeat of review session ${session} was not recorded, the review goes on: ${error instanceof Error ? error.message : String(error)}`
}

async function beatingWhileGrowing<T>(run: Promise<T>, transcript: string, beat: () => void, beatMs: number, missed: (error: unknown) => void): Promise<T> {
  let seen = 0
  const ticker = setInterval(() => {
    try {
      const size = sizeOf(transcript)
      const grew = size > seen
      seen = size
      if (grew)
        beat()
    }
    catch (error) {
      missed(error)
    }
  }, beatMs)
  try {
    return await run
  }
  finally {
    clearInterval(ticker)
  }
}

export type PrBodyOf = (pr: number) => string | null

const NO_PR_BODY: PrBodyOf = () => null

export interface SessionDescendants {
  table: ProcessTable
  end: (pid: number, signal: NodeJS.Signals) => void
  pause: (ms: number) => Promise<unknown>
  every: (tick: () => void, ms: number) => () => void
  sampleMs: number
  graceMs: number
}

export interface ReviewStart {
  env: NodeJS.ProcessEnv
  gate: MachineGate
  keep: (lease: Lease) => boolean
  joinWorkers: (tree: string) => number
  leaveWorkers: (tree: string) => void
  descendants?: SessionDescendants
  verdictPollMs?: number
  children?: ReviewChildLog
  atCeiling?: (lease: Lease, session: string) => void
  began?: (lease: Lease, session: string, stamp: SessionStamp) => void
  ceilingMs?: number
}

export const REVIEW_SESSION_BEGAN = 'review-session-began'

export function missedBeganLine(session: string, error: unknown): string {
  return `${PREFIX}the start of review session ${session} was not recorded on its lease, the review goes on: ${error instanceof Error ? error.message : String(error)}`
}

export function recordReviewSessionBegan(append: ReviewReadings['append'], ts: string, lease: Lease, session: string, gauges: ReportedGauges, stamp: SessionStamp): boolean {
  return append({ ts, type: SESSION_HEARTBEAT, actor: `worker:session:${session}`, cardId: lease.cardId, pr: lease.pr, head: lease.head, dedupeKey: `${SESSION_HEARTBEAT}:${REVIEW_SESSION_BEGAN}:${lease.taskKey}:${lease.leaseGen}:${session}`, payload: { step: lease.queue, session, task_key: lease.taskKey, lease_gen: lease.leaseGen, ...stamp, ...reportedGauges(gauges) }, legacy: false })
}

export function reviewSessionGauges(client: Pick<ClientAdapter, 'measure'> | null, cwd: string, session: string, env: NodeJS.ProcessEnv): ReportedGauges {
  return client === null ? { ...UNREAD_GAUGES } : readGauges(() => client.measure({ session, cwd, env }))
}

function announceBegan(start: ReviewStart, lease: Lease, session: string, stamp: SessionStamp): void {
  try {
    start.began?.(lease, session, stamp)
  }
  catch (error) {
    console.error(missedBeganLine(session, error))
  }
}

export const VERDICT_POLL_MS = 1_000
export const REVIEW_CHILD = 'review'

export function reviewConfinement(client: ClientAdapter): ReturnType<ClientAdapter['confinement']> {
  return client.confinement(policyOf('review'))
}

export function lastMessageVerdictLine(verdictPath: string): string {
  return `This session can write no file. Where the lines above ask for ${verdictPath}, end with that JSON as your last message and nothing else in it: the bus reads the verdict there.`
}

const FENCED_JSON = /^```(?:json)?\n([\s\S]*)\n```$/

function verdictInTheLastMessage({ resultText }: SessionReading, session: string): string {
  const text = resultText?.trim() ?? ''
  if (text === '')
    throw new Error(`the review session ${session} ended with no last message, where its verdict belongs`)
  return FENCED_JSON.exec(text)?.[1] ?? text
}

function writtenVerdict(verdictText: () => string, session: string): Review | null {
  try {
    return reviewOf(verdictText(), session)
  }
  catch {
    return null
  }
}

type SessionEnd = { code: number } | { error: unknown } | { review: Review }

async function verdictOfTheSession(run: () => Promise<number>, verdictText: () => string, session: string, pollMs: number): Promise<Review> {
  let poll: ReturnType<typeof setInterval> | undefined
  const written = new Promise<SessionEnd>((resolve) => {
    poll = setInterval(() => {
      const review = writtenVerdict(verdictText, session)
      if (review !== null)
        resolve({ review })
    }, pollMs)
  })
  const settled: Promise<SessionEnd> = run().then(code => ({ code }), (error: unknown) => ({ error }))
  let end: SessionEnd
  try {
    end = await Promise.race([settled, written])
  }
  finally {
    clearInterval(poll)
  }
  if ('review' in end) {
    await settled
    return end.review
  }
  if ('error' in end)
    throw end.error
  if (end.code !== 0)
    throw new Error(`the review session ${session} exited ${end.code}`)
  return reviewOf(verdictText(), session)
}

function renewedWhileHeld(records: ReviewStartRecords, now: () => number): (lease: Lease) => boolean {
  const renewedAt = new Map<string, number>()
  return (lease) => {
    const at = now()
    const key = `${lease.taskKey}:${lease.leaseGen}`
    if (at - (renewedAt.get(key) ?? 0) < records.renewMs)
      return true
    renewedAt.set(key, at)
    try {
      records.renewLease(new Date(at).toISOString(), lease)
      return true
    }
    catch (error) {
      if (records.isStaleLease(error))
        return false
      throw error
    }
  }
}

export function realReviewStart(records: ReviewStartRecords, env: NodeJS.ProcessEnv, table: ProcessTable, clock: () => Date, client: Pick<ClientAdapter, 'measure'> | null = null): ReviewStart {
  const { append, busPath } = records
  return { env, gate: machineGate(busNameOf(busPath), 'review', { machine: machineSessions(pidAlive) }), keep: renewedWhileHeld(records, () => clock().getTime()), joinWorkers: joinReviewTree, leaveWorkers: leaveReviewTree, descendants: osDescendants(table), children: records.children(spawnedIdentity(table, 'joins-the-spawner', clock), clock, env), atCeiling: (lease, session) => raiseCeilingAlarm(append, clock().toISOString(), lease, session), began: (lease, session, stamp) => {
    const gauges = reviewSessionGauges(client, process.cwd(), session, env)
    recordReviewSessionBegan(append, clock().toISOString(), lease, session, gauges, stamp)
  } }
}

export function claudeReviewer(client: ClientAdapter, trees: ReviewTrees, start: ReviewStart, spawn: (params: SpawnSessionParams) => Promise<number> = sessionSpawner(client), pulse: SessionPulse = () => {}, beatMs = REVIEW_BEAT_MS, prBodyOf: PrBodyOf = NO_PR_BODY): Reviewer {
  const review = reviewerOfTree(client, trees, spawn, pulse, beatMs, prBodyOf, start)
  return async (lease, plan, card = null, proven = [], decisions = []) => {
    if (!await start.gate.start(lease.cardId, () => start.keep(lease)))
      throw new Error(`the review task ${lease.taskKey} was superseded or withdrawn while it waited for a session on this machine`)
    try {
      return await review(lease, plan, card, proven, decisions)
    }
    finally {
      start.gate.release(lease.cardId)
    }
  }
}

function reviewerOfTree(client: ClientAdapter, trees: ReviewTrees, spawn: (params: SpawnSessionParams) => Promise<number>, pulse: SessionPulse, beatMs: number, prBodyOf: PrBodyOf, start: ReviewStart): Reviewer {
  return async (lease, plan, card = null, proven = [], decisions = []) => {
    const session = randomUUID()
    const { tree, verdictPath, ...asked } = reviewSession(client, trees.repo, trees.dir, session, lease, plan, start.env, card, lease.pr === null ? null : prBodyOf(lease.pr), proven, decisions)
    const byLastMessage = reviewConfinement(client) === 'own' && client.capabilities.readOnlyVerdict === 'last-message'
    const params: SpawnSessionParams = reviewConfinement(client) === 'fence'
      ? { ...asked, cwd: tree, fence: sessionFence({ writes: [verdictPath], env: start.env, output: asked.stdoutPath }) }
      : byLastMessage ? { ...asked, cwd: tree, addDirs: asked.addDirs?.filter(dir => dir !== trees.dir), prompt: `${asked.prompt}\n${lastMessageVerdictLine(verdictPath)}` } : asked
    const verdictText = (): string => byLastMessage ? verdictInTheLastMessage(streamReading(client, params.stdoutPath), session) : readFileSync(verdictPath, 'utf8')
    const stamp = { ...roleStampOf('review', factoryText), ...askedModelOf(params) }
    mkdirSync(trees.dir, { recursive: true })
    trees.fetch(`pull/${lease.pr}/head`)
    const held: HeldTree = { path: tree, release: () => trees.release(tree) }
    const underTheBudget = async (): Promise<number> => {
      const workers = start.joinWorkers(tree)
      try {
        const spawned = async (started?: (pid: number) => void): Promise<number> => spawn({ ...params, env: { ...params.env, [WORKER_LIMIT_VARIABLE]: String(workers) }, ...(started === undefined ? {} : { started }) })
        return await watchingDescendants(async () => start.children?.around({ actor: lease.actor, taskKey: lease.taskKey, kind: REVIEW_CHILD, tree }, spawned) ?? spawned(), session, start.descendants)
      }
      finally {
        start.leaveWorkers(tree)
      }
    }
    const ceiling = setTimeout(() => {
      try {
        start.atCeiling?.(lease, session)
      }
      catch (error) {
        console.error(missedCeilingAlarmLine(session, error))
      }
    }, start.ceilingMs ?? REVIEW_CEILING_MS)
    try {
      const origin = trees.add(tree, lease.head!)
      const before = trees.state(tree)
      if (before.status.length > 0)
        throw new Error(`the review tree ${tree} is not clean before the review: ${before.status.join('; ')}`)
      announceBegan(start, lease, session, stamp)
      const review = await beatingWhileGrowing(verdictOfTheSession(underTheBudget, verdictText, session, start.verdictPollMs ?? VERDICT_POLL_MS), params.stdoutPath, () => pulse(lease, session, stamp), beatMs, error => console.error(missedBeatLine(session, error)))
      const after = trees.state(tree)
      const mutated = mutatedPaths(before, after)
      const reading = streamReading(client, params.stdoutPath)
      if (mutated.length > 0 && !readingExplainsMutation(reading))
        throw new Error(`the review tree ${tree} changed outside the review session ${session}, whose transcript has no command that writes: ${mutated.slice(0, 5).join(', ')}${mutated.length > 5 ? `, and ${mutated.length - 5} more` : ''}; a node fault, not a changes verdict`)
      const model = reading.model ?? undefined
      const cache: CacheTokens = { cache_w: reading.usage?.cacheWrite ?? null, cache_r: reading.usage?.cached ?? null }
      return { ...review, ...withoutPassOnMutation(review, mutated), model, cache, tree: { ...held, origin, before, after, mutated }, input: { prompt: params.prompt, stamp } }
    }
    catch (error) {
      if (!trees.holds(tree))
        throw error
      const limit = waitWithNoFailureIn(session, streamReading(client, params.stdoutPath))
      const failure = limit ?? error
      throw new ReviewFailed(failure instanceof Error ? failure.message : String(failure), held, false, limit)
    }
    finally {
      clearTimeout(ceiling)
    }
  }
}

const WRITING_PROGRAM = /(?:^|[\s;&|(])(?:rm|mv|cp|touch|mkdir|rmdir|tee|truncate|chmod|ln|patch|git\s+(?:checkout|reset|clean|restore|stash|apply|commit|add|rm|mv|switch|merge|rebase|cherry-pick|pull)|sed\s+-i|(?:pnpm|npm|yarn)\s+(?:i|install|add|remove)|(?:construct|miko|mikoshi-construct)\s+mutate|(?:pnpm|npm|yarn)\s+(?:run\s+)?[\w:-]*(?:render|fix|format)|(?:node|tsx|python3?)\s+-[ec]|perl\s+-[pi]?i)\b|\s--(?:fix|write)\b/
const REDIRECTION_TO_A_FILE = /(?:^|[^=!<>-])[&\d]?>{1,2}\|?\s*(?![>&]|\/dev\/null(?:$|[\s;&|)]))\S/

export function commandMayWrite(command: string): boolean {
  return WRITING_PROGRAM.test(command) || REDIRECTION_TO_A_FILE.test(command)
}

function readingExplainsMutation(reading: SessionReading): boolean {
  return reading.toolUses.some(use => use.kind === 'write' || (use.kind === 'exec' && commandMayWrite(use.command ?? '')))
}

function withoutPassOnMutation(review: Review, mutated: string[]): Pick<Review, 'verdict' | 'findings'> {
  if (mutated.length === 0)
    return review
  return { verdict: 'changes', findings: [...review.findings, `the review session changed its tree, so its verdict does not count as pass: ${mutated.join(', ')}`] }
}
