import type { ClientAdapter, ClientIdentity, ClientTranscripts, Effort, Invocation, Measured, MeasurePlace, ModelAsk, ModelOffer, ModelPick, Refusal, RoleTextName, SessionForm, SessionMeasures, SessionPolicy, SessionSpec, SessionTool, Strength, WakeWords, WindowCommand } from '../contract.js'
import { readFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import process from 'node:process'
import { capabilitySandbox } from '../../../../src/client-record.js'
import { repositoryRoot } from '../../../core/layout/built-entry.js'
import { FACTORY_RUNTIME } from '../../../core/layout/factory-paths.js'
import { cardLineIn, jsonObjectIn } from '../../eddies-config.js'
import { commandWords } from '../../isolation.js'
import { promptTokens } from '../../prompt-size.js'
import { CLIENT_DEFAULT, isUnmeasured, NO_TRANSCRIPT } from '../contract.js'
import { roleCommandsOf } from '../role-policy.js'
import { parseSessionJournal, readingOf } from './session-journal.js'
import { budgetOf, carryTranscript, clientTranscript, CONFIG_DIR_VARIABLE, contextOfCounters, findTranscript, firstPromptOf, hasClientTranscript, lastSteps, measuredSpent, measuredSubagents, NO_REPLY, ownerMessagesOf, spendBasis, startContextOf, stoppedTasksOf, TASK_STOP, transcriptCounters, transcriptModel } from './transcript.js'
import { usageLimitOf } from './usage-limit.js'
import { skillsOf, windowCrawlersOf } from './window-presence.js'

const CLAUDE_COMMAND = 'claude'
const CLAUDE_PROCESS_NAMES = [CLAUDE_COMMAND, '/^[0-9]+[.][0-9]+[.][0-9]+$/']
const MCP_OFF_FLAG = '--strict-mcp-config'
const CARD_PERMISSION = ['--permission-mode', 'dontAsk'] as const
const SESSION_ID_FLAG = '--session-id'
const ARGV_HEAD_NAMING_THE_PROGRAM = 2
const HEADLESS_OUTPUT = ['-p', '--output-format', 'stream-json', '--verbose', '--permission-mode', 'auto', '--permission-prompts', 'none'] as const
export const SESSION_VARIABLE = 'CLAUDE_CODE_SESSION_ID'
export const PROJECT_VARIABLE = 'CLAUDE_PROJECT_DIR'
const ENTRYPOINT_VARIABLE = 'CLAUDE_CODE_ENTRYPOINT'
const HEADLESS_ENTRYPOINT = 'sdk-cli'
const WAKE_WORDS: WakeWords = { schedule: 'CronCreate', watch: 'Monitor' }
export const USER_SETTINGS = '~/.claude/settings.json'
const SESSION_ENV: NodeJS.ProcessEnv = { CLAUDE_CODE_PRINT_BG_WAIT_CEILING_MS: '0' }
const WINDOW_ENV: NodeJS.ProcessEnv = {}
const CARD_SESSION_TOOLS = ['Read', 'Edit', 'Write', 'Bash', 'Grep', 'Glob']
const TOOLS_OF_WORD: Record<SessionTool, string[]> = { web: ['WebFetch', 'WebSearch'], skills: ['Skill'], agents: ['Agent'] }
const SLASH_COMMANDS_OFF_FLAG = '--disable-slash-commands'
export const claudeIdentity: ClientIdentity = {
  id: CLAUDE_COMMAND,
  envPrefixes: ['CLAUDE_', 'ANTHROPIC_'],
  ownSession: env => env[SESSION_VARIABLE] || null,
  projectRoot: env => env[PROJECT_VARIABLE] || null,
  isHeadless: env => env[ENTRYPOINT_VARIABLE] === HEADLESS_ENTRYPOINT,
}
const ROLE_TEXTS: Readonly<Record<RoleTextName, string>> = {
  'probe-skill': '.claude/skills/probe/SKILL.md',
  'brief-agent': '.claude/agents/brief.md',
  'scan-agent': '.claude/agents/scan.md',
  'review-agent': '.claude/agents/review.md',
}

const REPO_ROOT = repositoryRoot(import.meta.dirname, '..', '..', '..', '..')
export const WINDOW_MCP_CONFIG = path.join(REPO_ROOT, FACTORY_RUNTIME.windowMcpConfig)
export const WINDOW_UNUSED_TOOLS = ['Artifact', 'Workflow', 'AskUserQuestion', 'ScheduleWakeup', 'ReportFindings'] as const
export const WINDOW_KEPT_TOOLS = ['Bash', 'Read', 'Edit', 'Write', WAKE_WORDS.schedule, 'CronDelete', 'CronList', WAKE_WORDS.watch, 'Agent', 'ListAgents', 'Skill', 'ToolSearch', 'SendMessage', TASK_STOP] as const
const WINDOW_SOURCES = ['--setting-sources', 'project,local'] as const
const WINDOW_DIET = ['--mcp-config', WINDOW_MCP_CONFIG, '--disallowedTools', WINDOW_UNUSED_TOOLS.join(','), ...CARD_PERMISSION] as const

export const WINDOW_COMMAND_VARIABLE = 'MIKO_CLAUDE'
export const CLIENT_SANDBOX_DIRECTORY = path.join('/tmp', `claude-${process.getuid?.() ?? -1}`)
export const WINDOW_RESUME_REFUSAL = 'a window session is never resumed: the miko loop starts a fresh session from the handoff'
const RESUME_REFUSAL = 'the policy of this session allows no resume'
const NO_WINDOW_TURN = 'this client gives no window turn: it keeps its interactive window'

const OFFERED_MODELS = ['fable', 'opus', 'sonnet', 'haiku', 'claude-fable-5-1', 'claude-opus-5-5', 'claude-sonnet-5-5', 'claude-sonnet-5', 'claude-haiku-5-5'] as const
const OFFERED_EFFORTS: readonly Effort[] = ['low', 'medium', 'high', 'xhigh', 'max']
const MODEL_OF_STRENGTH: Readonly<Record<Strength, typeof OFFERED_MODELS[number] | null>> = { [CLIENT_DEFAULT]: null, light: 'haiku', standard: 'sonnet', strong: 'opus' }

function models(): ModelOffer[] {
  return OFFERED_MODELS.map(id => ({ id, efforts: [...OFFERED_EFFORTS], contextWindow: null, recommendedFor: [] }))
}

function refused(reason: string): Refusal {
  return { kind: 'refused', reason }
}

function modelFor({ strength, effort, configured }: ModelAsk): ModelPick | Refusal {
  const offers: readonly string[] = OFFERED_MODELS
  if (configured?.from === 'client-record' && !offers.includes(configured.name))
    return refused(`the model ${configured.name} is not offered: the offers are ${offers.join(', ')}`)
  if (!Object.hasOwn(MODEL_OF_STRENGTH, strength))
    return refused(`the strength ${strength} is not carried by this client: the strengths are ${Object.keys(MODEL_OF_STRENGTH).join(', ')}`)
  if (effort !== null && !OFFERED_EFFORTS.includes(effort))
    return refused(`the effort ${effort} is not carried by this client: the efforts are ${OFFERED_EFFORTS.join(', ')}`)
  return { model: configured?.name ?? MODEL_OF_STRENGTH[strength], effort }
}

const SETTINGS_FILE = path.join('.claude', 'settings.json')
export const COMPACT_WINDOW_VARIABLE = 'CLAUDE_CODE_AUTO_COMPACT_WINDOW'
const COMPACT_WINDOW_SETTING = 'autoCompactWindow'
const COMPACT_WINDOW_MAX = 1_000_000
const COMPACT_ABOVE_LINE = 1.5

interface SessionGate {
  prepush: string[]
  handoffWrite: null
  codeMatrix: null
}

export interface ShiftSettingsSource<Settings extends object> {
  shiftSettings: (tree: string, gate: SessionGate, writable: string[]) => Settings
  settingsFlag: (settings: Settings) => string[]
}

export const CONTEXT_SOURCE = 'the transcript of the session'
const NO_AGENTS_NAMED = 'the place names no started agents'
const NO_EDIT_YET = 'the session edited no file yet'
const NO_MODEL = 'no reply names its model'
const NO_START = 'no line of the transcript carries its time'
const NO_TURN = 'the transcript holds no turn'

function measured<T>(read: () => Measured<T> | null, absent: string): Measured<T> {
  try {
    return read() ?? { unmeasured: absent }
  }
  catch (error) {
    return { unmeasured: error instanceof Error ? error.message.split('\n')[0]! : String(error) }
  }
}

function measuredIn<S, T>(source: Measured<S>, read: (source: S) => Measured<T> | null, absent: string): Measured<T> {
  return isUnmeasured(source) ? source : measured(() => read(source), absent)
}

function once<T>(read: () => T): () => T {
  let held: { value: T } | null = null
  return () => (held ??= { value: read() }).value
}

export function measureOf(place: MeasurePlace): SessionMeasures {
  const file = once(() => measured(() => findTranscript(place), NO_TRANSCRIPT))
  const text = once(() => measuredIn(file(), found => readFileSync(found, 'utf8'), NO_TRANSCRIPT))
  const counters = once(() => measuredIn(text(), transcriptCounters, NO_REPLY))
  const budget = once(() => measuredIn(text(), budgetOf, NO_REPLY))
  const context = (): Measured<number> => measuredIn(counters(), ({ end }) => end === null ? null : contextOfCounters(end), NO_REPLY)
  return {
    get startedAt() {
      return measuredIn(counters(), ({ startedAt }) => startedAt, NO_START)
    },
    get firstReply() {
      return measuredIn(counters(), ({ start }) => start, NO_REPLY)
    },
    get lastReply() {
      return measuredIn(counters(), ({ end }) => end, NO_REPLY)
    },
    get context() {
      return context()
    },
    get contextSource() {
      return measuredIn(context(), () => CONTEXT_SOURCE, NO_REPLY)
    },
    get startContext() {
      return measuredIn(budget(), ({ startContext }) => startContext, NO_REPLY)
    },
    get readBeforeEdit() {
      return measuredIn(budget(), ({ readBeforeEdit }) => readBeforeEdit, NO_EDIT_YET)
    },
    get model() {
      return measuredIn(text(), transcriptModel, NO_MODEL)
    },
    get spend() {
      return measuredIn(file(), found => measuredSpent(place.cwd, found), NO_REPLY)
    },
    get spendBasis() {
      return measured(spendBasis, NO_REPLY)
    },
    get subagents() {
      return measuredIn(file(), found => measuredSubagents(place.cwd, found), NO_TRANSCRIPT)
    },
    get crawlers() {
      const { agents, cwd } = place
      return agents === undefined ? { unmeasured: NO_AGENTS_NAMED } : measuredIn(file(), found => measuredIn(text(), words => windowCrawlersOf(cwd, found, words, agents), NO_TRANSCRIPT), NO_TRANSCRIPT)
    },
    get skills() {
      return measuredIn(text(), skillsOf, NO_TRANSCRIPT)
    },
    get stoppedTasks() {
      return measuredIn(text(), stoppedTasksOf, NO_TRANSCRIPT)
    },
    get lastSteps() {
      return measuredIn(text(), lastSteps, NO_TRANSCRIPT)
    },
    get usageLimit() {
      return measuredIn(text(), usageLimitOf, NO_TURN)
    },
    get ownerMessages() {
      return measuredIn(text(), ownerMessagesOf, NO_TRANSCRIPT)
    },
  }
}

export function startOverheadOf(transcript: string | null): Measured<number> {
  if (transcript === null)
    return { unmeasured: NO_TRANSCRIPT }
  const first = startContextOf(transcript, '').firstTurn
  return first === null ? { unmeasured: NO_REPLY } : Math.max(0, first - promptTokens(firstPromptOf(transcript)))
}

const TRANSCRIPTS: ClientTranscripts = {
  exists: hasClientTranscript,
  text: clientTranscript,
  carry: carryTranscript,
  startOverhead: startOverheadOf,
  journal: (text, cwd) => measured(() => parseSessionJournal(text, cwd), NO_TRANSCRIPT),
}

function compactWindowOf(value: unknown): number | null {
  const tokens = typeof value === 'string' && /^\d+$/.test(value.trim()) ? Number(value) : value
  return typeof tokens === 'number' && Number.isInteger(tokens) && tokens > 0 ? tokens : null
}

function declaredCompactWindow(root: string): number | null {
  const settings = jsonObjectIn(path.join(root, SETTINGS_FILE))
  return settings === null ? null : compactWindowOf(settings[COMPACT_WINDOW_SETTING])
}

function compactWindowAbove(line: number): number {
  return Math.min(COMPACT_WINDOW_MAX, Math.round(line * COMPACT_ABOVE_LINE))
}

function compactionOverlay(root: string, base: NodeJS.ProcessEnv, size: string | null): NodeJS.ProcessEnv {
  const cardLine = cardLineIn(root, size ?? undefined)
  const window = compactWindowOf(base[COMPACT_WINDOW_VARIABLE]) ?? declaredCompactWindow(root)
  return cardLine === null || window === null || cardLine.line <= window ? {} : { [COMPACT_WINDOW_VARIABLE]: String(compactWindowAbove(cardLine.line)) }
}

const CLIENT_CONFIG_FILE = '.claude.json'

export function clientConfigFile(env: NodeJS.ProcessEnv): string {
  return path.join(env[CONFIG_DIR_VARIABLE] || os.homedir(), CLIENT_CONFIG_FILE)
}

function userInstructionsOff(): { autoMemoryEnabled: false, claudeMdExcludes: string[] } {
  return { autoMemoryEnabled: false, claudeMdExcludes: [path.join(os.homedir(), '.claude', 'CLAUDE.md')] }
}

function settingsOf<Settings extends object>({ shiftSettings, settingsFlag }: ShiftSettingsSource<Settings>, { cwd, policy }: SessionSpec): string[] {
  if (policy.profile !== 'sandboxed')
    return policy.userInstructions ? [] : ['--settings', JSON.stringify({ ...userInstructionsOff(), sandbox: capabilitySandbox() })]
  const settings = shiftSettings(cwd, { prepush: [...policy.gateCommands, ...roleCommandsOf(policy, cwd)], handoffWrite: null, codeMatrix: null }, policy.writePaths)
  return settingsFlag(policy.userInstructions ? settings : { ...settings, ...userInstructionsOff() })
}

function toolsOf({ policy }: SessionSpec): string[] {
  if (!policy.narrowedTools)
    return []
  const words = policy.tools ?? []
  const names = [...CARD_SESSION_TOOLS, ...words.flatMap(word => TOOLS_OF_WORD[word])]
  return ['--tools', names.join(','), ...(words.includes('skills') ? [] : [SLASH_COMMANDS_OFF_FLAG])]
}

function pickWords({ model, effort }: SessionSpec['pick']): string[] {
  return [...(model === null ? [] : ['--model', model]), ...(effort == null ? [] : ['--effort', effort])]
}

function selectionOf(spec: SessionSpec): string[] {
  return [...spec.addDirs.flatMap(dir => ['--add-dir', dir]), ...pickWords(spec.pick)]
}

function mcpOf(policy: SessionPolicy): string[] {
  return policy.mcpOff ? [MCP_OFF_FLAG] : []
}

function identityOf(spec: SessionSpec): string[] {
  return [spec.kind === 'start' ? SESSION_ID_FLAG : '--resume', spec.session]
}

function invocationOf(args: string[], stdin: string | null = null, env: NodeJS.ProcessEnv = SESSION_ENV): Invocation {
  return { command: CLAUDE_COMMAND, args, env: { ...env }, stdin }
}

type SessionFlags = (spec: SessionSpec) => string[]

function headlessSession(settings: SessionFlags, spec: SessionSpec): Invocation {
  return invocationOf([...settings(spec), ...selectionOf(spec), ...toolsOf(spec), ...HEADLESS_OUTPUT, ...mcpOf(spec.policy), ...identityOf(spec), spec.prompt])
}

function cardSession(settings: SessionFlags, spec: SessionSpec): Invocation {
  const flags = [...CARD_PERMISSION, ...settings(spec), ...selectionOf(spec), ...toolsOf(spec), ...mcpOf(spec.policy), '-p', ...identityOf(spec)]
  return spec.kind === 'start' ? invocationOf(flags, spec.prompt) : invocationOf([...flags, spec.prompt])
}

function windowSession(settings: SessionFlags, spec: SessionSpec): Invocation {
  const resumed = spec.kind === 'resume' ? identityOf(spec) : []
  return invocationOf([...WINDOW_SOURCES, ...mcpOf(spec.policy), ...WINDOW_DIET, ...settings(spec), ...selectionOf(spec), ...toolsOf(spec), ...resumed, ...(spec.prompt === '' ? [] : [spec.prompt])], null, WINDOW_ENV)
}

const SESSION_OF_FORM: Record<Exclude<SessionForm, 'turn'>, (settings: SessionFlags, spec: SessionSpec) => Invocation> = { card: cardSession, headless: headlessSession, window: windowSession }

function sessionOf(settings: SessionFlags, spec: SessionSpec): Invocation | Refusal {
  const { form, resumable } = spec.policy
  if (form === 'turn')
    return refused(NO_WINDOW_TURN)
  if (spec.kind === 'resume' && !resumable)
    return { kind: 'refused', reason: form === 'window' ? WINDOW_RESUME_REFUSAL : RESUME_REFUSAL }
  return SESSION_OF_FORM[form](settings, spec)
}

function isClaudeArgv(argv: string): boolean {
  return argv.split(/\s+/).slice(0, ARGV_HEAD_NAMING_THE_PROGRAM).some(word => path.basename(word) === CLAUDE_COMMAND)
}

export function cardIsolationCommand(client: string): string[] {
  return [...commandWords(client), ...CARD_PERMISSION]
}

export function claudeAdapterWith<Settings extends object>(source: ShiftSettingsSource<Settings>): ClientAdapter {
  const settings: SessionFlags = spec => settingsOf(source, spec)
  return {
    ...claudeIdentity,
    capabilities: {
      identity: 'assigned',
      ladder: true,
      reports: { cost: true, turns: true, model: true, denials: true, journal: true },
      guarantees: { allowlist: true, writeConfinement: true, mcpOff: true, toolNarrowing: true, guardFailsClosed: true },
    },
    invocation: spec => sessionOf(settings, spec),
    confinement: () => 'own',
    window: windowOf,
    wakeWords: WAKE_WORDS,
    reading: place => readingOf(place),
    measure: measureOf,
    transcripts: TRANSCRIPTS,
    models,
    modelFor,
    processes: {
      isClient: isClaudeArgv,
      sessionMarker: session => `${SESSION_ID_FLAG} ${session}`,
      processNames: CLAUDE_PROCESS_NAMES,
      isolationCommand: () => [CLAUDE_COMMAND, ...HEADLESS_OUTPUT, MCP_OFF_FLAG, SESSION_ID_FLAG],
      cardIsolationCommand: () => cardIsolationCommand(CLAUDE_COMMAND),
    },
    compactionOverlay,
    roleText: name => ROLE_TEXTS[name],
  }
}

export function windowCommand(env: NodeJS.ProcessEnv): string {
  return env[WINDOW_COMMAND_VARIABLE] ?? [CLAUDE_COMMAND, ...WINDOW_SOURCES, MCP_OFF_FLAG, ...WINDOW_DIET].join(' ')
}

function windowOf(pick: ModelPick = { model: null, effort: null }): WindowCommand {
  const words = pickWords(pick)
  const command: WindowCommand['command'] = words.length === 0 ? windowCommand : env => env[WINDOW_COMMAND_VARIABLE] ?? [windowCommand({}), ...words].join(' ')
  return { variable: WINDOW_COMMAND_VARIABLE, command }
}
