import type { DatabaseSync } from 'node:sqlite'
import type { BusInTransaction, BusOpenOwnerWait, BusWaitLift } from '../core/bus-contract.js'
import type { EventType, PayloadKey } from '../core/events.js'
import { OWNER_ANSWER_START } from '../core/consumer-commands.js'
import { MAIN_ADVANCED, OWNER_WAIT_OPENED, RELEASE_RUN } from '../core/events.js'
import { RED_CI } from '../core/order/turn.js'

export const RELEASE_WAIT_ACTOR = 'worker:supervisor:release-run'
export const RELEASE_WATCH_DEPTH = 3
export const RED_RELEASE = 'red'

export interface ReleaseSlice<K extends string> {
  fields: { readonly [P in K]?: unknown }
}

export interface ReleaseSlices {
  where: (filter: { actor?: string, limit?: number }) => ReleaseSlices
  slice: <T extends EventType, K extends PayloadKey<T>>(type: T, fields: readonly K[], take?: 'all' | 'newest') => ReleaseSlice<K>[]
}

export interface ReleaseWaitBus {
  slicesOf: (db: DatabaseSync) => ReleaseSlices
  inTransaction: BusInTransaction
  openOwnerWait: BusOpenOwnerWait
  ownerAnswerLift: BusWaitLift
}

export interface RedReleaseRun {
  runId: number
  sha: string
  conclusion: string
  failedStep: string | null
}

export function releaseRunMark(runId: number): string {
  return `Release run ${runId} `
}

export function releaseWaitText(run: RedReleaseRun): string {
  return `${releaseRunMark(run.runId)}on main ${run.sha} ended ${run.conclusion}${run.failedStep === null ? ' with no failed step named' : ` at step ${run.failedStep}`}: the version may sit staged and unpublished; open the run on GitHub, fix or re-run it, then answer this wait`
}

export function redMainMark(sha: string): string {
  return `Main ${sha} `
}

export function redMainWaitText(sha: string): string {
  return `${redMainMark(sha)}advanced with CI on main red: open the failed checks of that commit on GitHub, fix main or re-run them, then answer this wait`
}

export function unreleasedMainShas(bus: Pick<ReleaseWaitBus, 'slicesOf'>, db: DatabaseSync, depth: number = RELEASE_WATCH_DEPTH): string[] {
  const read = bus.slicesOf(db).where({ limit: depth })
  const released = new Set(bus.slicesOf(db).slice(RELEASE_RUN, ['sha']).map(run => run.fields.sha))
  return read.slice(MAIN_ADVANCED, ['sha'], 'newest').flatMap(main => typeof main.fields.sha === 'string' && !released.has(main.fields.sha) ? [main.fields.sha] : [])
}

function redRunsOf(bus: ReleaseWaitBus, db: DatabaseSync): RedReleaseRun[] {
  return bus.slicesOf(db).slice(RELEASE_RUN, ['run_id', 'sha', 'conclusion', 'failed_step', 'verdict']).flatMap(({ fields }) =>
    fields.verdict === RED_RELEASE && typeof fields.run_id === 'number' && typeof fields.sha === 'string'
      ? [{ runId: fields.run_id, sha: fields.sha, conclusion: String(fields.conclusion), failedStep: typeof fields.failed_step === 'string' ? fields.failed_step : null }]
      : [])
}

function waitTexts(bus: ReleaseWaitBus, db: DatabaseSync): string[] {
  return bus.slicesOf(db).where({ actor: RELEASE_WAIT_ACTOR }).slice(OWNER_WAIT_OPENED, ['text']).map(opened => String(opened.fields.text ?? ''))
}

function waitedRunIds(bus: ReleaseWaitBus, db: DatabaseSync, runs: readonly RedReleaseRun[]): Set<number> {
  const texts = waitTexts(bus, db)
  return new Set(runs.filter(run => texts.some(text => text.startsWith(releaseRunMark(run.runId)))).map(run => run.runId))
}

function redMainShasOf(bus: ReleaseWaitBus, db: DatabaseSync): string[] {
  const shas = bus.slicesOf(db).slice(MAIN_ADVANCED, ['sha', 'ci']).flatMap(({ fields }) => fields.ci === RED_CI && typeof fields.sha === 'string' ? [fields.sha] : [])
  return [...new Set(shas)]
}

function waitedMainShas(bus: ReleaseWaitBus, db: DatabaseSync, shas: readonly string[]): Set<string> {
  const texts = waitTexts(bus, db)
  return new Set(shas.filter(sha => texts.some(text => text.startsWith(redMainMark(sha)))))
}

function openDecisionWait(bus: ReleaseWaitBus, db: DatabaseSync, ts: string, text: string): string {
  const id = bus.openOwnerWait(db, ts, RELEASE_WAIT_ACTOR, { need: 'decision', text, command: OWNER_ANSWER_START, lift: bus.ownerAnswerLift })
  return `${id}: ${text}`
}

export function openReleaseWaits(bus: ReleaseWaitBus, db: DatabaseSync, ts: string): string[] {
  return bus.inTransaction(db, () => {
    const runs = redRunsOf(bus, db)
    const waited = waitedRunIds(bus, db, runs)
    return runs.filter(run => !waited.has(run.runId)).map((run) => {
      waited.add(run.runId)
      return openDecisionWait(bus, db, ts, releaseWaitText(run))
    })
  })
}

export function openRedMainWaits(bus: ReleaseWaitBus, db: DatabaseSync, ts: string): string[] {
  return bus.inTransaction(db, () => {
    const shas = redMainShasOf(bus, db)
    const waited = waitedMainShas(bus, db, shas)
    return shas.filter(sha => !waited.has(sha)).map(sha => openDecisionWait(bus, db, ts, redMainWaitText(sha)))
  })
}

export function releaseWaitsTick(bus: ReleaseWaitBus, db: DatabaseSync, clock: () => Date): { step: () => string[] } {
  return {
    step: () => {
      const ts = clock().toISOString()
      return [...openReleaseWaits(bus, db, ts), ...openRedMainWaits(bus, db, ts)]
    },
  }
}
