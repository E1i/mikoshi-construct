import type { ListenOptions } from 'node:net'
import type { Refusal } from './sandbox-refusals.js'
import type { TestOutcome } from './vitest-report.js'
import { mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { createServer } from 'node:net'
import os from 'node:os'
import path from 'node:path'
import process from 'node:process'
import { processPrograms } from '../ports/child-process.js'
import { OsProcessTable, TECHNOLOGY_WORDS } from '../ports/process-table.js'
import { lineCiJudges, REFUSALS } from './sandbox-refusals.js'
import { testKey } from './vitest-report.js'

export interface SandboxFailing { file: string, test: string, refused: Refusal }

export const SANDBOX_FAILING_LIST = path.join(import.meta.dirname, 'sandbox-failing.jsonl')

export function parseSandboxFailing(text: string): SandboxFailing[] {
  return text.split('\n').filter(line => line !== '').map((line, index) => {
    const entry = JSON.parse(line) as Partial<SandboxFailing>
    if (typeof entry.file !== 'string' || typeof entry.test !== 'string' || typeof entry.refused !== 'string' || !(entry.refused in REFUSALS))
      throw new Error(`sandbox-failing.jsonl line ${index + 1} names no file, test and known refusal: ${line}`)
    return { file: entry.file, test: entry.test, refused: entry.refused as Refusal }
  })
}

export const SANDBOX_FAILING: readonly SandboxFailing[] = parseSandboxFailing(readFileSync(SANDBOX_FAILING_LIST, 'utf8'))

const [, PROCESS_LISTING] = TECHNOLOGY_WORDS

export const CAPABILITIES = ['net-listen', PROCESS_LISTING, 'miko-session', 'sandbox-exec', 'bwrap', 'unix-socket'] as const

export type Capability = typeof CAPABILITIES[number]

export type CapabilityProbes = Record<Capability, () => Promise<boolean>>

const DECLARED = /\[needs ([a-z-]+)\]/g

export function declaredCapabilities(testName: string): Capability[] {
  const named = [...testName.matchAll(DECLARED)].map(match => match[1]!)
  return CAPABILITIES.filter(capability => named.includes(capability))
}

async function listensOn(place: ListenOptions): Promise<boolean> {
  return new Promise((resolve) => {
    const server = createServer()
    server.once('error', () => resolve(false))
    server.listen(place, () => server.close(() => resolve(true)))
  })
}

async function listens(): Promise<boolean> {
  return listensOn({ port: 0, host: '127.0.0.1' })
}

async function listensOnASocket(): Promise<boolean> {
  const folder = mkdtempSync(path.join(os.tmpdir(), 'cap-'))
  try {
    return await listensOn({ path: path.join(folder, 's') })
  }
  finally {
    rmSync(folder, { recursive: true, force: true })
  }
}

async function readsProcesses(): Promise<boolean> {
  return new OsProcessTable().snapshot().readable
}

async function writesSessionHome(): Promise<boolean> {
  try {
    const home = path.join(os.homedir(), '.construct')
    mkdirSync(home, { recursive: true })
    rmSync(mkdtempSync(path.join(home, 'capability-')), { recursive: true, force: true })
    return true
  }
  catch {
    return false
  }
}

async function startsASandbox(): Promise<boolean> {
  return processPrograms.run('/usr/bin/sandbox-exec', ['-p', '(version 1)(allow default)', '/usr/bin/true']).exitCode === 0
}

async function startsBubblewrap(): Promise<boolean> {
  return processPrograms.run('bwrap', ['--unshare-all', '--unshare-user', '--ro-bind', '/', '/', '--', process.execPath, '--version']).exitCode === 0
}

export const SANDBOX_PROBES: CapabilityProbes = { 'net-listen': listens, [PROCESS_LISTING]: readsProcesses, 'miko-session': writesSessionHome, 'sandbox-exec': startsASandbox, 'bwrap': startsBubblewrap, 'unix-socket': listensOnASocket }

export async function probeCapabilities(probes: CapabilityProbes = SANDBOX_PROBES): Promise<ReadonlySet<Capability>> {
  const found = await Promise.all(CAPABILITIES.map(async capability => [capability, await probes[capability]().catch(() => false)] as const))
  return new Set(found.filter(([, available]) => available).map(([capability]) => capability))
}

export interface NormFailure { key: string, missing: Capability[] }

export interface SandboxReading { norm: NormFailure[], real: string[] }

export function sandboxNorm(failed: readonly string[], available: ReadonlySet<Capability>): SandboxReading {
  const norm: NormFailure[] = []
  const real: string[] = []
  for (const key of failed) {
    const missing = declaredCapabilities(key).filter(capability => !available.has(capability))
    if (missing.length === 0)
      real.push(key)
    else
      norm.push({ key, missing })
  }
  return { norm, real }
}

export function normLine({ key, missing }: NormFailure): string {
  return `sandbox norm: no ${missing.join(', ')} — ${key}`
}

export interface ChangeReach {
  reaches: (file: string) => boolean
  witnesses: readonly string[]
  overloaded: boolean
}

export interface OutsideFailure { key: string, line: string }

export interface OutsideReading { outside: OutsideFailure[], real: string[] }

const FAILED_ASSERTION = /^AssertionError\b/
const TEST_TIMEOUT = /^(?:Error: )?(Test timed out in \d+ ?ms)/

function lineOutsideTheChange(message: string, overloaded: boolean): string | null {
  if (FAILED_ASSERTION.test(message))
    return null
  const timeout = overloaded ? TEST_TIMEOUT.exec(message)?.[1] : undefined
  return timeout ?? lineCiJudges(message)
}

function isGreen(file: string, outcomes: readonly TestOutcome[]): boolean {
  const own = outcomes.filter(outcome => outcome.file === file)
  return own.length > 0 && own.every(outcome => outcome.state === 'passed')
}

export function outsideTheChange(failed: readonly string[], outcomes: readonly TestOutcome[], change: ChangeReach): OutsideReading {
  if (change.witnesses.length === 0 || !change.witnesses.every(witness => isGreen(witness, outcomes)))
    return { outside: [], real: [...failed] }
  const outside: OutsideFailure[] = []
  const real: string[] = []
  for (const key of failed) {
    const reds = outcomes.filter(outcome => outcome.state === 'failed' && testKey(outcome.file, outcome.name) === key)
    const lines = reds.flatMap(red => red.messages.map(message => lineOutsideTheChange(message, change.overloaded)))
    const [line] = lines
    if (line === undefined || line === null || lines.includes(null) || reds.some(red => change.reaches(red.file)))
      real.push(key)
    else
      outside.push({ key, line })
  }
  return { outside, real }
}

export function outsideLine({ key, line }: OutsideFailure): string {
  return `outside the change: ${key} — ${line}; CI judges`
}
