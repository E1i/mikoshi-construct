import type { ClientAdapter, ClientGuarantees, ClientTranscripts, Confinement, Effort, Invocation, Measured, MeasurePlace, ModelAsk, ModelPick, Refusal, RoleTextName, SessionMeasures, SessionPlace, SessionPolicy, SessionReading, SessionServer, SessionSpec } from '../contract.js'
import type { RawEntry } from './stream.js'
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import path from 'node:path'
import process from 'node:process'
import { machineClientHome } from '../../machine-client-file.js'
import { machineDirOf } from '../../machine-limit-file.js'
import { CLIENT_DEFAULT, isUnmeasured, NO_TRANSCRIPT } from '../contract.js'
import { codexSpendBasis, entriesOf, isObject, streamedCommandOf, streamReadingOf, textOf } from './stream.js'

const CODEX_COMMAND = 'codex'
const THREAD_VARIABLE = 'CODEX_THREAD_ID'
export const HOME_VARIABLE = 'CODEX_HOME'
const DEFAULT_HOME = '.codex'
const CONFIG_FILE = 'config.toml'
const NAMES_AN_MCP_SERVER = /^(?!\s*#).*mcp_servers/m
const MODEL_HOSTS = ['chatgpt.com'] as const
const ARGV_HEAD_NAMING_THE_PROGRAM = 2
const READ_ONLY_HEADLESS = ['exec', '--json', '-s', 'read-only'] as const
const WRITING_HEADLESS = ['exec', '--json', '--skip-git-repo-check', '--dangerously-bypass-approvals-and-sandbox'] as const
const NO_FOREIGN_SERVER = ['--ignore-user-config', '-c', 'features.apps=false', '-c', 'features.remote_plugin=false'] as const
const PROMPT_FROM_STDIN = '-'
const RESUME_WORD = 'resume'
const TREE_FLAG = '-C'
const MODEL_FLAG = '-m'

const WRITES_ONLY_SANDBOXED = 'this client writes a tree only in a session of the sandboxed profile, inside our fence'
const NO_RESUME_BY_POLICY = 'the policy of this session allows no resume'
const NO_RESUME_READ_ONLY = 'a read-only session of this client is never resumed: no recorded run shows its sandbox holding after a resume'
const NO_THREAD = 'the session cannot be resumed: no thread id of this client is recorded for it, and it is not started anew in its place'
const NO_HOME = `this client has no home folder: neither ${HOME_VARIABLE}, nor the machine file, nor HOME names one`
const NOT_READ_YET = { unmeasured: 'the adapter of this client does not read it yet' }
const LIMIT_IN_THE_STREAM = { unmeasured: 'the usage limit of this client stands in its result stream, not in its rollout' }
const NO_SPEND_BASIS = { unmeasured: 'the token counts of this client have no spend basis' }
const NO_TOKEN_COUNT = { unmeasured: 'the rollout of the session holds no token count' }
const CONTEXT_SOURCE = 'the rollout of the session'
const NO_WRITE_PATHS = 'a read-only review writes nowhere, and the policy names paths to write'
const ROLE_TEXTS_BY_PATH: Readonly<Record<RoleTextName, string>> = {
  'probe-skill': '.claude/skills/probe/SKILL.md',
  'brief-agent': '.claude/agents/brief.md',
  'scan-agent': '.claude/agents/scan.md',
  'review-agent': '.claude/agents/review.md',
}
const NO_ADD_DIRS = 'a read-only review reads only its tree: a further directory under it was never witnessed, so addDirs is refused and not dropped'

const GUARANTEES: ClientGuarantees = { allowlist: false, writeConfinement: true, mcpOff: true, toolNarrowing: false, guardFailsClosed: false }

const WHAT_A_POLICY_ASKS: readonly { guarantee: keyof ClientGuarantees, asks: (policy: SessionPolicy) => boolean }[] = [
  { guarantee: 'allowlist', asks: policy => policy.gateCommands.length > 0 && confinementOf(policy) !== 'fence' },
  { guarantee: 'writeConfinement', asks: policy => policy.profile === 'sandboxed' },
  { guarantee: 'mcpOff', asks: policy => policy.mcpOff },
  { guarantee: 'toolNarrowing', asks: policy => (policy.tools ?? []).length > 0 },
]

function refused(reason: string): Refusal {
  return { kind: 'refused', reason }
}

function missingGuarantees(policy: SessionPolicy): string[] {
  return WHAT_A_POLICY_ASKS.filter(({ guarantee, asks }) => asks(policy) && !GUARANTEES[guarantee]).map(({ guarantee }) => guarantee)
}

function effortRefused(effort: Effort): Refusal {
  return refused(`the effort ${effort} is not carried by this client: its exec command documents no effort option`)
}

function codexHome(env: NodeJS.ProcessEnv): string | Refusal {
  const named = env[HOME_VARIABLE]
  if (named)
    return path.isAbsolute(named) ? named : refused(`${HOME_VARIABLE} names ${named}, which is not an absolute folder`)
  if (!env.HOME)
    return refused(NO_HOME)
  return machineClientHome(machineDirOf(env, env.HOME), CODEX_COMMAND) ?? path.join(env.HOME, DEFAULT_HOME)
}

function mcpServerRefusal(home: string): Refusal | null {
  const config = path.join(home, CONFIG_FILE)
  try {
    return existsSync(config) && NAMES_AN_MCP_SERVER.test(readFileSync(config, 'utf8')) ? refused(`the policy asks for MCP off, and ${config} names an MCP server`) : null
  }
  catch (error) {
    return refused(`the policy asks for MCP off, and ${config} cannot be read: ${error instanceof Error ? error.message : String(error)}`)
  }
}

export const WINDOW_CENSUS_GAPS: readonly { row: number, lacks: string }[] = [
  { row: 8, lacks: 'the Eddies guard, prompt and compact hooks with the tool names they read' },
  { row: 9, lacks: 'the project root every hook reads' },
  { row: 15, lacks: 'the agent roles and the role guard on spawning one' },
]

const NO_INTERACTIVE_WINDOW = `this client opens no interactive window and serves the window by turns the miko loop starts: the census of the window on this client (#2108) finds no witnessed mechanism for ${WINDOW_CENSUS_GAPS.map(gap => `row ${gap.row} (${gap.lacks})`).join(', ')}`

function askRefusal({ policy, role, addDirs, pick }: SessionSpec): Refusal | null {
  if (policy.form === 'window')
    return refused(NO_INTERACTIVE_WINDOW)
  if (policy.writesTree && policy.profile !== 'sandboxed')
    return refused(`${WRITES_ONLY_SANDBOXED}: the session of the role ${role} writes its tree under the profile ${policy.profile}`)
  const missing = missingGuarantees(policy)
  if (missing.length > 0)
    return refused(`the policy asks for what this client does not guarantee: ${missing.join(', ')}`)
  if (!policy.writesTree && policy.writePaths.length > 0)
    return refused(NO_WRITE_PATHS)
  if (!policy.writesTree && addDirs.length > 0)
    return refused(NO_ADD_DIRS)
  return pick.effort == null ? null : effortRefused(pick.effort)
}

function resumeWords({ kind, policy, clientSession }: SessionSpec): string[] | Refusal {
  if (kind === 'start')
    return []
  if (!policy.resumable)
    return refused(NO_RESUME_BY_POLICY)
  if (!policy.writesTree)
    return refused(NO_RESUME_READ_ONLY)
  return clientSession ? [RESUME_WORD, clientSession] : refused(NO_THREAD)
}

function serverWords({ name, command, args, env }: SessionServer, home: string): string[] {
  const variables = Object.entries({ ...env, [HOME_VARIABLE]: home }).map(([variable, value]) => `${JSON.stringify(variable)} = ${JSON.stringify(value)}`)
  return [`command=${JSON.stringify(command)}`, `args=${JSON.stringify(args)}`, `env={${variables.join(', ')}}`].flatMap(setting => ['-c', `mcp_servers.${name}.${setting}`])
}

function invocationOf(spec: SessionSpec): Invocation | Refusal {
  const refusal = askRefusal(spec)
  if (refusal !== null)
    return refusal
  const resume = resumeWords(spec)
  if ('kind' in resume)
    return resume
  const home = codexHome(process.env)
  if (typeof home !== 'string')
    return home
  const isTurn = spec.policy.form === 'turn'
  const withMcp = spec.policy.mcpOff && !isTurn ? mcpServerRefusal(home) : null
  if (withMcp !== null)
    return withMcp
  const headless = spec.policy.writesTree ? WRITING_HEADLESS : READ_ONLY_HEADLESS
  const model = spec.pick.model === null ? [] : [MODEL_FLAG, spec.pick.model]
  const settings = isTurn ? [...NO_FOREIGN_SERVER, ...(spec.server === undefined ? [] : serverWords(spec.server, home))] : []
  return { command: CODEX_COMMAND, args: [...headless, ...settings, TREE_FLAG, spec.cwd, ...model, ...resume, isTurn ? PROMPT_FROM_STDIN : spec.prompt], env: { [HOME_VARIABLE]: home }, stdin: isTurn ? spec.prompt : null, fenceNeeds: { home, hosts: MODEL_HOSTS } }
}

function confinementOf({ writesTree, writePaths }: SessionPolicy): Confinement {
  return writesTree || writePaths.length > 0 ? 'fence' : 'own'
}

function lastTokenCountOf(entries: RawEntry[]): RawEntry | null {
  const info = entries.filter(entry => entry.type === 'event_msg' && isObject(entry.payload) && entry.payload.type === 'token_count').map(entry => (entry.payload as RawEntry).info).filter(isObject).at(-1)
  return info ?? null
}

function promptSizeOf(lastTurn: unknown): number | null {
  return isObject(lastTurn) && typeof lastTurn.input_tokens === 'number' ? lastTurn.input_tokens : null
}

function rolloutSessionOf(entries: RawEntry[]): string | null {
  const meta = entries.find(entry => entry.type === 'session_meta')?.payload
  return isObject(meta) && typeof meta.id === 'string' ? meta.id : null
}

function rolloutOf(home: string | Refusal, session: string): string | null {
  if (session.trim() === '' || typeof home !== 'string')
    return null
  const sessions = path.join(home, 'sessions')
  if (!existsSync(sessions))
    return null
  const named = readdirSync(sessions, { recursive: true, encoding: 'utf8' })
    .filter(file => path.basename(file).startsWith('rollout-') && path.basename(file).endsWith(`-${session}.jsonl`))
    .sort()
    .at(-1)
  return named === undefined ? null : path.join(sessions, named)
}

function windowMeasureOf(rollout: string | null): Pick<SessionReading, 'usage' | 'contextTokens' | 'clientSession'> {
  const entries = entriesOf(textOf(rollout) ?? '')
  const tokenCount = lastTokenCountOf(entries)
  return {
    usage: codexSpendBasis(tokenCount?.total_token_usage),
    contextTokens: promptSizeOf(tokenCount?.last_token_usage),
    clientSession: rolloutSessionOf(entries),
  }
}

function readingOf(place: SessionPlace): SessionReading {
  const reading = streamReadingOf(place)
  return place.stdoutPath === null ? { ...reading, ...windowMeasureOf(rolloutOf(codexHome(process.env), place.session)) } : reading
}

function contextOf({ env, session }: MeasurePlace): Measured<number> {
  try {
    const home = codexHome(env)
    if (typeof home !== 'string' && home.reason !== NO_HOME)
      return { unmeasured: home.reason }
    const rollout = rolloutOf(home, session)
    return rollout === null ? { unmeasured: NO_TRANSCRIPT } : windowMeasureOf(rollout).contextTokens ?? NO_TOKEN_COUNT
  }
  catch (error) {
    return { unmeasured: error instanceof Error ? error.message : String(error) }
  }
}

function measureOf(place: MeasurePlace): SessionMeasures {
  const context = contextOf(place)
  return {
    startedAt: NOT_READ_YET,
    firstReply: NOT_READ_YET,
    lastReply: NOT_READ_YET,
    context,
    contextSource: isUnmeasured(context) ? context : CONTEXT_SOURCE,
    startContext: NOT_READ_YET,
    readBeforeEdit: NOT_READ_YET,
    model: NOT_READ_YET,
    spend: NO_SPEND_BASIS,
    spendBasis: NO_SPEND_BASIS,
    subagents: NOT_READ_YET,
    crawlers: NOT_READ_YET,
    skills: NOT_READ_YET,
    stoppedTasks: NOT_READ_YET,
    lastSteps: NOT_READ_YET,
    usageLimit: LIMIT_IN_THE_STREAM,
    ownerMessages: NOT_READ_YET,
  }
}

const NO_TRANSCRIPTS: ClientTranscripts = {
  exists: () => false,
  text: () => null,
  carry: () => false,
  startOverhead: () => NOT_READ_YET,
  journal: () => NOT_READ_YET,
}

function isCodexArgv(argv: string): boolean {
  return argv.split(/\s+/).slice(0, ARGV_HEAD_NAMING_THE_PROGRAM).some(word => path.basename(word) === CODEX_COMMAND)
}

function modelFor({ strength, effort, configured }: ModelAsk): ModelPick | Refusal {
  if (effort !== null)
    return effortRefused(effort)
  if (configured === null && strength !== CLIENT_DEFAULT)
    return refused(`the strength ${strength} is not carried by this client: its adapter knows no model of that strength`)
  return { model: configured?.name ?? null, effort: null }
}

export const codexAdapter: ClientAdapter = {
  id: CODEX_COMMAND,
  capabilities: {
    identity: 'reported',
    ladder: false,
    readOnlyVerdict: 'last-message',
    usageAfterResume: 'total-of-the-thread',
    reports: { cost: false, turns: false, model: false, denials: false, journal: false },
    guarantees: { ...GUARANTEES },
  },
  invocation: invocationOf,
  confinement: confinementOf,
  window: () => refused(NO_INTERACTIVE_WINDOW),
  windowTurns: { resumes: true, subagents: false },
  wakeWords: null,
  reading: readingOf,
  streamedCommand: streamedCommandOf,
  measure: measureOf,
  transcripts: NO_TRANSCRIPTS,
  models: () => null,
  modelFor,
  processes: {
    isClient: isCodexArgv,
    sessionMarker: () => null,
    processNames: [CODEX_COMMAND],
    isolationCommand: () => [CODEX_COMMAND, ...READ_ONLY_HEADLESS, TREE_FLAG],
    cardIsolationCommand: () => [CODEX_COMMAND, ...READ_ONLY_HEADLESS, TREE_FLAG],
  },
  envPrefixes: ['CODEX_'],
  ownSession: env => env[THREAD_VARIABLE] || null,
  projectRoot: () => null,
  isHeadless: () => false,
  compactionOverlay: () => ({}),
  roleText: name => ROLE_TEXTS_BY_PATH[name],
}
