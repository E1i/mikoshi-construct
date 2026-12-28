import type { BudgetPlace, ReadBudget } from '../contract.js'
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { createRequire } from 'node:module'
import os from 'node:os'
import path from 'node:path'
import { repositoryRoot } from '../../../core/layout/built-entry.js'

export const CONFIG_DIR_VARIABLE = 'CLAUDE_CONFIG_DIR'
export const EXEC_TOOL = 'Bash'
export const TASK_STOP = 'TaskStop'
const EDITING_TOOLS: ReadonlySet<unknown> = new Set(['Edit', 'Write'])
const PLAIN_SESSION = /^[\w-]+$/
const LAST_STEP_COUNT = 12
const STEP_TEXT_CHARS = 120
const STEP_INPUT_KEYS = ['file_path', 'description', 'command', 'pattern', 'prompt'] as const
const ANY_LINE_BREAK = /\r\n?|[\n\p{Zl}\p{Zp}]/u

const REPO_ROOT = repositoryRoot(import.meta.dirname, '..', '..', '..', '..')
const HOOK_MEASURE_MODULE = path.join(REPO_ROOT, '.claude', 'hooks', 'eddies-measure.mjs')

interface HookTokens {
  input: number
  cacheWrite: number
  cacheRead: number
}

interface HookMeasure {
  SPEND_BASIS: string
  addTokens: (into: HookTokens, tokens: HookTokens) => HookTokens
  spentOf: (tokens: HookTokens) => number
  contextOf: (tokens: HookTokens) => number
  readTranscript: (root: string, transcript: string) => { tokens: HookTokens, last: HookTokens }
  sumTranscripts: (root: string, files: string[]) => HookTokens
  agentTranscriptsUnder: (dir: string) => string[]
}

function hookMeasure(): HookMeasure {
  return createRequire(import.meta.url)(HOOK_MEASURE_MODULE) as HookMeasure
}

export interface TranscriptCounters {
  input: number
  cache_write: number
  cache_read: number
}

interface TranscriptEntry {
  type?: unknown
  isMeta?: unknown
  isSidechain?: unknown
  timestamp?: unknown
  message?: {
    role?: unknown
    model?: unknown
    content?: unknown
    usage?: { input_tokens?: unknown, cache_creation_input_tokens?: unknown, cache_read_input_tokens?: unknown } | null
  }
}

export function entriesOf(text: string): TranscriptEntry[] {
  return text.split('\n').flatMap((line) => {
    try {
      const entry = JSON.parse(line) as unknown
      return entry !== null && typeof entry === 'object' ? [entry as TranscriptEntry] : []
    }
    catch {
      return []
    }
  })
}

function tokenCount(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : 0
}

function countersOf(entry: TranscriptEntry): TranscriptCounters | null {
  const usage = entry.message?.role === 'assistant' ? entry.message.usage : null
  if (usage == null || typeof usage !== 'object')
    return null
  return { input: tokenCount(usage.input_tokens), cache_write: tokenCount(usage.cache_creation_input_tokens), cache_read: tokenCount(usage.cache_read_input_tokens) }
}

export function findTranscript(home: string, session: string): string | null {
  const projects = path.join(home, '.claude', 'projects')
  return readdirSync(projects).map(project => path.join(projects, project, `${session}.jsonl`)).find(existsSync) ?? null
}

export function transcriptCounters(text: string): { start: TranscriptCounters | null, end: TranscriptCounters | null, startedAt: string | null } {
  const entries = entriesOf(text)
  const counters = entries.map(countersOf).filter(counter => counter !== null)
  const startedAt = entries.map(entry => entry.timestamp).find(stamp => typeof stamp === 'string') as string | undefined
  return { start: counters.at(0) ?? null, end: counters.at(-1) ?? null, startedAt: startedAt ?? null }
}

export function transcriptContext(text: string): number | null {
  const { end } = transcriptCounters(text)
  return end === null ? null : end.input + end.cache_write + end.cache_read
}

export function reportedContext(transcript: string): number | null {
  const usages = entriesOf(transcript).map(entry => entry.message?.role === 'assistant' ? entry.message.usage : null).filter(usage => usage != null && typeof usage === 'object')
  const last = usages.at(-1)
  const reports = [last?.input_tokens, last?.cache_creation_input_tokens, last?.cache_read_input_tokens].some(count => typeof count === 'number')
  return reports ? transcriptContext(transcript) : null
}

export function transcriptModel(text: string): string | null {
  const models = entriesOf(text).map(entry => entry.message?.role === 'assistant' ? entry.message.model : undefined)
  const model = models.filter(each => typeof each === 'string').at(-1)
  return typeof model === 'string' ? model : null
}

function isOwnerText(content: unknown): boolean {
  if (typeof content === 'string')
    return !content.startsWith('<')
  const parts = Array.isArray(content) ? content as { type?: unknown }[] : []
  return parts.some(part => part?.type === 'text') && !parts.some(part => part?.type === 'tool_result')
}

export function ownerMessagesOf(transcript: string): number {
  return entriesOf(transcript).filter(entry => entry.type === 'user' && entry.isMeta !== true && entry.isSidechain !== true && isOwnerText(entry.message?.content)).length
}

export function stoppedTasksOf(transcript: string): Set<string> {
  const stopped = new Set<string>()
  for (const entry of entriesOf(transcript)) {
    const content = entry.message?.content
    for (const use of (Array.isArray(content) ? content : []) as { type?: unknown, name?: unknown, input?: { task_id?: unknown } }[]) {
      if (use?.type === 'tool_use' && use.name === TASK_STOP && typeof use.input?.task_id === 'string')
        stopped.add(use.input.task_id)
    }
  }
  return stopped
}

export function spendBasis(): string {
  return hookMeasure().SPEND_BASIS
}

function subagentsDirOf(transcript: string): string {
  return path.join(transcript.replace(/\.jsonl$/, ''), 'subagents')
}

function subagentNameOf(file: string): string {
  const id = path.basename(file, '.jsonl')
  try {
    const meta = JSON.parse(readFileSync(file.replace(/\.jsonl$/, '.meta.json'), 'utf8')) as { agentType?: unknown } | null
    return typeof meta?.agentType === 'string' && meta.agentType !== '' ? meta.agentType : id
  }
  catch {
    return id
  }
}

export interface MeasuredSubagent {
  name: string
  context: number
  spent: number
  at: string
}

export function measuredSubagents(root: string, transcript: string): MeasuredSubagent[] {
  const measure = hookMeasure()
  return measure.agentTranscriptsUnder(subagentsDirOf(transcript)).map((file) => {
    const { tokens, last } = measure.readTranscript(root, file)
    return { name: subagentNameOf(file), context: measure.contextOf(last), spent: measure.spentOf(tokens), at: statSync(file).mtime.toISOString() }
  })
}

function spentWithAgents(root: string, transcript: string, parent: HookTokens): number {
  const measure = hookMeasure()
  const agents = measure.sumTranscripts(root, measure.agentTranscriptsUnder(subagentsDirOf(transcript)))
  return measure.spentOf(measure.addTokens({ ...parent }, agents))
}

export function measuredSpent(root: string, transcript: string): number {
  return spentWithAgents(root, transcript, hookMeasure().readTranscript(root, transcript).tokens)
}

export function measuredSession(root: string, transcript: string): { context: number, spent: number } {
  const measure = hookMeasure()
  const parent = measure.readTranscript(root, transcript)
  return { context: measure.contextOf(parent.last), spent: spentWithAgents(root, transcript, parent.tokens) }
}

export function clientHome(env: NodeJS.ProcessEnv): string {
  return env[CONFIG_DIR_VARIABLE] || path.join(os.homedir(), '.claude')
}

function projectDirOf(claudeHome: string, worktree: string): string {
  return path.join(claudeHome, 'projects', worktree.replace(/[^a-z0-9]/gi, '-'))
}

export function transcriptFile(claudeHome: string, worktree: string, session: string): string | null {
  return PLAIN_SESSION.test(session) ? path.join(projectDirOf(claudeHome, worktree), `${session}.jsonl`) : null
}

function reportedContextOf(usage: Record<string, unknown>): number | null {
  const parts = [usage.input_tokens, usage.cache_creation_input_tokens, usage.cache_read_input_tokens]
  return parts.every(part => typeof part === 'number') ? (parts as number[]).reduce((sum, part) => sum + part, 0) : null
}

export interface StartContext {
  firstTurn: number | null
  atMarker: number | null
}

function runsCommandWith(content: unknown, marker: string): boolean {
  const blocks = (Array.isArray(content) ? content : []) as { type?: unknown, name?: unknown, input?: { command?: unknown } }[]
  return blocks.some(block => block?.type === 'tool_use' && block.name === EXEC_TOOL && typeof block.input?.command === 'string' && block.input.command.includes(marker))
}

export function startContextOf(transcript: string, marker: string): StartContext {
  const reported = entriesOf(transcript).filter(entry => entry.message?.role === 'assistant' && entry.message.usage != null)
  const contextAt = (entry: TranscriptEntry | undefined): number | null => entry === undefined ? null : reportedContextOf(entry.message!.usage!)
  return { firstTurn: contextAt(reported.at(0)), atMarker: contextAt(reported.find(entry => runsCommandWith(entry.message!.content, marker))) }
}

function promptText(content: unknown): string {
  if (typeof content === 'string')
    return content
  return ((Array.isArray(content) ? content : []) as { type?: unknown, text?: unknown }[]).map(part => part?.type === 'text' && typeof part.text === 'string' ? part.text : '').join('')
}

export function firstPromptOf(transcript: string): string {
  const prompt = entriesOf(transcript).find(entry => entry.type === 'user' && entry.isMeta !== true && entry.isSidechain !== true)
  return promptText(prompt?.message?.content)
}

export function lastSessionPrompted(env: NodeJS.ProcessEnv, worktree: string, promptStart: string): string | null {
  const dir = projectDirOf(clientHome(env), worktree)
  if (!existsSync(dir))
    return null
  const newestFirst = readdirSync(dir).filter(name => name.endsWith('.jsonl')).map(name => path.join(dir, name)).sort((a, b) => statSync(b).mtimeMs - statSync(a).mtimeMs)
  return newestFirst.find(file => firstPromptOf(readFileSync(file, 'utf8')).startsWith(promptStart)) ?? null
}

export function textOf(file: string | null): string | null {
  return file !== null && existsSync(file) ? readFileSync(file, 'utf8') : null
}

export function clientTranscript(env: NodeJS.ProcessEnv, worktree: string, session: string): string | null {
  return textOf(transcriptFile(clientHome(env), worktree, session))
}

export function carryTranscript(env: NodeJS.ProcessEnv, session: string, from: string, to: string): boolean {
  const home = clientHome(env)
  const source = transcriptFile(home, from, session)
  const target = transcriptFile(home, to, session)
  if (source === null || target === null || source === target || !existsSync(source) || existsSync(target))
    return false
  mkdirSync(path.dirname(target), { recursive: true })
  copyFileSync(source, target)
  return true
}

export function hasClientTranscript(env: NodeJS.ProcessEnv, worktree: string, session: string): boolean {
  const file = transcriptFile(clientHome(env), worktree, session)
  return file !== null && existsSync(file)
}

function oneLine(text: string): string {
  return text.split(ANY_LINE_BREAK).join(' ').trim().slice(0, STEP_TEXT_CHARS)
}

function stepOf(block: Record<string, unknown>): string[] {
  if (block.type === 'text' && typeof block.text === 'string')
    return [oneLine(block.text)]
  if (block.type !== 'tool_use' || typeof block.name !== 'string')
    return []
  const input = (block.input ?? {}) as Record<string, unknown>
  const detail = STEP_INPUT_KEYS.map(key => input[key]).find(value => typeof value === 'string') as string | undefined
  return [detail === undefined ? block.name : `${block.name} ${oneLine(detail)}`]
}

export function lastSteps(transcript: string): string[] {
  return entriesOf(transcript).flatMap((entry) => {
    const content = entry.type === 'assistant' ? entry.message?.content : undefined
    return Array.isArray(content) ? (content as (Record<string, unknown> | null)[]).flatMap(block => block === null ? [] : stepOf(block)) : []
  }).filter(step => step !== '').slice(-LAST_STEP_COUNT)
}

export function clientLastSteps(env: NodeJS.ProcessEnv, worktree: string, session: string): string[] | null {
  const transcript = clientTranscript(env, worktree, session)
  return transcript === null ? null : lastSteps(transcript)
}

function editsAFile(content: unknown): boolean {
  return Array.isArray(content) && (content as { type?: unknown, name?: unknown }[]).some(block => block?.type === 'tool_use' && EDITING_TOOLS.has(block.name))
}

function budgetOf(transcript: string): ReadBudget {
  const reported = entriesOf(transcript).filter(entry => entry.message?.usage != null)
  const contextAt = (entry: TranscriptEntry | undefined): number | null => entry === undefined ? null : reportedContextOf(entry.message!.usage!)
  const startContext = contextAt(reported.at(0))
  const editContext = contextAt(reported.find(entry => editsAFile(entry.message!.content)))
  return { startContext, readBeforeEdit: startContext === null || editContext === null ? null : editContext - startContext }
}

function reportedSpend(root: string, transcript: string | null, budget: ReadBudget): Pick<ReadBudget, 'spent'> {
  if (transcript === null || budget.startContext === null)
    return {}
  try {
    return { spent: measuredSpent(root, transcript) }
  }
  catch {
    return {}
  }
}

export function readBudget(place: BudgetPlace): ReadBudget {
  const home = os.homedir()
  const projects = path.join(home, '.claude', 'projects')
  const transcript = existsSync(projects) ? findTranscript(home, place.session) : null
  const text = textOf(transcript) ?? ''
  const budget = budgetOf(text)
  const model = transcriptModel(text)
  return { ...budget, ...(model === null ? {} : { model }), ...reportedSpend(place.cwd, transcript, budget) }
}
