import type { BusCardTransitions, BusProcessStartOf } from '../core/ports/bus-contract.js'
import type { BeatRecorder, ProcessBeat, SessionBeatRepository } from '../core/repositories/session-beat-repository.js'
import type { WorkerRepository } from '../core/repositories/worker-repository.js'
import type { DetachedLaunch } from './bg.js'
import type { VitalsReading } from './heartbeat.js'
import { RUNNING_CARD } from '../core/card/card-automaton.js'
import { BOARD_ALARM, CARD_CONTINUED, CARD_STARTED, PROCESS_JUDGED } from '../core/events/events.js'
import { TICK_MS } from '../core/session/cadence.js'
import { PREFIX } from './bg.js'
import { judgedLeaseLines } from './executor-lease.js'
import { CARD_PROCESS, recordProcessHeartbeatOn } from './heartbeat.js'
import { beatsLive, SILENT_MS } from './liveness-sites.js'

export const SUPERVISOR_PROCESS = 'supervisor'
export const JUDGE_ACTOR = 'worker:supervisor:judge'
export const SUPERVISOR_BEAT_MS = 30_000
export const SUPERVISOR_SILENT_MS = 2 * 60_000
export const JUDGED_HORIZON_MS = 24 * 60 * 60_000
export const RESTART_RETRY_MS = 5 * 60_000

export interface Judgement {
  process: string
  lastBeat: string
  silentMs: number
}

export const PASSES_STOPPED = 'passes_stopped'

export interface StoppedPasses {
  process: string
  completedPass: string
  lastBeat: string
}

export type ExpectedRunning = (name: string) => boolean

export const processName = (launch: DetachedLaunch): string => launch.script

export function expectedRunning(workers: Pick<WorkerRepository, 'cardsWithAState'>, wanted: readonly DetachedLaunch[]): ExpectedRunning {
  const running = [...workers.cardsWithAState()].filter(([, state]) => state === RUNNING_CARD).map(([card]) => `${CARD_PROCESS}${card}`)
  const names = new Set([SUPERVISOR_PROCESS, ...wanted.map(processName), ...running])
  return name => names.has(name)
}

export function judgeSilent(beats: readonly ProcessBeat[], nowMs: number, expected: ExpectedRunning): Judgement[] {
  return beats.filter(beat => expected(beat.process) && !beatsLive(beat.ts, nowMs) && nowMs - Date.parse(beat.ts) <= JUDGED_HORIZON_MS).map(beat => ({ process: beat.process, lastBeat: beat.ts, silentMs: nowMs - Date.parse(beat.ts) }))
}

export function currentLifeBeats(workers: Pick<WorkerRepository, 'lastStartOfEachCard'>, beats: readonly ProcessBeat[]): ProcessBeat[] {
  const lifeStarts = new Map(workers.lastStartOfEachCard([CARD_STARTED, CARD_CONTINUED]).map(row => [`${CARD_PROCESS}${row.card}`, row.ts]))
  return beats.map((beat) => {
    const lifeStart = lifeStarts.get(beat.process)
    return lifeStart !== undefined && lifeStart > beat.ts ? { process: beat.process, ts: lifeStart } : beat
  })
}

export function recordJudged(beats: Pick<BeatRecorder, 'append'>, ts: string, judgement: Judgement, limitMs = SILENT_MS): boolean {
  return beats.append({ ts, type: PROCESS_JUDGED, actor: JUDGE_ACTOR, cardId: null, pr: null, head: null, dedupeKey: `${PROCESS_JUDGED}:${judgement.process}:${judgement.lastBeat}`, payload: { process: judgement.process, verdict: 'silent', last_beat: judgement.lastBeat, silent_ms: judgement.silentMs, limit_ms: limitMs }, legacy: false })
}

export function recordSupervisorSilent(beats: Pick<BeatRecorder, 'append'>, nowMs: number, lastBeat: string, silentMs: number): boolean {
  return recordJudged(beats, new Date(nowMs).toISOString(), { process: SUPERVISOR_PROCESS, lastBeat, silentMs }, SUPERVISOR_SILENT_MS)
}

export function recordPassesStopped(beats: Pick<BeatRecorder, 'append'>, ts: string, { process, completedPass, lastBeat }: StoppedPasses): boolean {
  return beats.append({ ts, type: BOARD_ALARM, actor: JUDGE_ACTOR, cardId: null, pr: null, head: null, dedupeKey: `${BOARD_ALARM}:${PASSES_STOPPED}:${process}:${completedPass}`, payload: { reason: PASSES_STOPPED, worker: process, detail: `${process} beats (last ${lastBeat}) but has completed no pass since ${completedPass}; the supervisor restarts it` }, legacy: false })
}

interface WatchedPass {
  completedPass: string
  firstBeat: string
  stoppedSince?: string
  startsAnew?: boolean
}

export class PassWatch {
  private readonly watched = new Map<string, WatchedPass>()

  restarted(process: string): void {
    const pass = this.watched.get(process)
    if (pass?.stoppedSince !== undefined)
      pass.startsAnew = true
  }

  awaitsAPass(process: string): boolean {
    return this.watched.get(process)?.stoppedSince !== undefined
  }

  stopped(beats: readonly ProcessBeat[], nowMs: number, expected: ExpectedRunning): StoppedPasses[] {
    return beats.flatMap(({ process, ts, completedPass }) => {
      if (completedPass === undefined)
        return []
      const pass = this.watched.get(process)
      if (pass?.completedPass !== completedPass) {
        this.watched.set(process, { completedPass, firstBeat: ts, stoppedSince: pass?.startsAnew === true ? pass.stoppedSince : undefined })
        return []
      }
      const beatAgainOnTheSamePass = ts > pass.firstBeat && Date.parse(ts) - Date.parse(completedPass) > TICK_MS
      if (!beatAgainOnTheSamePass || !expected(process) || !beatsLive(ts, nowMs))
        return []
      pass.stoppedSince ??= completedPass
      return [{ process, completedPass: pass.stoppedSince, lastBeat: ts }]
    })
  }
}

export interface HolderJudging {
  startOf: BusProcessStartOf
  cards: BusCardTransitions
}

export class LivenessJudge {
  private lastBeat = Number.NEGATIVE_INFINITY
  private readonly restartedAt = new Map<string, number>()
  private readonly passes = new PassWatch()

  constructor(private readonly workers: Pick<WorkerRepository, 'lastStartOfEachCard' | 'judgeHolders'>, private readonly beats: BeatRecorder & Pick<SessionBeatRepository, 'lastProcessBeats'>, private readonly now: () => number, private readonly expected: () => ExpectedRunning, private readonly restart: (process: string) => Promise<string[]> = async () => [], private readonly holders?: HolderJudging, private readonly vitals: VitalsReading | null = null) {}

  async step(): Promise<string[]> {
    try {
      const nowMs = this.now()
      const ts = new Date(nowMs).toISOString()
      if (nowMs - this.lastBeat >= SUPERVISOR_BEAT_MS) {
        recordProcessHeartbeatOn(this.beats, ts, SUPERVISOR_PROCESS, undefined, this.vitals)
        this.lastBeat = nowMs
      }
      const lines: string[] = []
      const beats = currentLifeBeats(this.workers, this.beats.lastProcessBeats())
      const expected = this.expected()
      const silent = judgeSilent(beats, nowMs, expected)
      const stopped = this.passes.stopped(beats, nowMs, expected)
      for (const name of this.restartedAt.keys()) {
        if (!this.passes.awaitsAPass(name) && !silent.some(judgement => judgement.process === name))
          this.restartedAt.delete(name)
      }
      for (const judgement of silent) {
        if (recordJudged(this.beats, ts, judgement))
          lines.push(`${PREFIX}${judgement.process} has not beaten for ${Math.round(judgement.silentMs / 60_000)} min (limit ${SILENT_MS / 60_000} min); judged silent as ${PROCESS_JUDGED}`)
        lines.push(...await this.restartDue(judgement.process, nowMs))
      }
      for (const each of stopped) {
        if (recordPassesStopped(this.beats, ts, each))
          lines.push(`${PREFIX}${each.process} beats but has completed no pass since ${each.completedPass} (limit ${TICK_MS / 60_000} min); alarmed as ${PASSES_STOPPED}`)
        lines.push(...await this.restartDue(each.process, nowMs))
      }
      if (this.holders !== undefined)
        lines.push(...judgedLeaseLines(this.workers.judgeHolders(this.holders.cards, ts, this.holders.startOf, SILENT_MS)))
      return lines
    }
    catch (error) {
      return [`${PREFIX}judging the heartbeats failed: ${error instanceof Error ? error.message : String(error)}; retried on the next tick`]
    }
  }

  private async restartDue(name: string, nowMs: number): Promise<string[]> {
    const last = this.restartedAt.get(name)
    if (last !== undefined && nowMs - last < RESTART_RETRY_MS)
      return []
    this.restartedAt.set(name, nowMs)
    this.passes.restarted(name)
    try {
      return await this.restart(name)
    }
    catch (error) {
      return [`${PREFIX}restarting ${name} failed: ${error instanceof Error ? error.message : String(error)}; retried in ${RESTART_RETRY_MS / 60_000} min while it stays judged`]
    }
  }
}
