import type { Measured, MeasuredSubagent, TokenCounters, TranscriptPlace } from '../contract.js'
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { createRequire } from 'node:module'
import os from 'node:os'
import path from 'node:path'
import { repositoryRoot } from '../../../core/layout/built-entry.js'

export const CONFIG_DIR_VARIABLE = 'CLAUDE_CONFIG_DIR'
export const EXEC_TOOL = 'Bash'
export const TASK_STOP = 'TaskStop'
export const NO_REPLY = 'no reply of the session reports its tokens'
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
  readTranscript: (root: string, transcript: string) => { tokens: HookTokens, first: HookTokens | null, last: HookTokens }
  sumTranscripts: (root: string, files: string[]) => HookTokens
  agentTranscriptsUnder: (dir: string) => string[]
}

function hookMeasure(): HookMeasure {
  return createRequire(import.meta.url)(HOOK_MEASURE_MODULE) as HookMeasure
}

type ReportedUsage = Record<string, unknown>

interface TranscriptEntry {
  type?: unknown
  isMeta?: unknown
  isSidechain?: unknown
  timestamp?: unknown
  message?: {
    role?: unknown
    model?: unknown
    content?: unknown
    usage?: ReportedUsage | null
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

function tokenCount(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : null
}

function countersIn(usage: ReportedUsage | null | undefined): TokenCounters | null {
  const input = tokenCount(usage?.input_tokens)
  const cacheWrite = tokenCount(usage?.cache_creation_input_tokens)
  const cacheRead = tokenCount(usage?.cache_read_input_tokens)
  return input === null || cacheWrite === null || cacheRead === null ? null : { input, cache_write: cacheWrite, cache_read: cacheRead }
}

export function contextOfCounters(counters: TokenCounters): number {
  return counters.input + counters.cache_write + counters.cache_read
}

function contextIn(entry: TranscriptEntry | undefined): number | null {
  const counters = countersIn(entry?.message?.usage)
  return counters === null ? null : contextOfCounters(counters)
}

function repliesWithUsage(entries: TranscriptEntry[]): TranscriptEntry[] {
  return entries.filter(entry => entry.message?.role === 'assistant' && entry.message.usage != null && typeof entry.message.usage === 'object')
}

function newestFirst(files: string[]): string[] {
  return files.map(file => ({ file, at: statSync(file).mtimeMs })).sort((a, b) => b.at - a.at).map(({ file }) => file)
}

function transcriptsNamed(home: string, session: string): string[] {
  const projects = path.join(home, 'projects')
  if (!PLAIN_SESSION.test(session) || !existsSync(projects))
    return []
  return readdirSync(projects).map(project => path.join(projects, project, `${session}.jsonl`)).filter(existsSync)
}

export function findTranscript({ env, session, cwd }: TranscriptPlace): string | null {
  const home = clientHome(env)
  const own = transcriptFile(home, cwd, session)
  return own !== null && existsSync(own) ? own : newestFirst(transcriptsNamed(home, session)).at(0) ?? null
}

export function transcriptCounters(text: string): { start: TokenCounters | null, end: TokenCounters | null, startedAt: string | null } {
  const entries = entriesOf(text)
  const replies = repliesWithUsage(entries)
  const startedAt = entries.map(entry => entry.timestamp).find(stamp => typeof stamp === 'string') as string | undefined
  return { start: countersIn(replies.at(0)?.message?.usage), end: countersIn(replies.at(-1)?.message?.usage), startedAt: startedAt ?? null }
}

export function transcriptContext(text: string): number | null {
  return contextIn(repliesWithUsage(entriesOf(text)).at(-1))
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

export function subagentsDirOf(transcript: string): string {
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

interface MeasuredFigures {
  context: Measured<number>
  spent: Measured<number>
}

const NO_FIGURES: MeasuredFigures = { context: { unmeasured: NO_REPLY }, spent: { unmeasured: NO_REPLY } }

export function measuredSubagents(root: string, transcript: string): MeasuredSubagent[] {
  const measure = hookMeasure()
  return measure.agentTranscriptsUnder(subagentsDirOf(transcript)).map((file) => {
    const { tokens, first, last } = measure.readTranscript(root, file)
    const figures = first === null ? NO_FIGURES : { context: measure.contextOf(last), spent: measure.spentOf(tokens) }
    return { name: subagentNameOf(file), ...figures, at: statSync(file).mtime.toISOString() }
  })
}

export function measuredSession(root: string, transcript: string): MeasuredFigures {
  const measure = hookMeasure()
  const { tokens, first, last } = measure.readTranscript(root, transcript)
  if (first === null)
    return NO_FIGURES
  const agents = measure.sumTranscripts(root, measure.agentTranscriptsUnder(subagentsDirOf(transcript)))
  return { context: measure.contextOf(last), spent: measure.spentOf(measure.addTokens({ ...tokens }, agents)) }
}

export function measuredSpent(root: string, transcript: string): Measured<number> {
  return measuredSession(root, transcript).spent
}

export function clientHome(env: NodeJS.ProcessEnv): string {
  return env[CONFIG_DIR_VARIABLE] || path.join(env.HOME || os.homedir(), '.claude')
}

function projectDirOf(claudeHome: string, worktree: string): string {
  return path.join(claudeHome, 'projects', worktree.replace(/[^a-z0-9]/gi, '-'))
}

export function transcriptFile(claudeHome: string, worktree: string, session: string): string | null {
  return PLAIN_SESSION.test(session) ? path.join(projectDirOf(claudeHome, worktree), `${session}.jsonl`) : null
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
  const reported = repliesWithUsage(entriesOf(transcript))
  return { firstTurn: contextIn(reported.at(0)), atMarker: contextIn(reported.find(entry => runsCommandWith(entry.message!.content, marker))) }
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
  const recorded = newestFirst(readdirSync(dir).filter(name => name.endsWith('.jsonl')).map(name => path.join(dir, name)))
  return recorded.find(file => firstPromptOf(readFileSync(file, 'utf8')).startsWith(promptStart)) ?? null
}

export function textOf(file: string | null): string | null {
  return file !== null && existsSync(file) ? readFileSync(file, 'utf8') : null
}

export function clientTranscript(place: TranscriptPlace): string | null {
  return textOf(findTranscript(place))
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

export function hasClientTranscript({ env, cwd, session }: TranscriptPlace): boolean {
  const file = transcriptFile(clientHome(env), cwd, session)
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

function editsAFile(content: unknown): boolean {
  return Array.isArray(content) && (content as { type?: unknown, name?: unknown }[]).some(block => block?.type === 'tool_use' && EDITING_TOOLS.has(block.name))
}

export function budgetOf(transcript: string): { startContext: number | null, readBeforeEdit: number | null } {
  const reported = entriesOf(transcript).filter(entry => entry.message?.usage != null)
  const startContext = contextIn(reported.at(0))
  const editContext = contextIn(reported.find(entry => editsAFile(entry.message!.content)))
  return { startContext, readBeforeEdit: startContext === null || editContext === null ? null : editContext - startContext }
}
