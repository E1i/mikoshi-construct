import type { ClientAdapter, ClientGuarantees, ClientTranscripts, Confinement, Effort, Invocation, Measured, MeasurePlace, ModelAsk, ModelPick, Refusal, RoleTextName, SessionMeasures, SessionPlace, SessionPolicy, SessionReading, SessionSpec, ToolUse, Usage } from '../contract.js'
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import path from 'node:path'
import process from 'node:process'
import { CLIENT_DEFAULT, isUnmeasured, NO_TRANSCRIPT } from '../contract.js'

const CODEX_COMMAND = 'codex'
const THREAD_VARIABLE = 'CODEX_THREAD_ID'
const ARGV_HEAD_NAMING_THE_PROGRAM = 2
const READ_ONLY_HEADLESS = ['exec', '--json', '-s', 'read-only'] as const
const TREE_FLAG = '-C'
const MODEL_FLAG = '-m'
const FAILED_WITH_NO_TEXT = 'the client reported a failed turn and no text'

const ONLY_READ_ONLY_REVIEW = 'this client runs only a read-only review session (Q167)'
const NO_RESUME_OF_REVIEW = 'this client starts a read-only review session and never resumes one: resume takes neither the tree nor the sandbox flag (Q167)'
const NOT_READ_YET = { unmeasured: 'the adapter of this client does not read it yet' }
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

const GUARANTEES: ClientGuarantees = { allowlist: false, writeConfinement: true, mcpOff: false, toolNarrowing: false, guardFailsClosed: false }

const WHAT_A_POLICY_ASKS: readonly { guarantee: keyof ClientGuarantees, asks: (policy: SessionPolicy) => boolean }[] = [
  { guarantee: 'allowlist', asks: policy => policy.gateCommands.length > 0 },
  { guarantee: 'writeConfinement', asks: policy => policy.profile === 'sandboxed' },
  { guarantee: 'mcpOff', asks: policy => policy.mcpOff },
  { guarantee: 'toolNarrowing', asks: policy => (policy.tools ?? []).length > 0 },
]

type RawEntry = Record<string, unknown>

function refused(reason: string): Refusal {
  return { kind: 'refused', reason }
}

function missingGuarantees(policy: SessionPolicy): string[] {
  return WHAT_A_POLICY_ASKS.filter(({ guarantee, asks }) => asks(policy) && !GUARANTEES[guarantee]).map(({ guarantee }) => guarantee)
}

function effortRefused(effort: Effort): Refusal {
  return refused(`the effort ${effort} is not carried by this client: its exec command documents no effort option`)
}

function reviewInvocation(spec: SessionSpec): Invocation | Refusal {
  const missing = missingGuarantees(spec.policy)
  if (missing.length > 0)
    return refused(`the policy asks for what this client does not guarantee: ${missing.join(', ')}`)
  if (spec.policy.writePaths.length > 0)
    return refused(NO_WRITE_PATHS)
  if (spec.addDirs.length > 0)
    return refused(NO_ADD_DIRS)
  if (spec.pick.effort != null)
    return effortRefused(spec.pick.effort)
  const model = spec.pick.model === null ? [] : [MODEL_FLAG, spec.pick.model]
  return { command: CODEX_COMMAND, args: [...READ_ONLY_HEADLESS, TREE_FLAG, spec.cwd, ...model, spec.prompt], env: {}, stdin: null }
}

export const WINDOW_CENSUS_GAPS: readonly { row: number, lacks: string }[] = [
  { row: 8, lacks: 'the Eddies guard, prompt and compact hooks with the tool names they read' },
  { row: 9, lacks: 'the project root every hook reads' },
  { row: 15, lacks: 'the agent roles and the role guard on spawning one' },
  { row: 16, lacks: 'Monitor and Cron that wake the turn, and TaskStop' },
  { row: 18, lacks: 'the transcript Eddies and miko exit measure context and spend from' },
]

const NO_WINDOW = `this client opens no window: the census of the window on this client (#2108) finds no witnessed mechanism for ${WINDOW_CENSUS_GAPS.map(gap => `row ${gap.row} (${gap.lacks})`).join(', ')}`

function invocationOf(spec: SessionSpec): Invocation | Refusal {
  if (spec.policy.form === 'window')
    return refused(NO_WINDOW)
  if (spec.policy.writesTree)
    return refused(`${ONLY_READ_ONLY_REVIEW}: the session of the role ${spec.role} writes its tree`)
  return spec.kind === 'start' ? reviewInvocation(spec) : refused(NO_RESUME_OF_REVIEW)
}

function confinementOf({ writesTree, writePaths }: SessionPolicy): Confinement {
  return writesTree || writePaths.length > 0 ? 'fence' : 'own'
}

function isObject(value: unknown): value is RawEntry {
  return value !== null && typeof value === 'object'
}

function entriesOf(text: string): RawEntry[] {
  return text.split('\n').flatMap((line) => {
    try {
      const entry = JSON.parse(line) as unknown
      return isObject(entry) ? [entry] : []
    }
    catch {
      return []
    }
  })
}

function textOf(file: string | null): string | null {
  return file !== null && existsSync(file) ? readFileSync(file, 'utf8') : null
}

function streamOf(stdoutPath: string | null): RawEntry[] {
  return entriesOf(textOf(stdoutPath) ?? '')
}

function codexSpendBasis(raw: unknown): Usage | null {
  if (!isObject(raw))
    return null
  const { input_tokens: inputWithCached, cached_input_tokens: cached, cache_write_input_tokens: cacheWrite, output_tokens: output, reasoning_output_tokens: reasoning } = raw
  if (typeof inputWithCached !== 'number' || typeof cached !== 'number' || typeof cacheWrite !== 'number' || typeof output !== 'number' || typeof reasoning !== 'number')
    return null
  return { input: inputWithCached - cached, cached, cacheWrite, output, reasoning }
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

function codexHome(env: NodeJS.ProcessEnv): string | null {
  const home = env.CODEX_HOME ?? (env.HOME === undefined ? undefined : path.join(env.HOME, '.codex'))
  return home === undefined || home === '' ? null : home
}

function rolloutOf(env: NodeJS.ProcessEnv, session: string): string | null {
  const home = codexHome(env)
  if (session.trim() === '' || home === null)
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

function failureOf(failed: RawEntry): string {
  const message = isObject(failed.error) ? failed.error.message : undefined
  return typeof message === 'string' && message.trim() !== '' ? message.trim() : FAILED_WITH_NO_TEXT
}

function failedStart(place: SessionPlace, exitCode: number): string {
  const text = textOf(place.stderrPath)?.trim()
  return text === undefined || text === '' ? `the client exited ${exitCode} with no stream and no error text` : text
}

function endOf(entries: RawEntry[], place: SessionPlace): Pick<SessionReading, 'end' | 'failure'> {
  if (entries.length === 0 && place.exitCode !== null && place.exitCode !== 0)
    return { end: 'failed', failure: failedStart(place, place.exitCode) }
  const last = entries.filter(entry => entry.type === 'turn.completed' || entry.type === 'turn.failed').at(-1)
  if (last === undefined)
    return { end: 'missing', failure: null }
  return last.type === 'turn.failed' ? { end: 'failed', failure: failureOf(last) } : { end: 'completed', failure: null }
}

function threadOf(entries: RawEntry[]): string | null {
  const thread = entries.find(entry => entry.type === 'thread.started')?.thread_id
  return typeof thread === 'string' ? thread : null
}

function toolUsesOf(entries: RawEntry[]): ToolUse[] {
  return entries.flatMap((entry) => {
    const item = entry.type === 'item.completed' ? entry.item : null
    if (!isObject(item) || item.type !== 'command_execution')
      return []
    return [{ kind: 'exec', command: typeof item.command === 'string' ? item.command : null, path: null }]
  })
}

function readingOf(place: SessionPlace): SessionReading {
  const reading = streamReadingOf(place)
  return place.stdoutPath === null ? { ...reading, ...windowMeasureOf(rolloutOf(process.env, place.session)) } : reading
}

function streamReadingOf(place: SessionPlace): SessionReading {
  const entries = streamOf(place.stdoutPath)
  return {
    ...endOf(entries, place),
    usage: codexSpendBasis(entries.filter(entry => entry.type === 'turn.completed').at(-1)?.usage),
    costUsd: null,
    turns: null,
    durationMs: null,
    model: null,
    denials: null,
    toolUses: toolUsesOf(entries),
    journal: 'unreadable',
    lastSteps: null,
    contextTokens: null,
    clientSession: threadOf(entries),
    resultText: null,
    reportedUsage: null,
  }
}

function contextOf({ env, session }: MeasurePlace): Measured<number> {
  try {
    const rollout = rolloutOf(env, session)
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
    usageLimit: NOT_READ_YET,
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
    reports: { cost: false, turns: false, model: false, denials: false, journal: false },
    guarantees: { ...GUARANTEES },
  },
  invocation: invocationOf,
  confinement: confinementOf,
  window: () => refused(NO_WINDOW),
  wakeWords: null,
  reading: readingOf,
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
