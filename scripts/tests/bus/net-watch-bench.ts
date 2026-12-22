import type { DatabaseSync } from 'node:sqlite'
import type { EventPayload } from '../../core/events.js'
import type { BusEvent } from '../../ports/bus-shapes.js'
import type { GitHub } from '../../ports/github.js'
import type { ChangedPaths, ClosedPr, MainHead, OpenPr, Snapshot } from '../../ports/snapshot.js'
import { createHash } from 'node:crypto'
import { readAttachRecord } from '../../../src/commands/attach/record.js'
import { TICK_MS, WAKE_GAP_MS } from '../../core/cadence.js'
import { BUS_PULSE, MAIN_ADVANCED, NETWATCH_SKIPPED, PR_CLOSED, PR_OBSERVED } from '../../core/events.js'
import { all as pullRequests } from '../../core/pr-readings.js'
import { Rejection } from '../../core/stored-event.js'
import { Meter, RateLimited } from '../../ports/meter.js'
import { requiredCheckOf, takeSnapshot } from '../../ports/snapshot.js'
import { RUN_SCRIPT } from '../../supervisor/bg.js'
import { recordProcessHeartbeatOn } from '../../supervisor/heartbeat.js'
import { BusFakeStore } from './bus-fake.js'

const ACTOR = 'netwatch'
const EITHER_JOURNAL = 'either'

type JournalEvent = ReturnType<BusFakeStore['events']>[number]

type PollReason = 'start' | 'interval' | 'wake'

type BenchPoll
  = | { kind: 'ticked', reason: PollReason, calls: number, remaining: number | null, written: number, unsettled: number[] }
    | { kind: 'skipped', reason: PollReason, cause: 'retry-after' | 'rate-limited' | 'failed', calls: number, until?: string, detail?: string }

type SkippedPoll = Extract<BenchPoll, { kind: 'skipped' }>

export interface BenchNetWatch {
  poll: () => BenchPoll | null
}

export const NO_PR_HISTORY = { knownOpenPrs: (): number[] => [], lastMainSha: (): null => null, lastObservation: (): null => null }

function observed(ts: string, type: string, fields: Pick<BusEvent, 'cardId' | 'pr' | 'head' | 'dedupeKey' | 'payload'>): BusEvent {
  return { ts, type, actor: ACTOR, legacy: false, ...fields }
}

function digestOf(text: string): string {
  return createHash('sha256').update(text).digest('hex')
}

function pathsFields(changed: ChangedPaths | undefined): Partial<ChangedPaths> {
  return changed === undefined ? {} : { paths: changed.paths, pathsTruncated: changed.pathsTruncated }
}

function openPrEvent(ts: string, open: OpenPr, previous: JournalEvent | undefined): BusEvent {
  const cancelled = open.cancelledChecks ?? []
  const payload = {
    card_id: open.cardId,
    base: open.base,
    head: open.head,
    ...(open.branch === null ? {} : { branch: open.branch }),
    mergeable: open.mergeable,
    ...open.ciFields,
    ...(cancelled.length === 0 ? {} : { cancelled_checks: cancelled }),
    ...(open.verdictOnHead === null ? {} : { verdict_on_head: open.verdictOnHead }),
    auto_merge: open.autoMerge,
    draft: open.draft,
    body_sha: open.bodySha,
    ...pathsFields(open.changed),
  }
  const digest = digestOf(JSON.stringify(payload))
  const unchanged = previous !== undefined && digestOf(previous.payload) === digest
  return observed(ts, PR_OBSERVED, { cardId: open.cardId, pr: open.pr, head: open.head, dedupeKey: unchanged ? previous.dedupe_key : `pr:${open.pr}:${digest}:${previous?.id ?? '-'}`, payload })
}

function closedPrEvent(ts: string, closed: ClosedPr, reopening: number | undefined): BusEvent {
  const payload = {
    merged: closed.merged,
    ...(closed.branch == null ? {} : { branch: closed.branch }),
    ...(closed.commit === null ? {} : { commit: closed.commit }),
    ...(closed.mergedBy === null ? {} : { merged_by: closed.mergedBy }),
    ...(closed.mergedAt === null ? {} : { merged_at: closed.mergedAt }),
  }
  return observed(ts, PR_CLOSED, { cardId: closed.cardId, pr: closed.pr, head: null, dedupeKey: `pr:${closed.pr}:closed${reopening === undefined ? '' : `:after-${reopening}`}`, payload })
}

function mainEvent(ts: string, main: MainHead): BusEvent {
  const payload = { sha: main.sha, touches_mechanics: main.touchesMechanics, ...pathsFields(main.changed), ...(main.ci === undefined ? {} : { ci: main.ci }) }
  return observed(ts, MAIN_ADVANCED, { cardId: null, pr: null, head: null, dedupeKey: `main:${main.sha}`, payload })
}

function reopeningIn(lifecycle: readonly JournalEvent[]): number | undefined {
  const closedAt = lifecycle.filter(event => event.type === PR_CLOSED).at(-1)?.id
  return closedAt === undefined ? undefined : lifecycle.find(event => event.type === PR_OBSERVED && event.id > closedAt)?.id
}

class FakeNetWatch implements BenchNetWatch {
  private readonly store: BusFakeStore
  private lastPollAt: number | null = null
  private blockedUntil = 0

  constructor(private readonly db: DatabaseSync, private readonly gitHub: GitHub, private readonly clock: () => Date, private readonly process: string) {
    this.store = new BusFakeStore(db, Rejection)
  }

  poll(): BenchPoll | null {
    const now = this.clock()
    const gapMs = this.lastPollAt === null ? null : now.getTime() - this.lastPollAt
    const reason = this.reasonFor(gapMs)
    if (reason === null)
      return null
    this.lastPollAt = now.getTime()
    const ts = now.toISOString()
    recordProcessHeartbeatOn({ appendEvent: (_db, event) => this.store.append(event), recordBeat: (_db, beat) => this.store.recordBeat(beat) }, this.db, ts, this.process)
    if (now.getTime() < this.blockedUntil)
      return this.skipped(ts, { kind: 'skipped', reason, cause: 'retry-after', calls: 0, until: new Date(this.blockedUntil).toISOString() })
    const meter = new Meter(this.gitHub, () => this.clock().getTime())
    try {
      const snapshot = takeSnapshot(meter, this.openPrs(), this.lastMain(), requiredCheckOf(readAttachRecord), (pr, head) => this.pathsSeenOn(pr, head))
      return this.recorded(ts, gapMs, snapshot, { kind: 'ticked', reason, calls: meter.calls, remaining: meter.remaining, written: 0, unsettled: snapshot.unsettled })
    }
    catch (error) {
      if (!(error instanceof RateLimited))
        return this.skipped(ts, { kind: 'skipped', reason, cause: 'failed', calls: meter.calls, detail: error instanceof Error ? error.message : String(error) })
      this.blockedUntil = now.getTime() + error.retryAfterSeconds * 1000
      return this.skipped(ts, { kind: 'skipped', reason, cause: 'rate-limited', calls: meter.calls, until: new Date(this.blockedUntil).toISOString(), detail: error.message })
    }
  }

  private reasonFor(gapMs: number | null): PollReason | null {
    if (gapMs === null)
      return 'start'
    if (gapMs > WAKE_GAP_MS)
      return 'wake'
    return gapMs >= TICK_MS ? 'interval' : null
  }

  private lifecycleOf(pr: number): JournalEvent[] {
    return this.store.events({ types: [PR_OBSERVED, PR_CLOSED], pr, legacy: EITHER_JOURNAL })
  }

  private openPrs(): number[] {
    const lifecycle = this.store.events({ types: [PR_OBSERVED, PR_CLOSED], legacy: EITHER_JOURNAL }).filter(event => event.pr !== null)
    const lastType = new Map(lifecycle.map(event => [Number(event.pr), event.type]))
    const everClosed = new Set(lifecycle.filter(event => event.type === PR_CLOSED).map(event => Number(event.pr)))
    const recorded = pullRequests(this.db).map(row => row.pr).filter(pr => !everClosed.has(pr))
    const lastObserved = [...lastType].flatMap(([pr, type]) => type === PR_OBSERVED ? [pr] : [])
    return [...new Set([...recorded, ...lastObserved])].sort((a, b) => a - b)
  }

  private lastMain(): string | null {
    const sha = this.store.events({ types: [MAIN_ADVANCED], legacy: EITHER_JOURNAL, newestFirst: true, limit: 1 })[0]?.data?.sha
    return typeof sha === 'string' ? sha : null
  }

  private pathsSeenOn(pr: number, head: string): ChangedPaths | null {
    const last = this.lifecycleOf(pr).at(-1)
    const paths = last?.data?.paths
    if (last?.type !== PR_OBSERVED || last.head !== head || !Array.isArray(paths) || !paths.every(each => typeof each === 'string'))
      return null
    return { paths, pathsTruncated: last.data?.pathsTruncated === true }
  }

  private eventsIn(ts: string, snapshot: Snapshot): BusEvent[] {
    const open = snapshot.open.map((pr) => {
      const previous = this.lifecycleOf(pr.pr).at(-1)
      return { event: openPrEvent(ts, pr, previous), moved: previous?.head != null && previous.head !== pr.head }
    })
    const closed = snapshot.closed.map(pr => ({ event: closedPrEvent(ts, pr, reopeningIn(this.lifecycleOf(pr.pr))), moved: false }))
    const changes = [...open, ...closed]
    const firstMoved = changes.findIndex(change => change.moved)
    const mainAt = firstMoved === -1 ? changes.length : firstMoved
    const events = changes.map(change => change.event)
    return [...events.slice(0, mainAt), ...(snapshot.main === null ? [] : [mainEvent(ts, snapshot.main)]), ...events.slice(mainAt)]
  }

  private recorded(ts: string, gapMs: number | null, snapshot: Snapshot, poll: Extract<BenchPoll, { kind: 'ticked' }>): BenchPoll {
    this.store.within(() => {
      poll.written = this.eventsIn(ts, snapshot).filter(event => this.store.append(event)).length
      this.note(ts, BUS_PULSE, { reason: poll.reason, gap_s: gapMs === null ? null : Math.round(gapMs / 1000), calls: poll.calls, rate_remaining: poll.remaining, written: poll.written, unsettled: poll.unsettled })
    })
    return poll
  }

  private skipped(ts: string, poll: SkippedPoll): BenchPoll {
    this.note(ts, NETWATCH_SKIPPED, { reason: poll.reason, cause: poll.cause, calls: poll.calls, until: poll.until ?? null, detail: poll.detail ?? null })
    return poll
  }

  private note<T extends typeof BUS_PULSE | typeof NETWATCH_SKIPPED>(ts: string, type: T, payload: EventPayload<T>): void {
    this.store.append(observed(ts, type, { cardId: null, pr: null, head: null, dedupeKey: `${type}:${ts}`, payload }))
  }
}

export function benchNetWatch(db: DatabaseSync, gitHub: GitHub, clock: () => Date, process: string = RUN_SCRIPT): BenchNetWatch {
  return new FakeNetWatch(db, gitHub, clock, process)
}
