import type { ProgramResult, Programs } from '../ports/child-process.js'
import type { ClientAdapter, Invocation, Refusal, SessionPolicy, SessionSpec } from '../ports/client/contract.js'
import type { GhPort } from '../ports/gh.js'
import { randomUUID } from 'node:crypto'
import { existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import process from 'node:process'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'
import { CODEX_READ_ONLY_COMMAND } from '../../src/client-record.js'
import { readShiftGate } from '../../src/manifest.js'
import { busDirOf, defaultBusPath } from '../core/bus-path.js'
import { policyOf } from '../policy/role-contract.js'
import { processPrograms } from '../ports/child-process.js'
import { claudeAdapterWith, clientConfigFile } from '../ports/client/claude/adapter.js'
import { clientHome, lastSessionPrompted, transcriptFile } from '../ports/client/claude/transcript.js'
import { codexAdapter } from '../ports/client/codex/adapter.js'
import { commandLineWord, SECOND_CLIENT_PROBE_PROMPT } from '../ports/client/role-policy.js'
import { PROCESS_GH_PORT } from '../ports/gh.js'
import { withAccountToken } from '../ports/session.js'
import { settingsFlag, shiftSettings } from '../ports/shift-settings.js'
import { killedAgainLine, lifecycleEnd, repairedStep, shellWord } from '../ports/tree-publish.js'
import { SMOKE_STATUS_CONTEXT } from './version-pr-guard.js'

export const SMOKE_ROLES = ['launch', 'answer', 'review', 'window'] as const

export type SmokeRole = typeof SMOKE_ROLES[number]

export const CLAIMED_CAPABILITIES = ['browser-lab', 'codex-exec', 'gh-read', 'git-commit'] as const

export const CARD_SESSION_CAPABILITIES = ['git-push', 'pull-request'] as const

export type SmokeCapability = typeof CLAIMED_CAPABILITIES[number] | typeof CARD_SESSION_CAPABILITIES[number]

export const CARD_SESSION_ROLE: SmokeRole = 'launch'

export const STATUS_DESCRIPTION_LIMIT = 140

const SHORT_HEAD = 12

const RUN_ID_LENGTH = 8

const SETTINGS_FLAG = '--settings'

const DEFAULT_BRANCH = 'main'

const SESSION_TIMEOUT_MS = 20 * 60 * 1000

const TRANSCRIPT_BUFFER = 64 * 1024 * 1024

const SHOT_DIRECTORY = 'smoke-shots'

const PRINT_FLAG = '-p'

const NEVER_RAN = 'the session never ran this command'

export const READING_DEFECT = 'the session worked and the smoke found no transcript of it to read: a defect of the smoke\'s reading, the step\'s outcome is unknown'

const MISSING_TOOL_EXIT = 127

const GIT_REFUSAL = /^(?:error|fatal):.*/m

const SECOND_CLIENT_HOSTS = ['api.openai.com', 'auth.openai.com', 'chatgpt.com', 'ab.chatgpt.com']

const SCP_REMOTE = /^[^@/]+@([^:/]+):/

export const NO_DOMAINS_LINE = 'Pass no allowed_domains and no dangerouslyDisableSandbox to any call: the session settings already allow each host a sandboxed command needs, and a command that runs outside the sandbox takes no allowed_domains.'

export interface SmokeSetting {
  head: string
  run: string
  browserLab: string
  url: string
  remote: string
  ghRepo: string
  secondClient: (role: SmokeRole) => string
}

export interface SmokeStep {
  role: SmokeRole
  capability: SmokeCapability
  command: string
  hosts: readonly string[]
}

export interface StepRecord extends SmokeStep {
  exit: number | null
  output: string
}

export interface SmokeVerdict {
  passed: boolean
  lines: string[]
}

export interface SmokeRun {
  head: string
  records: StepRecord[]
  verdict: SmokeVerdict
}

export interface SmokeStatus {
  state: 'success' | 'failure' | 'error'
  context: string
  description: string
}

export interface RoleSession {
  run: (role: SmokeRole, steps: SmokeStep[]) => StepRecord[]
}

function shortHead(head: string): string {
  return head.slice(0, SHORT_HEAD)
}

export function smokeRunId(): string {
  return randomUUID().slice(0, RUN_ID_LENGTH)
}

export function cardBranchOf(head: string, run: string, role: SmokeRole): string {
  return `smoke/${shortHead(head)}/${run}/${role}`
}

export function baseBranchOf(head: string, run: string): string {
  return `smoke/${shortHead(head)}/${run}/base`
}

function remoteHostOf(remote: string): string {
  const scp = SCP_REMOTE.exec(remote)?.[1]
  if (scp !== undefined)
    return scp
  try {
    return new URL(remote).hostname
  }
  catch {
    return ''
  }
}

function apiHostsOf(remote: string): string[] {
  const host = remoteHostOf(remote)
  return host.length === 0 ? [] : [`api.${host}`]
}

const FIRST_STEP: Record<SmokeCapability, (role: SmokeRole, setting: SmokeSetting) => string> = {
  'browser-lab': (role, setting) => `node ${setting.browserLab} page ${setting.url} --shot ${SHOT_DIRECTORY}/${role}.png`,
  'codex-exec': (role, setting) => setting.secondClient(role),
  'gh-read': (_, setting) => `gh repo view ${setting.ghRepo} --json name`,
  'git-commit': role => `git commit --allow-empty -m 'consumer smoke: ${role}'`,
  'git-push': (role, setting) => `git push origin ${cardBranchOf(setting.head, setting.run, role)}`,
  'pull-request': (role, setting) => `gh pr create --repo ${setting.ghRepo} --base ${baseBranchOf(setting.head, setting.run)} --head ${cardBranchOf(setting.head, setting.run, role)} --title 'consumer smoke ${shortHead(setting.head)} ${setting.run}' --body 'consumer smoke: the card session commits and opens a pull request'`,
}

const CAPABILITY_HOSTS: Record<SmokeCapability, (setting: SmokeSetting) => readonly string[]> = {
  'browser-lab': setting => [new URL(setting.url).hostname],
  'codex-exec': () => SECOND_CLIENT_HOSTS,
  'gh-read': setting => apiHostsOf(setting.remote),
  'git-commit': () => [],
  'git-push': setting => [remoteHostOf(setting.remote)].filter(host => host.length > 0),
  'pull-request': setting => apiHostsOf(setting.remote),
}

export const OUTSIDE_SANDBOX: ReadonlySet<SmokeCapability> = new Set(['browser-lab', 'codex-exec'])

export function sandboxHostsOf(steps: readonly SmokeStep[]): string[] {
  return [...new Set(steps.filter(step => !OUTSIDE_SANDBOX.has(step.capability)).flatMap(step => step.hosts))].sort()
}

function capabilitiesOf(role: SmokeRole): SmokeCapability[] {
  return role === CARD_SESSION_ROLE ? [...CLAIMED_CAPABILITIES, ...CARD_SESSION_CAPABILITIES] : [...CLAIMED_CAPABILITIES]
}

export function smokePlan(setting: SmokeSetting): SmokeStep[] {
  if (!path.isAbsolute(setting.browserLab))
    throw new Error(`browser-lab must be the installed absolute path, not ${setting.browserLab}`)
  return SMOKE_ROLES.flatMap(role => capabilitiesOf(role).map(capability => ({ role, capability, command: FIRST_STEP[capability](role, setting), hosts: CAPABILITY_HOSTS[capability](setting) })))
}

function firstLine(output: string): string {
  return output.split('\n').map(line => line.trim()).find(line => line.length > 0) ?? 'no output'
}

function gitRefusalOf(output: string): string | null {
  return GIT_REFUSAL.exec(output)?.[0].trim() ?? null
}

function outcomeOf(record: StepRecord): string {
  if (record.exit !== null)
    return `exited ${record.exit}`
  if (record.output.startsWith(READING_DEFECT))
    return 'was not read'
  return gitRefusalOf(record.output) === null ? 'did not run' : 'was refused by git'
}

function environmentCauseOf(record: StepRecord): string | null {
  if (record.exit === MISSING_TOOL_EXIT)
    return `tool missing (exit ${MISSING_TOOL_EXIT})`
  if (record.exit !== null)
    return null
  if (record.output.startsWith(NEVER_RAN))
    return 'never ran'
  return record.output.startsWith(READING_DEFECT) ? 'record not read' : null
}

function environmentRedOf(failed: readonly StepRecord[]): string | null {
  const capabilitiesByCause = new Map<string, Set<SmokeCapability>>()
  for (const record of failed) {
    const cause = environmentCauseOf(record)
    if (cause === null)
      return null
    capabilitiesByCause.set(cause, (capabilitiesByCause.get(cause) ?? new Set()).add(record.capability))
  }
  if (capabilitiesByCause.size === 0)
    return null
  return `environment: ${[...capabilitiesByCause].map(([cause, capabilities]) => `${[...capabilities].join(', ')} ${cause}`).join('; ')}`
}

function failedRecords(records: readonly StepRecord[]): StepRecord[] {
  return records.filter(record => record.exit !== 0)
}

export function smokeVerdict(records: StepRecord[]): SmokeVerdict {
  const failed = failedRecords(records)
  if (failed.length === 0)
    return { passed: true, lines: [`consumer smoke green: ${records.length} steps across ${SMOKE_ROLES.join(', ')} exited 0.`] }
  return {
    passed: false,
    lines: [
      `consumer smoke red: ${failed.length} of ${records.length} steps failed; each line names the role and the capability to fix.`,
      ...failed.map(record => `  ${record.role}: ${record.capability} ${outcomeOf(record)} — ${gitRefusalOf(record.output) ?? firstLine(record.output)} (${record.command})`),
    ],
  }
}

function recordOf(step: SmokeStep, records: StepRecord[]): StepRecord {
  return records.find(record => record.role === step.role && record.capability === step.capability) ?? { ...step, exit: null, output: 'the session returned no record of this step' }
}

export function runSmoke(head: string, plan: SmokeStep[], session: RoleSession): SmokeRun {
  const records = SMOKE_ROLES.flatMap((role) => {
    const steps = plan.filter(step => step.role === role)
    if (steps.length === 0)
      return []
    const returned = session.run(role, steps)
    return steps.map(step => recordOf(step, returned))
  })
  return { head, records, verdict: smokeVerdict(records) }
}

function statusOf(state: SmokeStatus['state'], description: string): SmokeStatus {
  return { state, context: SMOKE_STATUS_CONTEXT, description: description.slice(0, STATUS_DESCRIPTION_LIMIT) }
}

export function smokeStatus(run: SmokeRun): SmokeStatus {
  const failed = failedRecords(run.records)
  if (failed.length === 0 && run.records.length > 0)
    return statusOf('success', `${run.records.length} steps green in ${SMOKE_ROLES.join(', ')}`)
  const environmentRed = environmentRedOf(failed)
  if (environmentRed !== null)
    return statusOf('error', environmentRed)
  return statusOf('failure', `red: ${failed.map(record => `${record.role} ${record.capability}`).join(', ') || 'no step ran'}`)
}

interface ToolCall {
  id: string
  command: string
}

interface ToolResult {
  text: string
  isError: boolean
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function contentOf(message: unknown): unknown[] {
  return isObject(message) && isObject(message.message) && Array.isArray(message.message.content) ? message.message.content : []
}

function textOf(content: unknown): string {
  if (typeof content === 'string')
    return content
  if (Array.isArray(content))
    return content.map(part => isObject(part) && typeof part.text === 'string' ? part.text : '').join('\n')
  return ''
}

function parsedLines(transcript: string): unknown[] {
  return transcript.split('\n').flatMap((line) => {
    try {
      return [JSON.parse(line) as unknown]
    }
    catch {
      return []
    }
  })
}

function toolCallsOf(events: unknown[]): ToolCall[] {
  return events.flatMap(contentOf).flatMap((part) => {
    if (!isObject(part) || part.type !== 'tool_use' || part.name !== 'Bash' || typeof part.id !== 'string' || !isObject(part.input) || typeof part.input.command !== 'string')
      return []
    return [{ id: part.id, command: part.input.command.trim() }]
  })
}

function toolResultsOf(events: unknown[]): Map<string, ToolResult> {
  const results = new Map<string, ToolResult>()
  for (const part of events.flatMap(contentOf)) {
    if (isObject(part) && part.type === 'tool_result' && typeof part.tool_use_id === 'string')
      results.set(part.tool_use_id, { text: textOf(part.content), isError: part.is_error === true })
  }
  return results
}

const EXIT_CODE = /Exit code (\d+)/

function exitOf(result: ToolResult): number | null {
  if (!result.isError)
    return gitRefusalOf(result.text) === null ? 0 : null
  const code = EXIT_CODE.exec(result.text)?.[1]
  return code === undefined ? null : Number(code)
}

export interface SessionEnd {
  status: number | null
  signal: string | null
  error: string | null
  stdout: string
  stderr: string
}

function resultEventsOf(events: unknown[]): Record<string, unknown>[] {
  return events.filter((event): event is Record<string, unknown> => isObject(event) && event.type === 'result')
}

function deniedToolsOf(results: Record<string, unknown>[]): string[] {
  const denied = results.flatMap(result => Array.isArray(result.permission_denials) ? result.permission_denials : [])
  return [...new Set(denied.flatMap(denial => isObject(denial) && typeof denial.tool_name === 'string' ? [denial.tool_name] : []))]
}

function saidOf(results: Record<string, unknown>[], end: SessionEnd): string {
  const said = results.map(result => result.result).find(text => typeof text === 'string' && text.trim().length > 0)
  return typeof said === 'string' ? said : end.stderr.trim() || end.stdout
}

export function sessionReasonOf(end: SessionEnd, transcript: string): string {
  if (end.error !== null)
    return `the session did not start: ${end.error}`
  if (end.signal !== null)
    return `the session was stopped by ${end.signal}`
  const results = resultEventsOf(parsedLines(transcript))
  const denied = deniedToolsOf(results)
  if (denied.length > 0)
    return `the session was refused ${denied.join(', ')}`
  const said = firstLine(saidOf(results, end))
  return end.status === 0 ? `the session ended saying: ${said}` : `the session exited ${end.status ?? 'without a code'}: ${said}`
}

function unreadOutput(sessionReason: string | null, sessionWorked: boolean, anyEvent: boolean): string {
  const head = sessionWorked && !anyEvent ? READING_DEFECT : NEVER_RAN
  return sessionReason === null ? head : `${head} — ${sessionReason}`
}

export function recordsOfTranscript(steps: SmokeStep[], transcript: string, sessionReason: string | null = null, sessionWorked = false): StepRecord[] {
  const events = parsedLines(transcript)
  const calls = toolCallsOf(events)
  const results = toolResultsOf(events)
  return steps.map((step) => {
    const call = calls.find(candidate => candidate.command === step.command.trim())
    if (call === undefined)
      return { ...step, exit: null, output: unreadOutput(sessionReason, sessionWorked, events.length > 0) }
    const result = results.get(call.id)
    if (result === undefined)
      return { ...step, exit: null, output: 'the session ran this command and recorded no result' }
    return { ...step, exit: exitOf(result), output: result.text }
  })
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

function spawnedEnd({ exitCode, signal, startError, runError, output, errors }: ProgramResult): SpawnedEnd {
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

const EXPLICIT_REPOSITORY = /^[\w.-]+\/[\w.-]+$/

interface PostFailure { reason: string, answer: string }

function postOnce(repo: string, head: string, status: SmokeStatus, port: GhPort): PostFailure | null {
  const posted = port.call(['api', '--method', 'POST', `repos/${repo}/statuses/${head}`, '-f', `state=${status.state}`, '-f', `context=${status.context}`, '-f', `description=${status.description.slice(0, STATUS_DESCRIPTION_LIMIT)}`])
  return posted.kind === 'failed' ? { reason: posted.reason, answer: posted.stderr.trim() || posted.reason } : null
}

export function postSmokeStatus(repo: string, head: string, status: SmokeStatus, port: GhPort = PROCESS_GH_PORT): void {
  if (!EXPLICIT_REPOSITORY.test(repo))
    throw new Error(`the consumer smoke posts only to an explicit owner/name repository, not ${repo}`)
  const failure = postOnce(repo, head, status, port)
  if (failure === null)
    return
  if (status.state !== 'failure')
    postOnce(repo, head, { state: 'failure', context: status.context, description: `the ${status.state} status was not posted: ${failure.answer}` }, port)
  throw new Error(`the consumer smoke status was not posted on ${head}: ${failure.reason}`)
}

export type ConsumerShell = (command: string, args: string[], cwd: string) => string

export function spawnShell(command: string, args: string[], cwd: string, programs: Programs = processPrograms): string {
  const { end: ran, killedAgain } = repairedStep([command, ...args].map(shellWord).join(' '), cwd, () => lifecycleEnd(spawnedEnd(programs.run(command, args, { cwd, outputLimit: TRANSCRIPT_BUFFER, timeoutMs: SESSION_TIMEOUT_MS }))))
  if (ran.status !== 0)
    throw new Error(`${command} ${args.join(' ')} failed in ${cwd} (exit ${ran.status ?? ran.signal}): ${ran.stderr || ran.stdout || String(ran.error)}${killedAgainLine(killedAgain)}`)
  return ran.stdout
}

export interface ConsumerOptions {
  root: string
  remote: string
  construct: string
  preset: string
}

function basePushes(head: string, run: string, remoteHeads: string): string[] {
  const base = `HEAD:refs/heads/${baseBranchOf(head, run)}`
  return remoteHeads.trim().length === 0 ? [`HEAD:refs/heads/${DEFAULT_BRANCH}`, base] : [base]
}

function consumerOf(root: string): string {
  return path.join(root, 'consumer')
}

function roleTreeOf(root: string, role: SmokeRole): string {
  return path.join(root, 'trees', role)
}

export function prepareConsumer(head: string, run: string, options: ConsumerOptions, shell: ConsumerShell = spawnShell): (role: SmokeRole) => string {
  const repo = consumerOf(options.root)
  shell(process.execPath, [options.construct, 'init', '--yes', '--preset', options.preset, '--dir', repo], options.root)
  if (!existsSync(path.join(repo, '.git')))
    shell('git', ['init', '-b', DEFAULT_BRANCH], repo)
  shell('git', ['add', '-A'], repo)
  shell('git', ['commit', '-m', `consumer smoke base for ${shortHead(head)} ${run}`], repo)
  shell('git', ['remote', 'add', 'origin', options.remote], repo)
  for (const ref of basePushes(head, run, shell('git', ['ls-remote', '--heads', 'origin'], repo)))
    shell('git', ['push', 'origin', ref], repo)
  const treeOf = (role: SmokeRole): string => roleTreeOf(options.root, role)
  for (const role of SMOKE_ROLES) {
    shell('git', ['worktree', 'add', '-b', cardBranchOf(head, run, role), treeOf(role), 'HEAD'], repo)
    mkdirSync(path.join(treeOf(role), SHOT_DIRECTORY), { recursive: true })
  }
  return treeOf
}

export interface ConsumerSmokeOptions {
  head: string
  scratchRepo: string
  remote: string
  browserLab: string
  url: string
  checkout: string
  preset: string
  out: string | null
}

const PREFIX_DIRECTORY = 'prefix'

const PACK_DIRECTORY = 'pack'

const TARBALL = /\.tgz$/

export const NATIVE_INSTALL_SCRIPTS = '--allow-scripts=node-pty'

export const PACKAGE_BIN = 'construct'

export function constructBinOf(prefix: string): string {
  return path.join(prefix, 'bin', PACKAGE_BIN)
}

export function packedTarballOf(packs: string): string {
  const tarballs = readdirSync(packs).filter(name => TARBALL.test(name))
  if (tarballs.length !== 1)
    throw new Error(`the pack of the checkout left ${tarballs.length} tarballs in ${packs}, not one: ${tarballs.join(', ') || 'none'}`)
  return path.join(packs, tarballs[0]!)
}

export function installFromTarball(checkout: string, root: string, shell: ConsumerShell = spawnShell): string {
  const packs = path.join(root, PACK_DIRECTORY)
  const prefix = path.join(root, PREFIX_DIRECTORY)
  mkdirSync(packs, { recursive: true })
  mkdirSync(prefix, { recursive: true })
  shell('pnpm', ['pack', '--pack-destination', packs], checkout)
  shell('npm', ['i', '-g', '--prefix', prefix, packedTarballOf(packs), NATIVE_INSTALL_SCRIPTS], root)
  const bin = constructBinOf(prefix)
  if (!existsSync(bin))
    throw new Error(`the package installed from the tarball of ${checkout} into ${prefix} holds no ${PACKAGE_BIN} bin at ${bin}`)
  return bin
}

export interface ConsumerSmokeParts {
  install: (checkout: string, root: string) => string
  prepare: (head: string, run: string, options: ConsumerOptions) => (role: SmokeRole) => string
  sessionOf: (treeOf: (role: SmokeRole) => string) => RoleSession
  secondClientOf: (treeOf: (role: SmokeRole) => string) => (role: SmokeRole) => string
  root: () => string
}

export const SMOKE_ROOTS_DIRECTORY = 'smoke'

export const SMOKE_ROOT_DIRECTORY = 'consumer-smoke'

export function smokeRootsOf(busPath: string): string {
  return path.join(busDirOf(busPath), SMOKE_ROOTS_DIRECTORY)
}

export function smokeRootBeside(busPath: string): string {
  const root = path.join(smokeRootsOf(busPath), SMOKE_ROOT_DIRECTORY)
  rmSync(root, { recursive: true, force: true })
  mkdirSync(root, { recursive: true })
  return root
}

export function smokeSessionPaths(root: string): string[] {
  return [consumerOf(root), ...SMOKE_ROLES.map(role => roleTreeOf(root, role))]
}

const TRUST_KEY = 'hasTrustDialogAccepted'

function untrusted(projects: Record<string, unknown>, paths: readonly string[]): string[] {
  return paths.filter((place) => {
    const project = projects[place]
    return !isObject(project) || project[TRUST_KEY] !== true
  })
}

export function recordSmokeTrust(paths: readonly string[], configFile: string): string[] {
  const config: unknown = existsSync(configFile) ? JSON.parse(readFileSync(configFile, 'utf8')) : {}
  if (!isObject(config))
    throw new Error(`${configFile} is not a JSON object; the smoke records no trust in it`)
  const projects = isObject(config.projects) ? config.projects : {}
  const missing = untrusted(projects, paths)
  if (missing.length === 0)
    return []
  const trusted = Object.fromEntries(missing.map(place => [place, { ...(isObject(projects[place]) ? projects[place] : {}), [TRUST_KEY]: true }]))
  const staged = `${configFile}.${smokeRunId()}.tmp`
  writeFileSync(staged, `${JSON.stringify({ ...config, projects: { ...projects, ...trusted } }, null, 2)}\n`)
  renameSync(staged, configFile)
  return missing
}

function trustedSmokeRoot(busPath: string, env: NodeJS.ProcessEnv): string {
  const root = smokeRootBeside(busPath)
  recordSmokeTrust(smokeSessionPaths(root), clientConfigFile(env))
  return root
}

function sessionSpawnEnv(invocation: Invocation): NodeJS.ProcessEnv {
  return { ...withAccountToken(process.env), ...invocation.env }
}

export function spawnInvocation(invocation: Invocation, args: string[], cwd: string, programs: Programs = processPrograms): SpawnedEnd {
  return spawnedEnd(programs.run(invocation.command, args, { cwd, env: sessionSpawnEnv(invocation), input: invocation.stdin ?? '', outputLimit: TRANSCRIPT_BUFFER, timeoutMs: SESSION_TIMEOUT_MS }))
}

export const MACHINE_SMOKE_PARTS: ConsumerSmokeParts = {
  install: (checkout, root) => installFromTarball(checkout, root),
  prepare: (head, run, options) => prepareConsumer(head, run, options),
  sessionOf: (treeOf) => {
    const claude = claudeAdapterWith({ shiftSettings, settingsFlag })
    return new AdapterRoleSession(treeOf, { invocationOf: spec => claude.invocation(spec) })
  },
  secondClientOf: treeOf => secondClientStep(codexAdapter, treeOf),
  root: () => trustedSmokeRoot(defaultBusPath(), process.env),
}

export interface ConsumerSmokeResult {
  smoke: SmokeRun
  out: string
}

export function defaultSmokeRecord(root: string): string {
  return path.join(tmpdir(), `${path.basename(root)}.json`)
}

function smokeInRoot(options: ConsumerSmokeOptions, parts: ConsumerSmokeParts, root: string): ConsumerSmokeResult {
  const { head, remote } = options
  const run = smokeRunId()
  const construct = parts.install(options.checkout, root)
  const treeOf = parts.prepare(head, run, { root, remote, construct, preset: options.preset })
  const plan = smokePlan({ head, run, browserLab: options.browserLab, url: options.url, remote, ghRepo: options.scratchRepo, secondClient: parts.secondClientOf(treeOf) })
  const smoke = runSmoke(head, plan, parts.sessionOf(treeOf))
  const out = options.out ?? defaultSmokeRecord(root)
  writeFileSync(out, `${JSON.stringify(smoke, null, 2)}\n`)
  return { smoke, out }
}

export function consumerSmoke(options: ConsumerSmokeOptions, parts: ConsumerSmokeParts = MACHINE_SMOKE_PARTS): ConsumerSmokeResult {
  const root = parts.root()
  try {
    return smokeInRoot(options, parts, root)
  }
  finally {
    rmSync(root, { recursive: true, force: true })
  }
}

export function smokeErrorStatus(error: unknown): SmokeStatus {
  const why = error instanceof Error ? error.message : String(error)
  return statusOf('error', `the smoke did not finish: ${why}`)
}

export function smokeAndPost(options: ConsumerSmokeOptions, repo: string | null, parts: ConsumerSmokeParts = MACHINE_SMOKE_PARTS, port: GhPort = PROCESS_GH_PORT): ConsumerSmokeResult {
  let result: ConsumerSmokeResult
  try {
    result = consumerSmoke(options, parts)
  }
  catch (error) {
    if (repo !== null)
      postSmokeStatus(repo, options.head, smokeErrorStatus(error), port)
    throw error
  }
  if (repo !== null)
    postSmokeStatus(repo, options.head, smokeStatus(result.smoke), port)
  return result
}

const PACKAGE_MANIFEST = 'package.json'

const SCRIPT_CHECKOUT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..')

export function packedCheckoutOf(checkout: string | undefined, here: string = SCRIPT_CHECKOUT): string {
  const root = path.resolve(here, checkout ?? '.')
  if (!existsSync(path.join(root, PACKAGE_MANIFEST)))
    throw new Error(`the consumer smoke certifies the package packed from a checkout, and ${root} holds no ${PACKAGE_MANIFEST} to pack`)
  return root
}

export interface ConsumerSmokeArgs {
  options: ConsumerSmokeOptions
  repo: string | null
}

export function consumerSmokeArgsOf(args: string[], checkout: string = SCRIPT_CHECKOUT): ConsumerSmokeArgs {
  const { values } = parseArgs({
    args,
    options: {
      'head': { type: 'string' },
      'repo': { type: 'string' },
      'scratch-repo': { type: 'string' },
      'remote': { type: 'string' },
      'browser-lab': { type: 'string' },
      'url': { type: 'string', default: 'https://example.com' },
      'checkout': { type: 'string' },
      'preset': { type: 'string', default: 'node-backend' },
      'out': { type: 'string' },
      'no-status': { type: 'boolean', default: false },
    },
  })
  const { head, repo, remote } = values
  const scratchRepo = values['scratch-repo']
  const browserLab = values['browser-lab']
  if (head === undefined || repo === undefined || scratchRepo === undefined || remote === undefined || browserLab === undefined)
    throw new Error('usage: consumer-smoke --head <version PR head sha> --repo <owner/name> --scratch-repo <owner/name> --remote <scratch git url> --browser-lab <installed absolute path> [--url <page>] [--checkout <the checkout whose packed tarball is installed>] [--out <file>] [--no-status]')
  const options: ConsumerSmokeOptions = { head, scratchRepo, remote, browserLab, url: values.url, checkout: packedCheckoutOf(values.checkout, checkout), preset: values.preset, out: values.out ?? null }
  return { options, repo: values['no-status'] ? null : repo }
}

function main(): void {
  const { options, repo } = consumerSmokeArgsOf(process.argv.slice(2))
  const { smoke, out } = smokeAndPost(options, repo)
  const write = smoke.verdict.passed ? console.log : console.error
  write([...smoke.verdict.lines, `record: ${out}`].join('\n'))
  process.exitCode = smoke.verdict.passed ? 0 : 1
}

if (process.argv[1] !== undefined && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url))
  main()
