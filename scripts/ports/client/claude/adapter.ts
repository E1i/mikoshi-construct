import type { ClientAdapter, Effort, Invocation, ModelChoice, ModelOffer, ModelPick, Refusal, Role, RoleTextName, SessionForm, SessionPolicy, SessionSpec, SessionTool } from '../contract.js'
import { Buffer } from 'node:buffer'
import { readFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import process from 'node:process'
import { capabilitySandbox } from '../../../../src/client-record.js'
import { repositoryRoot } from '../../../core/layout/built-entry.js'
import { FACTORY_RUNTIME } from '../../../core/layout/factory-paths.js'
import { commandWords } from '../../isolation.js'
import { reviewModelOf } from '../../session.js'
import { roleCommandsOf } from '../role-policy.js'
import { readingOf } from './session-journal.js'
import { CONFIG_DIR_VARIABLE, firstPromptOf, readBudget, startContextOf, TASK_STOP } from './transcript.js'

const CLAUDE_COMMAND = 'claude'
const CLAUDE_PROCESS_NAMES = [CLAUDE_COMMAND, '/^[0-9]+[.][0-9]+[.][0-9]+$/']
const MCP_OFF_FLAG = '--strict-mcp-config'
const CARD_PERMISSION = ['--permission-mode', 'dontAsk'] as const
const SESSION_ID_FLAG = '--session-id'
const ARGV_HEAD_NAMING_THE_PROGRAM = 2
const HEADLESS_OUTPUT = ['-p', '--output-format', 'stream-json', '--verbose', '--permission-mode', 'auto', '--permission-prompts', 'none'] as const
export const SESSION_VARIABLE = 'CLAUDE_CODE_SESSION_ID'
export const USER_SETTINGS = '~/.claude/settings.json'
const SESSION_ENV: NodeJS.ProcessEnv = { CLAUDE_CODE_PRINT_BG_WAIT_CEILING_MS: '0' }
const WINDOW_ENV: NodeJS.ProcessEnv = {}
const CARD_SESSION_TOOLS = ['Read', 'Edit', 'Write', 'Bash', 'Grep', 'Glob']
const TOOLS_OF_WORD: Record<SessionTool, string[]> = { web: ['WebFetch', 'WebSearch'], skills: ['Skill'], agents: ['Agent'] }
const SLASH_COMMANDS_OFF_FLAG = '--disable-slash-commands'
export const CLIENT_ENV_PREFIXES = ['CLAUDE_', 'ANTHROPIC_']
const ROLE_TEXTS: Readonly<Record<RoleTextName, string>> = {
  'probe-skill': '.claude/skills/probe/SKILL.md',
  'brief-agent': '.claude/agents/brief.md',
  'scan-agent': '.claude/agents/scan.md',
  'review-agent': '.claude/agents/review.md',
}

const REPO_ROOT = repositoryRoot(import.meta.dirname, '..', '..', '..', '..')
export const WINDOW_MCP_CONFIG = path.join(REPO_ROOT, FACTORY_RUNTIME.windowMcpConfig)
export const WINDOW_UNUSED_TOOLS = ['Artifact', 'Workflow', 'AskUserQuestion', 'ScheduleWakeup', 'ReportFindings'] as const
export const WINDOW_KEPT_TOOLS = ['Bash', 'Read', 'Edit', 'Write', 'CronCreate', 'CronDelete', 'CronList', 'Monitor', 'Agent', 'ListAgents', 'Skill', 'ToolSearch', 'SendMessage', TASK_STOP] as const
const WINDOW_SOURCES = ['--setting-sources', 'project,local'] as const
const WINDOW_DIET = ['--mcp-config', WINDOW_MCP_CONFIG, '--disallowedTools', WINDOW_UNUSED_TOOLS.join(','), ...CARD_PERMISSION] as const

export const WINDOW_COMMAND_VARIABLE = 'MIKO_CLAUDE'
export const CLIENT_SANDBOX_DIRECTORY = path.join('/tmp', `claude-${process.getuid?.() ?? -1}`)
export const WINDOW_RESUME_REFUSAL = 'a window session is never resumed: the miko loop starts a fresh session from the handoff'
const RESUME_REFUSAL = 'the policy of this session allows no resume'

const OFFERED_MODELS = ['fable', 'opus', 'sonnet', 'haiku', 'claude-fable-5-1', 'claude-opus-5-5', 'claude-sonnet-5-5', 'claude-sonnet-5', 'claude-haiku-5-5'] as const
const OFFERED_EFFORTS: readonly Effort[] = ['low', 'medium', 'high', 'xhigh', 'max']
const AUTO_MODEL: ModelChoice = 'auto'

function models(): ModelOffer[] {
  return OFFERED_MODELS.map(id => ({ id, efforts: [...OFFERED_EFFORTS], contextWindow: null, recommendedFor: [] }))
}

function autoPick(role: Role): ModelPick {
  return { model: role === 'review' ? reviewModelOf() ?? null : null, effort: null }
}

function modelFor(role: Role, _effort: Effort | null, wanted: ModelChoice): ModelPick | Refusal {
  if (wanted === AUTO_MODEL)
    return autoPick(role)
  const offers = models().map(offer => offer.id)
  return offers.includes(wanted) ? { model: wanted, effort: null } : { kind: 'refused', reason: `the model ${wanted} is not offered: the offers are ${offers.join(', ')}` }
}

export const EDDIES_CONFIG_FILE = path.join('.claude', 'eddies.json')
const SETTINGS_FILE = path.join('.claude', 'settings.json')
const CARD_LINE = 'cardContextLine'
const CARD_LINE_BY_SIZE = 'cardContextLineBySize'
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

export interface CardLine {
  line: number
  key: string
}

function positiveNumber(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : null
}

function jsonObjectIn(file: string): Record<string, unknown> | null {
  try {
    const parsed: unknown = JSON.parse(readFileSync(file, 'utf8'))
    return parsed !== null && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed as Record<string, unknown> : null
  }
  catch {
    return null
  }
}

export function eddiesConfigIn(root: string): Record<string, unknown> | null {
  return jsonObjectIn(path.join(root, EDDIES_CONFIG_FILE))
}

function sizedLineOf(config: Record<string, unknown>, size: string | undefined): CardLine | null {
  const lines = config[CARD_LINE_BY_SIZE]
  if (size === undefined || lines === null || typeof lines !== 'object' || !Object.hasOwn(lines, size))
    return null
  const line = positiveNumber((lines as Record<string, unknown>)[size])
  return line === null ? null : { line, key: `${CARD_LINE_BY_SIZE}.${size}` }
}

export function cardLineOfConfig(config: Record<string, unknown>, size: string | undefined): CardLine | null {
  const sized = sizedLineOf(config, size)
  if (sized !== null)
    return sized
  const line = positiveNumber(config[CARD_LINE])
  return line === null ? null : { line, key: CARD_LINE }
}

export const PROMPT_BYTES_PER_TOKEN = 3

export function promptTokens(prompt: string): number {
  return Math.ceil(Buffer.byteLength(prompt) / PROMPT_BYTES_PER_TOKEN)
}

export function startContextOver(prompt: string, line: number | null, overhead = 0): number | null {
  const start = overhead + promptTokens(prompt)
  return line !== null && start >= line ? start : null
}

export function startOverheadOf(transcript: string | null): number {
  if (transcript === null)
    return 0
  const first = startContextOf(transcript, '').firstTurn
  return first === null ? 0 : Math.max(0, first - promptTokens(firstPromptOf(transcript)))
}

export function cardLineIn(root: string, size: string | undefined): CardLine | null {
  const config = eddiesConfigIn(root)
  return config === null ? null : cardLineOfConfig(config, size)
}

export function startOverLineDetail(cardId: number, tokens: number, line: string, size: string | null | undefined): string {
  return `card #${cardId}: the start prompt measures about ${tokens} tokens before the spawn, at or past the context warn line ${line} of a ${size ?? 'unsized'} card, so the session is not spawned to die at the warn and be leased again; cut the card or raise its size`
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

export function compactWindowOverlay(root: string, base: NodeJS.ProcessEnv, size: string | null): NodeJS.ProcessEnv {
  const config = eddiesConfigIn(root)
  const cardLine = config === null ? null : cardLineOfConfig(config, size ?? undefined)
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

function selectionOf(spec: SessionSpec): string[] {
  return [...spec.addDirs.flatMap(dir => ['--add-dir', dir]), ...(spec.pick.model === null ? [] : ['--model', spec.pick.model])]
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

const SESSION_OF_FORM: Record<SessionForm, (settings: SessionFlags, spec: SessionSpec) => Invocation> = { card: cardSession, headless: headlessSession, window: windowSession }

function sessionOf(settings: SessionFlags, spec: SessionSpec): Invocation | Refusal {
  const { form, resumable } = spec.policy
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
    id: 'claude',
    capabilities: {
      identity: 'assigned',
      ladder: true,
      reports: { cost: true, turns: true, model: true, denials: true, journal: true },
      guarantees: { allowlist: true, writeConfinement: true, mcpOff: true, toolNarrowing: true, guardFailsClosed: true },
    },
    invocation: spec => sessionOf(settings, spec),
    window: () => ({ variable: WINDOW_COMMAND_VARIABLE, command: windowCommand }),
    reading: place => readingOf(place),
    readBudget,
    models,
    modelFor,
    processes: {
      isClient: isClaudeArgv,
      sessionMarker: session => `${SESSION_ID_FLAG} ${session}`,
      processNames: CLAUDE_PROCESS_NAMES,
      isolationCommand: () => [CLAUDE_COMMAND, ...HEADLESS_OUTPUT, MCP_OFF_FLAG, SESSION_ID_FLAG],
    },
    ownSession: env => env[SESSION_VARIABLE] || null,
    roleText: name => ROLE_TEXTS[name],
  }
}

export function windowCommand(env: NodeJS.ProcessEnv): string {
  return env[WINDOW_COMMAND_VARIABLE] ?? [CLAUDE_COMMAND, ...WINDOW_SOURCES, MCP_OFF_FLAG, ...WINDOW_DIET].join(' ')
}
