import type { EventType, PayloadKey } from '../core/events/events.js'
import type { BusWaitLift } from '../core/ports/bus-contract.js'
import type { WaitRepository } from '../core/repositories/wait-repository.js'
import { OWNER_ANSWER_START } from '../core/command-registry/consumer-commands.js'
import { MAIN_ADVANCED, MAIN_SETTLED, OWNER_WAIT_OPENED, PR_CLOSED, RELEASE_RUN } from '../core/events/events.js'
import { RED_CI } from '../core/order/turn.js'
import { releaseRunQuestion } from '../core/ports/bus-questions.js'

export const RELEASE_WAIT_ACTOR = 'worker:supervisor:release-run'
export const RELEASE_WATCH_DEPTH = 3
export const RED_RELEASE = 'red'

export interface ReleaseSlice<K extends string> {
  pr: number | null
  fields: { readonly [P in K]?: unknown }
}

export interface ReleaseSlices {
  where: (filter: { actor?: string, limit?: number }) => ReleaseSlices
  slice: <T extends EventType, K extends PayloadKey<T>>(type: T, fields: readonly K[], take?: 'all' | 'newest') => ReleaseSlice<K>[]
}

export interface ReleaseWaits extends Pick<WaitRepository, 'inTransaction' | 'openOwnerWait'> {
  slices: () => ReleaseSlices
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

export function redMainWaitText(sha: string, pr: number | null = null): string {
  return `${redMainMark(sha)}${pr === null ? '' : `of pull request #${pr} `}left CI on main red: open the failed checks of that commit on GitHub and fix main, then answer this wait; until a later main commit is green, a pull request that fails only on the same tests gets no answer round`
}

export function unreleasedMainShas(waits: Pick<ReleaseWaits, 'slices'>, depth: number = RELEASE_WATCH_DEPTH): string[] {
  const read = waits.slices().where({ limit: depth })
  const released = new Set(waits.slices().slice(RELEASE_RUN, ['sha']).map(run => run.fields.sha))
  return read.slice(MAIN_ADVANCED, ['sha'], 'newest').flatMap(main => typeof main.fields.sha === 'string' && !released.has(main.fields.sha) ? [main.fields.sha] : [])
}

function redRunsOf(waits: ReleaseWaits): RedReleaseRun[] {
  return waits.slices().slice(RELEASE_RUN, ['run_id', 'sha', 'conclusion', 'failed_step', 'verdict']).flatMap(({ fields }) =>
    fields.verdict === RED_RELEASE && typeof fields.run_id === 'number' && typeof fields.sha === 'string'
      ? [{ runId: fields.run_id, sha: fields.sha, conclusion: String(fields.conclusion), failedStep: typeof fields.failed_step === 'string' ? fields.failed_step : null }]
      : [])
}

function waitTexts(waits: ReleaseWaits): string[] {
  return waits.slices().where({ actor: RELEASE_WAIT_ACTOR }).slice(OWNER_WAIT_OPENED, ['text']).map(opened => String(opened.fields.text ?? ''))
}

function waitedRunIds(waits: ReleaseWaits, runs: readonly RedReleaseRun[]): Set<number> {
  const texts = waitTexts(waits)
  return new Set(runs.filter(run => texts.some(text => text.startsWith(releaseRunMark(run.runId)))).map(run => run.runId))
}

function firstShasOfRedStretches(waits: ReleaseWaits): string[] {
  const settled = waits.slices().slice(MAIN_SETTLED, ['sha', 'ci']).map(main => main.fields)
  return settled.flatMap(({ sha, ci }, at) => ci === RED_CI && settled[at - 1]?.ci !== RED_CI && typeof sha === 'string' ? [sha] : [])
}

function mergedPrOf(waits: ReleaseWaits, sha: string): number | null {
  return waits.slices().slice(PR_CLOSED, ['commit']).find(closed => closed.fields.commit === sha)?.pr ?? null
}

function waitedMainShas(waits: ReleaseWaits, shas: readonly string[]): Set<string> {
  const texts = waitTexts(waits)
  return new Set(shas.filter(sha => texts.some(text => text.startsWith(redMainMark(sha)))))
}

function openDecisionWait(waits: ReleaseWaits, ts: string, text: string): string {
  return `${waits.openOwnerWait(ts, RELEASE_WAIT_ACTOR, { need: 'decision', question: releaseRunQuestion(text), command: OWNER_ANSWER_START, lift: waits.ownerAnswerLift })}: ${text}`
}

export function openReleaseWaits(waits: ReleaseWaits, ts: string): string[] {
  return waits.inTransaction(() => {
    const runs = redRunsOf(waits)
    const waited = waitedRunIds(waits, runs)
    return runs.filter(run => !waited.has(run.runId)).map((run) => {
      waited.add(run.runId)
      return openDecisionWait(waits, ts, releaseWaitText(run))
    })
  })
}

export function openRedMainWaits(waits: ReleaseWaits, ts: string): string[] {
  return waits.inTransaction(() => {
    const shas = firstShasOfRedStretches(waits)
    const waited = waitedMainShas(waits, shas)
    return shas.filter(sha => !waited.has(sha)).map(sha => openDecisionWait(waits, ts, redMainWaitText(sha, mergedPrOf(waits, sha))))
  })
}

export function releaseWaitsTick(waits: ReleaseWaits, clock: () => Date): { step: () => string[] } {
  return {
    step: () => {
      const ts = clock().toISOString()
      return [...openReleaseWaits(waits, ts), ...openRedMainWaits(waits, ts)]
    },
  }
}
