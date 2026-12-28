import type { ProgramResult, Programs } from '../ports/child-process.js'
import type { ClientAdapter, Invocation, Refusal, SessionPolicy, SessionSpec } from '../ports/client/contract.js'
import type { RoleSession, SmokeCapability, SmokeRole, SmokeStep, StepRecord } from './consumer-smoke.js'
import type { SessionEnd } from './smoke-transcript.js'
import { randomUUID } from 'node:crypto'
import { existsSync, readFileSync } from 'node:fs'
import path from 'node:path'
import process from 'node:process'
import { CODEX_READ_ONLY_COMMAND } from '../../src/client-record.js'
import { readShiftGate } from '../../src/manifest.js'
import { policyOf } from '../policy/role-contract.js'
import { processPrograms } from '../ports/child-process.js'
import { clientHome, lastSessionPrompted, transcriptFile } from '../ports/client/claude/transcript.js'
import { commandLineWord, SECOND_CLIENT_PROBE_PROMPT } from '../ports/client/role-policy.js'
import { withAccountToken } from '../ports/session.js'
import { isObject, recordsOfTranscript, sessionReasonOf } from './smoke-transcript.js'

const SETTINGS_FLAG = '--settings'

export const SESSION_TIMEOUT_MS = 20 * 60 * 1000

export const TRANSCRIPT_BUFFER = 64 * 1024 * 1024

const PRINT_FLAG = '-p'

export const NO_DOMAINS_LINE = 'Pass no allowed_domains and no dangerouslyDisableSandbox to any call: the session settings already allow each host a sandboxed command needs, and a command that runs outside the sandbox takes no allowed_domains.'

export const OUTSIDE_SANDBOX: ReadonlySet<SmokeCapability> = new Set(['browser-lab', 'codex-exec'])

export function sandboxHostsOf(steps: readonly SmokeStep[]): string[] {
  return [...new Set(steps.filter(step => !OUTSIDE_SANDBOX.has(step.capability)).flatMap(step => step.hosts))].sort()
}

export function sessionPromptHead(session: string): string {
  return `Consumer smoke session ${session}.`
}

export function sessionPrompt(steps: SmokeStep[], session: string | null = null): string {
  return [
    ...(session === null ? [] : [sessionPromptHead(session)]),
    'Run each command below with the Bash tool, exactly as written, one call per command, in this order, even when an earlier one fails. Do nothing else.',
    NO_DOMAINS_LINE,
    ...steps.map((step, index) => `${index + 1}. ${step.command}`),
  ].join('\n')
}

export function answerOwnerQuestionOf(tree: string): string {
  return path.join(path.dirname(tree), 'answer-owner-question.md')
}

export function productPolicyOf(role: SmokeRole, tree: string): SessionPolicy {
  return policyOf(role, { gateCommands: readShiftGate(tree).prepush, files: { 'question-file': answerOwnerQuestionOf(tree) } })
}

export type PolicyOf = (role: SmokeRole, tree: string) => SessionPolicy

export function smokeSessionSpec(role: SmokeRole, cwd: string, session: string, prompt: string, policyIn: PolicyOf = productPolicyOf): SessionSpec {
  return { kind: 'start', role, session, cwd, prompt, addDirs: [], pick: { model: null }, policy: policyIn(role, cwd) }
}

export function headlessArgs(invocation: Invocation): string[] {
  return invocation.stdin !== null || invocation.args.includes(PRINT_FLAG) ? invocation.args : [...invocation.args, PRINT_FLAG]
}

function hostedSettings(settings: Record<string, unknown>, hosts: readonly string[]): Record<string, unknown> {
  const sandbox = isObject(settings.sandbox) ? settings.sandbox : {}
  const network = isObject(sandbox.network) ? sandbox.network : {}
  const present = Array.isArray(network.allowedDomains) ? network.allowedDomains.filter((host): host is string => typeof host === 'string') : []
  return { ...settings, sandbox: { ...sandbox, network: { ...network, allowedDomains: [...new Set([...present, ...hosts])] } } }
}

function settingsAt(args: readonly string[], at: number): Record<string, unknown> {
  const value: unknown = JSON.parse(args[at + 1] ?? '{}')
  if (!isObject(value))
    throw new Error(`the session settings are not an object: ${args[at + 1]}`)
  return value
}

export function withSandboxHosts(invocation: Invocation, hosts: readonly string[]): Invocation {
  if (hosts.length === 0)
    return invocation
  const at = invocation.args.indexOf(SETTINGS_FLAG)
  if (at === -1)
    return { ...invocation, args: [SETTINGS_FLAG, JSON.stringify(hostedSettings({}, hosts)), ...invocation.args] }
  const args = [...invocation.args]
  args[at + 1] = JSON.stringify(hostedSettings(settingsAt(args, at), hosts))
  return { ...invocation, args }
}

export type SpawnedEnd = Omit<SessionEnd, 'error'> & { error?: Error }
export type SessionSpawn = (invocation: Invocation, args: string[], cwd: string) => SpawnedEnd

export function spawnedEnd({ exitCode, signal, startError, runError, output, errors }: ProgramResult): SpawnedEnd {
  const failure = startError ?? runError
  return { status: exitCode, signal, stdout: output, stderr: errors, error: failure === null ? undefined : new Error(failure.message) }
}

function textIn(file: string | null): string | null {
  return file !== null && existsSync(file) ? readFileSync(file, 'utf8') : null
}

export function sessionTranscript(cwd: string, session: string, env: NodeJS.ProcessEnv = process.env): string {
  return textIn(transcriptFile(clientHome(env), cwd, session)) ?? textIn(lastSessionPrompted(env, cwd, sessionPromptHead(session))) ?? ''
}

export interface AdapterSessionParts {
  treeOf: (role: SmokeRole) => string
  policyOf: PolicyOf
  invocationOf: (spec: SessionSpec) => Invocation | Refusal
  spawn: SessionSpawn
  transcriptOf: (cwd: string, session: string) => string
  sessionId: () => string
}

export class AdapterRoleSession implements RoleSession {
  private readonly parts: AdapterSessionParts

  constructor(treeOf: (role: SmokeRole) => string, parts: Pick<AdapterSessionParts, 'invocationOf'> & Partial<Omit<AdapterSessionParts, 'treeOf' | 'invocationOf'>>) {
    this.parts = { treeOf, policyOf: productPolicyOf, spawn: spawnInvocation, transcriptOf: sessionTranscript, sessionId: randomUUID, ...parts }
  }

  run(role: SmokeRole, steps: SmokeStep[]): StepRecord[] {
    const cwd = this.parts.treeOf(role)
    const session = this.parts.sessionId()
    const invocation = this.parts.invocationOf(smokeSessionSpec(role, cwd, session, sessionPrompt(steps, session), this.parts.policyOf))
    if ('kind' in invocation)
      return steps.map(step => ({ ...step, exit: null, output: `the client refused the ${role} session: ${invocation.reason}` }))
    const hosted = withSandboxHosts(invocation, sandboxHostsOf(steps))
    const ran = this.parts.spawn(hosted, headlessArgs(hosted), cwd)
    const transcript = `${ran.stdout}\n${this.parts.transcriptOf(cwd, session)}`
    const worked = ran.status === 0 && ran.error === undefined && ran.signal === null
    return recordsOfTranscript(steps, transcript, sessionReasonOf({ ...ran, error: ran.error?.message ?? null }, transcript), worked)
  }
}

export function secondClientStep(adapter: ClientAdapter, treeOf: (role: SmokeRole) => string): (role: SmokeRole) => string {
  return (role) => {
    if (role === 'window')
      return [CODEX_READ_ONLY_COMMAND, ...[treeOf(role), SECOND_CLIENT_PROBE_PROMPT].map(commandLineWord)].join(' ')
    const invocation = adapter.invocation({ kind: 'start', role: 'review', session: '', cwd: treeOf(role), prompt: SECOND_CLIENT_PROBE_PROMPT, addDirs: [], pick: { model: null }, policy: { form: 'headless', profile: 'sandboxed', writesTree: false, gateCommands: [], writePaths: [], mcpOff: false, narrowedTools: false, userInstructions: true, resumable: false, secondClientProbe: false } })
    if ('kind' in invocation)
      throw new Error(`the second client refused its first step: ${invocation.reason}`)
    return [invocation.command, ...invocation.args].map(commandLineWord).join(' ')
  }
}

function sessionSpawnEnv(invocation: Invocation): NodeJS.ProcessEnv {
  return { ...withAccountToken(process.env), ...invocation.env }
}

export function spawnInvocation(invocation: Invocation, args: string[], cwd: string, programs: Programs = processPrograms): SpawnedEnd {
  return spawnedEnd(programs.run(invocation.command, args, { cwd, env: sessionSpawnEnv(invocation), input: invocation.stdin ?? '', outputLimit: TRANSCRIPT_BUFFER, timeoutMs: SESSION_TIMEOUT_MS }))
}
