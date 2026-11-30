import type { GhPort } from '../../ports/gh.js'
import { spawn } from 'node:child_process'
import { mkdirSync, openSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import process from 'node:process'
import { PROCESS_GH_PORT } from '../../ports/gh.js'

export const CONSUMER_SMOKE_CONTEXT = 'construct/consumer-smoke'

export const VERSION_SMOKE_DUTY = 'version_smoke'

export const CONSUMER_SMOKE_SCRIPT = 'scripts/release/consumer-smoke.ts'

export const REPOSITORY_OF_THE_CHECKOUT = '{owner}/{repo}'

export const SMOKE_SETTING_ENV = {
  scratchRepo: 'CONSTRUCT_SMOKE_SCRATCH_REPO',
  remote: 'CONSTRUCT_SMOKE_REMOTE',
  browserLab: 'CONSTRUCT_SMOKE_BROWSER_LAB',
} as const

export const SMOKE_URL_ENV = 'CONSTRUCT_SMOKE_URL'

export const RUNNING_DESCRIPTION = 'the factory is running the consumer smoke on this head'

const STATUSES_PAGE = 100

const STATUS_DESCRIPTION_LIMIT = 140

const LOG_DIRECTORY = 'construct-version-smoke'

const SHORT_HEAD = 12

const NODE_FLAGS = ['--disable-warning=ExperimentalWarning']

export interface VersionSmokeSetting {
  scratchRepo: string
  remote: string
  browserLab: string
  url: string | null
}

export type SettingReading = { kind: 'set', setting: VersionSmokeSetting } | { kind: 'unset', missing: string[] }

export type SmokeStatusPost = (head: string, state: 'pending' | 'error', description: string) => void

export type SmokeStart = (head: string, setting: VersionSmokeSetting) => void

export type VersionSmokeOutcome
  = | { kind: 'carried', head: string, state: string }
    | { kind: 'started', head: string }
    | { kind: 'unread', head: string, why: string }
    | { kind: 'unset', head: string, missing: string[] }
    | { kind: 'not_started', head: string, why: string }

export interface VersionSmokeParts {
  setting: () => SettingReading
  post: SmokeStatusPost
  start: SmokeStart
}

export function smokeSettingOf(env: NodeJS.ProcessEnv): SettingReading {
  const read = Object.fromEntries(Object.entries(SMOKE_SETTING_ENV).map(([key, name]) => [key, env[name]?.trim() ?? '']))
  const missing = Object.entries(SMOKE_SETTING_ENV).filter(([key]) => read[key] === '').map(([, name]) => name)
  if (missing.length > 0)
    return { kind: 'unset', missing }
  const url = env[SMOKE_URL_ENV]?.trim() ?? ''
  return { kind: 'set', setting: { scratchRepo: read.scratchRepo!, remote: read.remote!, browserLab: read.browserLab!, url: url === '' ? null : url } }
}

export function smokeStateOn(statuses: unknown): string | null {
  const entries = Array.isArray(statuses) ? statuses as { context?: unknown, state?: unknown }[] : []
  const latest = entries.find(entry => entry.context === CONSUMER_SMOKE_CONTEXT)
  if (latest === undefined)
    return null
  return typeof latest.state === 'string' ? latest.state : 'unrecognised'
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
    if (carried !== null)
      return { kind: 'carried', head, state: carried }
    const reading = this.parts.setting()
    if (reading.kind === 'unset')
      return { kind: 'unset', head, missing: reading.missing }
    try {
      this.parts.post(head, 'pending', RUNNING_DESCRIPTION)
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

  private postedError(head: string, why: string): void {
    try {
      this.parts.post(head, 'error', why)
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
  kind: 'unset' | 'unread' | 'not_started'
  detail: string
}

export function versionSmokeAlarms(duty: VersionSmoke, heads: readonly VersionHead[], statusesOf: (head: string) => unknown): VersionSmokeAlarm[] {
  return heads.flatMap(({ pr, head }) => {
    const outcome = duty.onHead(head, () => statusesOf(head))
    if (outcome.kind === 'carried' || outcome.kind === 'started')
      return []
    const why = outcome.kind === 'unset' ? `the factory has no smoke setting: ${outcome.missing.join(', ')} unset in the merge node's environment` : outcome.why
    return [{ pr, head, kind: outcome.kind, detail: `the consumer smoke was not started on ${head}, the head of version pull request #${pr}: ${why}` }]
  })
}

export function smokeArgs(head: string, setting: VersionSmokeSetting): string[] {
  return [CONSUMER_SMOKE_SCRIPT, '--head', head, '--repo', REPOSITORY_OF_THE_CHECKOUT, '--scratch-repo', setting.scratchRepo, '--remote', setting.remote, '--browser-lab', setting.browserLab, ...(setting.url === null ? [] : ['--url', setting.url])]
}

export function smokeLogOf(head: string): string {
  return path.join(tmpdir(), LOG_DIRECTORY, `consumer-smoke-${head.slice(0, SHORT_HEAD)}.log`)
}

function detachedStart(cwd: string, env: NodeJS.ProcessEnv): SmokeStart {
  return (head, setting) => {
    const log = smokeLogOf(head)
    mkdirSync(path.dirname(log), { recursive: true })
    const fd = openSync(log, 'a')
    const child = spawn(process.execPath, [...NODE_FLAGS, ...smokeArgs(head, setting)], { cwd, env, detached: true, stdio: ['ignore', fd, fd] })
    child.on('error', () => {})
    child.unref()
    if (child.pid === undefined)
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

export function versionSmokeOnTheMachine(cwd: string, env: NodeJS.ProcessEnv = process.env, port: GhPort = PROCESS_GH_PORT): VersionSmoke {
  return new VersionSmoke({ setting: () => smokeSettingOf(env), post: ghSmokeStatusPost(cwd, port), start: detachedStart(cwd, env) })
}
