import type { BusEventDraft } from '../../core/ports/bus-contract.js'
import type { ClientAdapter } from '../../ports/client/contract.js'
import type { ProcessRow, ProcessTable } from '../../ports/process-table.js'
import type { SpawnSessionParams } from '../../ports/session.js'
import type { Lease } from './depth-sources.js'
import type { ReviewPlan } from './review-depth.js'
import type { CardDecision, ProvenWitness, SessionDescendants } from './reviewer.js'
import path from 'node:path'
import process from 'node:process'
import { setTimeout as sleep } from 'node:timers/promises'
import { BOARD_ALARM, SESSION_STALLED } from '../../core/events/events.js'
import { modelPickOf } from '../../policy/model-policy.js'
import { policyOf } from '../../policy/role-contract.js'
import { reviewModelOf, withoutCard } from '../../ports/session.js'
import { reviewPrompt, shotsOf } from './review-prompt.js'

export const PREFIX = '[bus:review] '

export const REVIEW_CEILING_MINUTES = 20

export const REVIEW_CEILING_MS = REVIEW_CEILING_MINUTES * 60_000

export function reviewSession(client: Pick<ClientAdapter, 'roleText' | 'modelFor' | 'recordedModel'>, repo: string, dir: string, session: string, lease: Lease, plan: ReviewPlan, env: NodeJS.ProcessEnv, card: string | null = null, prBody: string | null = null, proven: readonly ProvenWitness[] = [], decisions: readonly CardDecision[] = []): SpawnSessionParams & { tree: string, verdictPath: string } {
  const tree = path.join(dir, session)
  const verdictPath = path.join(dir, `${session}.verdict.json`)
  const pick = modelPickOf(client, 'review', reviewModelOf(env))
  return {
    role: 'review',
    policy: policyOf('review'),
    cwd: repo,
    addDirs: [dir, ...shotsOf(plan)],
    sessionId: session,
    prompt: reviewPrompt(client, lease, plan, tree, verdictPath, card, prBody, proven, decisions),
    stdoutPath: path.join(dir, `${session}.out.jsonl`),
    stderrPath: path.join(dir, `${session}.err.log`),
    model: pick.model ?? undefined,
    effort: pick.effort ?? undefined,
    env: withoutCard(env),
    tree,
    verdictPath,
  }
}

export const REVIEW_AT_CEILING = 'review-at-ceiling'

export function missedCeilingAlarmLine(session: string, error: unknown): string {
  return `${PREFIX}the ceiling alarm of review session ${session} was not recorded, the review goes on: ${error instanceof Error ? error.message : String(error)}`
}

export function raiseCeilingAlarm(append: (event: BusEventDraft) => boolean, ts: string, lease: Lease, session: string): boolean {
  const mark = `${REVIEW_AT_CEILING}:${lease.taskKey}:${lease.leaseGen}`
  const detail = `the review session ${session} of card #${lease.cardId} on PR #${lease.pr ?? '-'} at head ${lease.head ?? '-'} reached its ${REVIEW_CEILING_MINUTES}-minute ceiling with no verdict; the session runs on and is not stopped: the ceiling ends no review session, it runs until it exits`
  const stalled = append({ ts, type: SESSION_STALLED, actor: lease.actor, cardId: lease.cardId, pr: lease.pr, head: lease.head, dedupeKey: `${SESSION_STALLED}:${mark}`, payload: { task_key: lease.taskKey, lease_gen: lease.leaseGen, queue: 'review', session, life: 'live', since: ts, reason: detail }, legacy: false })
  if (stalled)
    append({ ts, type: BOARD_ALARM, actor: lease.actor, cardId: lease.cardId, pr: lease.pr, head: lease.head, dedupeKey: `${BOARD_ALARM}:${mark}`, payload: { task_key: lease.taskKey, lease_gen: lease.leaseGen, reason: REVIEW_AT_CEILING, detail }, legacy: false })
  return stalled
}

export const DESCENDANT_SAMPLE_MS = 1_000

export const DESCENDANT_GRACE_MS = 10_000

function everyInterval(tick: () => void, ms: number): () => void {
  const ticker = setInterval(tick, ms)
  return () => clearInterval(ticker)
}

function endProcess(pid: number, signal: NodeJS.Signals): void {
  try {
    process.kill(pid, signal)
  }
  catch {}
}

export function osDescendants(table: ProcessTable): SessionDescendants {
  return { table, end: endProcess, pause: ms => sleep(ms), every: everyInterval, sampleMs: DESCENDANT_SAMPLE_MS, graceMs: DESCENDANT_GRACE_MS }
}

function identityOf(row: Pick<ProcessRow, 'pid' | 'started'>): string {
  return `${row.pid}@${row.started}`
}

export function leftDescendantsLine(session: string, pids: readonly number[]): string {
  return `${PREFIX}review session ${session} ended with descendants still running after the wait for them; ended them before the review tree is removed: ${pids.join(', ')}`
}

export function unreadableDescendantsLine(session: string, reason: string): string {
  return `${PREFIX}the descendants of review session ${session} could not be read before its tree is removed: ${reason}`
}

export class DescendantWatch {
  private readonly known = new Set<string>()

  constructor(private readonly session: string, private readonly parts: SessionDescendants) {}

  sample(): void {
    const snapshot = this.parts.table.snapshot()
    if (snapshot.readable)
      this.closure(snapshot.rows, snapshot.rows.filter(row => row.command.split(/\s+/).includes(this.session)))
  }

  async settle(): Promise<number[]> {
    const polls = Math.max(1, Math.ceil(this.parts.graceMs / this.parts.sampleMs))
    for (let poll = 0; poll < polls; poll++) {
      const running = this.running()
      if (running === null || running.length === 0)
        return []
      await this.parts.pause(this.parts.sampleMs)
    }
    const left = this.running() ?? []
    for (const pid of left)
      this.parts.end(pid, 'SIGTERM')
    if (left.length > 0)
      await this.parts.pause(this.parts.sampleMs)
    for (const pid of this.running() ?? [])
      this.parts.end(pid, 'SIGKILL')
    return left
  }

  private running(): number[] | null {
    const snapshot = this.parts.table.snapshot()
    if (!snapshot.readable) {
      console.error(unreadableDescendantsLine(this.session, snapshot.reason))
      return null
    }
    return this.closure(snapshot.rows, snapshot.rows.filter(row => this.known.has(identityOf(row))))
  }

  private closure(rows: readonly ProcessRow[], roots: readonly ProcessRow[]): number[] {
    const found = new Map(roots.map(row => [row.pid, row]))
    let grew = true
    while (grew) {
      grew = false
      for (const row of rows) {
        if (!found.has(row.pid) && found.has(row.ppid)) {
          found.set(row.pid, row)
          grew = true
        }
      }
    }
    for (const row of found.values())
      this.known.add(identityOf(row))
    return [...found.keys()].sort((left, right) => left - right)
  }
}

export async function watchingDescendants<T>(run: () => Promise<T>, session: string, parts: SessionDescendants | undefined): Promise<T> {
  if (parts === undefined)
    return run()
  const watch = new DescendantWatch(session, parts)
  const stop = parts.every(() => watch.sample(), parts.sampleMs)
  try {
    return await run()
  }
  finally {
    stop()
    const ended = await watch.settle()
    if (ended.length > 0)
      console.error(leftDescendantsLine(session, ended))
  }
}
