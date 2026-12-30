import type { Programs } from '../../ports/child-process.js'
import type { GhPort } from '../../ports/gh.js'
import type { GitHub } from '../../ports/github.js'
import { mkdirSync, openSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import process from 'node:process'
import { MACHINE_SMOKE_FILE, machineDir, machineFileOf } from '../../core/quality/machine-sessions.js'
import { VERSION_BRANCH } from '../../policy/version-branch.js'
import { unlessRefused } from '../../ports/child-process.js'
import { rerunFailedJobsEndpoint, runsOnHeadEndpoint } from '../../ports/ci-reading.js'
import { PROCESS_GH_PORT } from '../../ports/gh.js'
import { readThroughPort } from '../../ports/git.js'
import { ghApiPost } from '../../ports/github.js'
import { isFullSha } from '../../ports/identifier-shapes.js'
import { Meter } from '../../ports/meter.js'
import { systemPrograms } from '../../ports/process/index.js'
import { OPEN_PULLS_PAGE } from '../../ports/snapshot.js'

export const CONSUMER_SMOKE_CONTEXT = 'construct/consumer-smoke'

export const VERSION_SMOKE_DUTY = 'version_smoke'

export const CONSUMER_SMOKE_SCRIPT = 'scripts/release/consumer-smoke.ts'

export const REPOSITORY_OF_THE_CHECKOUT = '{owner}/{repo}'

export const REQUIRED_SMOKE_FIELDS = ['scratchRepo', 'remote', 'browserLab'] as const

export const RUNNING_DESCRIPTION = 'the factory is running the consumer smoke on this head'

export const STALE_PENDING_MS = 2 * 60 * 60 * 1000

export const SMOKE_ERRORS_PER_HEAD = 3

const CI_WORKFLOW_NAME = 'CI'

const PENDING = 'pending'

const ERROR = 'error'

const SUCCESS = 'success'

const COMPLETED = 'completed'

const FAILED = 'failure'

const RERUN_ACCEPTED = 201

const STATUSES_PAGE = 100

const STATUS_DESCRIPTION_LIMIT = 140

const LOG_DIRECTORY = 'construct-version-smoke'

const SHORT_HEAD = 12

export const PACKED_CHECKOUT_FLAG = '--checkout'

export const SMOKE_LOADER: readonly string[] = Object.freeze(['--disable-warning=ExperimentalWarning', '--import', 'tsx'])

export interface VersionSmokeSetting {
  scratchRepo: string
  remote: string
  browserLab: string
  url: string | null
}

export interface UnsetSmokeSetting {
  file: string
  absent: boolean
  missing: string[]
}

export type SettingReading = { kind: 'set', setting: VersionSmokeSetting } | ({ kind: 'unset' } & UnsetSmokeSetting)

export type SmokeStatusPost = (head: string, state: 'pending' | 'error', description: string) => void

export type SmokeStart = (head: string, setting: VersionSmokeSetting) => void

export type FailedJobsRerun = (runId: number) => void

export type VersionSmokeOutcome
  = | { kind: 'carried', head: string, state: string }
    | { kind: 'green', head: string, postedAt: number | null }
    | { kind: 'exhausted', head: string, why: string }
    | { kind: 'started', head: string }
    | { kind: 'unread', head: string, why: string }
    | ({ kind: 'unset', head: string } & UnsetSmokeSetting)
    | { kind: 'not_started', head: string, why: string }

export interface VersionSmokeParts {
  setting: () => SettingReading
  post: SmokeStatusPost
  start: SmokeStart
  rerun: FailedJobsRerun
  now: () => number
}

function textOf(value: unknown): string {
  return typeof value === 'string' ? value.trim() : ''
}

export function smokeSettingOf(dir: string): SettingReading {
  const file = path.join(dir, MACHINE_SMOKE_FILE)
  const stored = machineFileOf(dir, MACHINE_SMOKE_FILE)
  const absent = typeof stored !== 'object' || stored === null || Array.isArray(stored)
  const fields = absent ? {} : stored as Record<string, unknown>
  const missing = REQUIRED_SMOKE_FIELDS.filter(field => textOf(fields[field]) === '')
  if (missing.length > 0)
    return { kind: 'unset', file, absent, missing }
  const url = textOf(fields.url)
  return { kind: 'set', setting: { scratchRepo: textOf(fields.scratchRepo), remote: textOf(fields.remote), browserLab: textOf(fields.browserLab), url: url === '' ? null : url } }
}

export function unsetCauseOf(unset: UnsetSmokeSetting): string {
  return `unset:${unset.file}:${unset.absent ? 'absent' : unset.missing.join(',')}`
}

function unsetWhy(unset: UnsetSmokeSetting): string {
  return unset.absent
    ? `the factory has no smoke setting: ${unset.file} is missing or is not a JSON object; it needs the strings ${REQUIRED_SMOKE_FIELDS.join(', ')} and may carry url`
    : `the factory has no smoke setting: ${unset.file} lacks ${unset.missing.join(', ')}`
}

interface CommitStatus {
  context?: unknown
  state?: unknown
  description?: unknown
  updated_at?: unknown
  created_at?: unknown
}

export interface CarriedSmoke {
  state: string
  at: number | null
  postedAt: number | null
  description: string
  errors: number
}

function momentOf(stamp: unknown): number | null {
  const at = typeof stamp === 'string' ? Date.parse(stamp) : Number.NaN
  return Number.isNaN(at) ? null : at
}

export function smokeStateOn(statuses: unknown): CarriedSmoke | null {
  const entries = (Array.isArray(statuses) ? statuses as CommitStatus[] : []).filter(entry => entry.context === CONSUMER_SMOKE_CONTEXT)
  const latest = entries[0]
  if (latest === undefined)
    return null
  return {
    state: typeof latest.state === 'string' ? latest.state : 'unrecognised',
    at: momentOf(typeof latest.updated_at === 'string' ? latest.updated_at : latest.created_at),
    postedAt: momentOf(latest.created_at),
    description: textOf(latest.description),
    errors: entries.filter(entry => entry.state === ERROR).length,
  }
}

export function abandoned(carried: CarriedSmoke, now: number): boolean {
  return carried.state === PENDING && carried.at !== null && now - carried.at > STALE_PENDING_MS
}

function restartable(carried: CarriedSmoke, now: number): boolean {
  return carried.state === ERROR || abandoned(carried, now)
}

interface CiRun {
  id?: unknown
  name?: unknown
  status?: unknown
  conclusion?: unknown
  run_started_at?: unknown
}

function ciRunThatReadTooEarly(runs: unknown, greenAt: number): number | null {
  const listed = (runs as { workflow_runs?: unknown } | null)?.workflow_runs
  if (!Array.isArray(listed))
    throw new Error('the runs came back as no list')
  const newest = (listed as CiRun[])
    .flatMap(run => run.name === CI_WORKFLOW_NAME && typeof run.id === 'number' ? [{ ...run, id: run.id }] : [])
    .sort((one, other) => other.id - one.id)[0]
  if (newest === undefined || newest.status !== COMPLETED || newest.conclusion !== FAILED)
    return null
  const startedAt = momentOf(newest.run_started_at)
  return startedAt !== null && startedAt < greenAt ? newest.id : null
}

export function statusesPath(repo: string, head: string): string {
  return `repos/${repo}/commits/${head}/statuses?per_page=${STATUSES_PAGE}`
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

export class VersionSmoke {
  constructor(private readonly parts: VersionSmokeParts) {}

  onHead(head: string, statusesOf: () => unknown): VersionSmokeOutcome {
    let statuses: unknown
    try {
      statuses = statusesOf()
    }
    catch (error) {
      return { kind: 'unread', head, why: messageOf(error) }
    }
    if (!Array.isArray(statuses))
      return { kind: 'unread', head, why: `the statuses of ${head} came back as no list` }
    const carried = smokeStateOn(statuses)
    if (carried?.state === SUCCESS)
      return { kind: 'green', head, postedAt: carried.postedAt }
    if (carried !== null && !restartable(carried, this.parts.now()))
      return { kind: 'carried', head, state: carried.state }
    if (carried?.state === ERROR && carried.errors >= SMOKE_ERRORS_PER_HEAD)
      return { kind: 'exhausted', head, why: `${carried.errors} error statuses stand on it; the last says: ${carried.description}` }
    const reading = this.parts.setting()
    if (reading.kind === 'unset')
      return { kind: 'unset', head, file: reading.file, absent: reading.absent, missing: reading.missing }
    try {
      this.parts.post(head, PENDING, RUNNING_DESCRIPTION)
    }
    catch (error) {
      return { kind: 'not_started', head, why: `the pending status was not posted: ${messageOf(error)}` }
    }
    try {
      this.parts.start(head, reading.setting)
    }
    catch (error) {
      const why = `the consumer smoke did not start: ${messageOf(error)}`
      this.postedError(head, why)
      return { kind: 'not_started', head, why }
    }
    return { kind: 'started', head }
  }

  rereadByCi(greenAt: number, runsOf: () => unknown): string | null {
    try {
      const run = ciRunThatReadTooEarly(runsOf(), greenAt)
      if (run !== null)
        this.parts.rerun(run)
      return null
    }
    catch (error) {
      return messageOf(error)
    }
  }

  private postedError(head: string, why: string): void {
    try {
      this.parts.post(head, ERROR, why)
    }
    catch {}
  }
}

export interface VersionHead {
  pr: number
  head: string
}

export interface VersionSmokeAlarm {
  pr: number
  head: string
  kind: 'unset' | 'unread' | 'not_started' | 'exhausted' | 'ci_not_rerun'
  cause: string
  detail: string
}

export interface VersionHeadReads {
  statusesOf: (head: string) => unknown
  runsOf: (head: string) => unknown
}

function ciRereadAlarms(duty: VersionSmoke, { pr, head }: VersionHead, greenAt: number | null, runsOf: VersionHeadReads['runsOf']): VersionSmokeAlarm[] {
  const why = greenAt === null ? null : duty.rereadByCi(greenAt, () => runsOf(head))
  return why === null ? [] : [{ pr, head, kind: 'ci_not_rerun', cause: `${head}:ci_not_rerun`, detail: `CI on ${head}, the head of version pull request #${pr}, was not made to read the green consumer smoke again: ${why}` }]
}

function leadOf(kind: 'unset' | 'unread' | 'not_started' | 'exhausted'): string {
  return kind === 'exhausted' ? 'the consumer smoke is not started again on' : 'the consumer smoke was not started on'
}

export function versionSmokeAlarms(duty: VersionSmoke, heads: readonly VersionHead[], reads: VersionHeadReads): VersionSmokeAlarm[] {
  return heads.flatMap((version) => {
    const { pr, head } = version
    const outcome = duty.onHead(head, () => reads.statusesOf(head))
    if (outcome.kind === 'carried' || outcome.kind === 'started')
      return []
    if (outcome.kind === 'green')
      return ciRereadAlarms(duty, version, outcome.postedAt, reads.runsOf)
    const why = outcome.kind === 'unset' ? unsetWhy(outcome) : outcome.why
    const cause = outcome.kind === 'unset' ? unsetCauseOf(outcome) : `${head}:${outcome.kind}`
    return [{ pr, head, kind: outcome.kind, cause, detail: `${leadOf(outcome.kind)} ${head}, the head of version pull request #${pr}: ${why}` }]
  })
}

interface OpenPull {
  number?: number
  head?: { sha?: string, ref?: string }
}

export function versionHeadsOf(open: unknown): VersionHead[] {
  const pulls = Array.isArray(open) ? open as OpenPull[] : []
  return pulls.flatMap(({ number, head }) => VERSION_BRANCH.test(head?.ref ?? '') && isFullSha(head?.sha) && number !== undefined ? [{ pr: number, head: head!.sha! }] : [])
}

export const OPEN_PULLS_PATH = `repos/${REPOSITORY_OF_THE_CHECKOUT}/pulls?state=open&per_page=${OPEN_PULLS_PAGE}`

export class VersionHeadWatch {
  constructor(private readonly duty: VersionSmoke, private readonly gitHub: GitHub, private readonly now: () => number) {}

  watch(): VersionSmokeAlarm[] {
    const meter = new Meter(this.gitHub, this.now)
    return versionSmokeAlarms(this.duty, versionHeadsOf(meter.get(OPEN_PULLS_PATH)), {
      statusesOf: head => meter.get(statusesPath(REPOSITORY_OF_THE_CHECKOUT, head)),
      runsOf: head => meter.get(runsOnHeadEndpoint(head)),
    })
  }
}

const GITHUB_REMOTE = /github\.com[:/]([\w.-]+\/[\w.-]+?)(?:\.git)?\/?$/

export function repositoryOfRemote(remote: string): string | null {
  return GITHUB_REMOTE.exec(remote.trim())?.[1] ?? null
}

export type OriginOf = (cwd: string) => string

function gitOrigin(cwd: string): string {
  return readThroughPort(cwd, ['remote', 'get-url', 'origin'])
}

export function checkoutRepository(cwd: string, originOf: OriginOf = gitOrigin): string {
  const origin = originOf(cwd)
  const repo = repositoryOfRemote(origin)
  if (repo === null)
    throw new Error(`the origin remote of ${cwd} names no GitHub repository: ${origin.trim()}`)
  return repo
}

export function smokeArgs(head: string, setting: VersionSmokeSetting, repo: string, checkout: string): string[] {
  return [CONSUMER_SMOKE_SCRIPT, '--head', head, '--repo', repo, '--scratch-repo', setting.scratchRepo, '--remote', setting.remote, '--browser-lab', setting.browserLab, PACKED_CHECKOUT_FLAG, checkout, ...(setting.url === null ? [] : ['--url', setting.url])]
}

export interface SmokeCommand {
  file: string
  args: string[]
}

export function smokeCommand(head: string, setting: VersionSmokeSetting, repo: string, checkout: string): SmokeCommand {
  return { file: process.execPath, args: [...SMOKE_LOADER, ...smokeArgs(head, setting, repo, checkout)] }
}

export function smokeLogOf(head: string): string {
  return path.join(tmpdir(), LOG_DIRECTORY, `consumer-smoke-${head.slice(0, SHORT_HEAD)}.log`)
}

function detachedStart(cwd: string, env: NodeJS.ProcessEnv, originOf: OriginOf, programs: Programs): SmokeStart {
  return (head, setting) => {
    const command = smokeCommand(head, setting, checkoutRepository(cwd, originOf), path.resolve(cwd))
    const log = smokeLogOf(head)
    mkdirSync(path.dirname(log), { recursive: true })
    const fd = openSync(log, 'a')
    const { pid } = unlessRefused(programs.start(command.file, command.args, { cwd, env, detached: true, output: fd, errors: fd }))
    if (pid === null)
      throw new Error(`${CONSUMER_SMOKE_SCRIPT} did not start on ${head}`)
  }
}

export function ghSmokeStatusPost(cwd: string, port: GhPort = PROCESS_GH_PORT): SmokeStatusPost {
  return (head, state, description) => {
    const posted = port.call(['api', '--method', 'POST', `repos/${REPOSITORY_OF_THE_CHECKOUT}/statuses/${head}`, '-f', `state=${state}`, '-f', `context=${CONSUMER_SMOKE_CONTEXT}`, '-f', `description=${description.slice(0, STATUS_DESCRIPTION_LIMIT)}`], { cwd })
    if (posted.kind === 'failed')
      throw new Error(`the ${state} consumer smoke status was not posted on ${head}: ${posted.reason}`)
  }
}

export function ghFailedJobsRerun(cwd: string, port: GhPort = PROCESS_GH_PORT): FailedJobsRerun {
  const post = ghApiPost(cwd, port)
  return (runId) => {
    const response = post(rerunFailedJobsEndpoint(runId), {})
    if (response.status !== RERUN_ACCEPTED)
      throw new Error(`GitHub answered ${response.status} to the rerun of the failed jobs of run ${runId}`)
  }
}

export function versionSmokeOnTheMachine(cwd: string, env: NodeJS.ProcessEnv, now: () => number, port: GhPort = PROCESS_GH_PORT, originOf: OriginOf = gitOrigin, programs: Programs = systemPrograms): VersionSmoke {
  return new VersionSmoke({ setting: () => smokeSettingOf(machineDir(env)), post: ghSmokeStatusPost(cwd, port), start: detachedStart(cwd, env, originOf, programs), rerun: ghFailedJobsRerun(cwd, port), now })
}
