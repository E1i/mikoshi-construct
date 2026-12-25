import type { Denial, JournalChange, SessionJournal, SessionPlace, SessionReading, ToolUse, Usage } from '../contract.js'
import path from 'node:path'
import process from 'node:process'
import { clientTranscript, entriesOf, EXEC_TOOL, lastSteps, reportedContext, textOf, transcriptModel } from './transcript.js'

const WRITE_TOOL = 'Write'
const WRITING_TOOLS: ReadonlySet<string> = new Set(['Edit', 'MultiEdit', WRITE_TOOL, 'NotebookEdit'])
const JOURNALED_TOOLS: ReadonlySet<string> = new Set([WRITE_TOOL, 'Edit', EXEC_TOOL])

interface CommandRun {
  startedAt: number
  endedAt: number
}

export interface CommandJournal extends SessionJournal {
  start: number
  commandRuns: readonly CommandRun[]
}

interface JournaledUse {
  id: string
  name: string
  input: Record<string, unknown>
  at: number
}

interface JournaledResult {
  failed: boolean
  at: number
}

function blocksOf(entry: Record<string, unknown>): Record<string, unknown>[] {
  const message = entry.message as { content?: unknown } | undefined
  return Array.isArray(message?.content) ? message.content.filter(block => block !== null && typeof block === 'object') : []
}

function changeOf(use: JournaledUse, at: number): JournalChange | null {
  const { input } = use
  if (use.name === WRITE_TOOL)
    return typeof input.content === 'string' ? { kind: 'write', content: input.content, at } : null
  if (typeof input.old_string !== 'string' || typeof input.new_string !== 'string')
    return null
  return { kind: 'edit', oldString: input.old_string, newString: input.new_string, replaceAll: input.replace_all === true, at }
}

export function parseSessionJournal(text: string, worktree: string): CommandJournal {
  const uses: JournaledUse[] = []
  const results = new Map<string, JournaledResult>()
  let start = Number.POSITIVE_INFINITY
  let end = Number.NEGATIVE_INFINITY
  for (const line of text.split('\n')) {
    if (line.trim() === '')
      continue
    const entry = JSON.parse(line) as Record<string, unknown>
    const at = typeof entry.timestamp === 'string' ? Date.parse(entry.timestamp) : Number.NaN
    if (!Number.isNaN(at)) {
      start = Math.min(start, at)
      end = Math.max(end, at)
    }
    for (const block of blocksOf(entry)) {
      if (entry.type === 'assistant' && block.type === 'tool_use' && typeof block.id === 'string' && typeof block.name === 'string' && JOURNALED_TOOLS.has(block.name))
        uses.push({ id: block.id, name: block.name, input: (block.input ?? {}) as Record<string, unknown>, at })
      if (entry.type === 'user' && block.type === 'tool_result' && typeof block.tool_use_id === 'string' && !Number.isNaN(at))
        results.set(block.tool_use_id, { failed: block.is_error === true, at })
    }
  }
  if (end === Number.NEGATIVE_INFINITY)
    throw new Error('the session journal holds no timestamped entry')
  const changes = new Map<string, JournalChange[]>()
  const commandRuns: CommandRun[] = []
  for (const use of uses) {
    const result = results.get(use.id)
    if (result === undefined)
      continue
    if (use.name === EXEC_TOOL) {
      if (use.input.run_in_background !== true)
        commandRuns.push({ startedAt: use.at, endedAt: result.at })
      continue
    }
    if (result.failed)
      continue
    const file = use.input.file_path
    if (typeof file !== 'string')
      continue
    const change = changeOf(use, result.at)
    if (change === null)
      continue
    const relative = path.relative(worktree, path.resolve(worktree, file))
    changes.set(relative, [...(changes.get(relative) ?? []), change])
  }
  return { start, end, changes, commandRuns }
}

function journalOf(transcript: string | null, cwd: string): CommandJournal | 'unreadable' {
  if (transcript === null)
    return 'unreadable'
  try {
    return parseSessionJournal(transcript, cwd)
  }
  catch {
    return 'unreadable'
  }
}

function numberOrNull(value: unknown): number | null {
  return typeof value === 'number' ? value : null
}

function stringOrNull(value: unknown): string | null {
  return typeof value === 'string' ? value : null
}

function nonEmpty(text: unknown): string | null {
  return typeof text === 'string' && text.trim() !== '' ? text.trim() : null
}

type RawEntry = Record<string, unknown>

function rawEntriesOf(text: string): RawEntry[] {
  return entriesOf(text) as RawEntry[]
}

function resultLineOf(entries: RawEntry[]): RawEntry | null {
  return entries.filter(entry => entry.type === 'result').at(-1) ?? null
}

function initModelOf(entries: RawEntry[]): string | null {
  const init = entries.find(entry => entry.type === 'system' && entry.subtype === 'init' && typeof entry.model === 'string')
  return init === undefined ? null : init.model as string
}

function usageOf(raw: unknown): Usage | null {
  if (raw === null || typeof raw !== 'object')
    return null
  const fields = raw as RawEntry
  const details = fields.output_tokens_details as RawEntry | null | undefined
  const reported = {
    input: numberOrNull(fields.input_tokens),
    cached: numberOrNull(fields.cache_read_input_tokens),
    cacheWrite: numberOrNull(fields.cache_creation_input_tokens),
    output: numberOrNull(fields.output_tokens),
    reasoning: numberOrNull(details?.thinking_tokens),
  }
  return reported as Usage
}

function denialsOf(result: RawEntry | null): Denial[] {
  const denials = Array.isArray(result?.permission_denials) ? result.permission_denials as unknown[] : []
  return denials.flatMap((denial) => {
    const fields = denial !== null && typeof denial === 'object' ? denial as RawEntry : null
    const input = fields?.tool_input
    if (input === null || typeof input !== 'object')
      return []
    const aimed = input as RawEntry
    return [{ tool: String(fields?.tool_name ?? ''), path: stringOrNull(aimed.file_path), command: stringOrNull(aimed.command), text: nonEmpty(aimed.content) ?? nonEmpty(result?.result) ?? '' }]
  })
}

function toolUseOf(block: { name?: unknown, input?: unknown }): ToolUse {
  const input = (block.input ?? {}) as RawEntry
  const name = String(block.name)
  return { kind: WRITING_TOOLS.has(name) ? 'write' : name === EXEC_TOOL ? 'exec' : 'other', command: stringOrNull(input.command), path: stringOrNull(input.file_path) }
}

function toolUsesOf(entries: RawEntry[]): ToolUse[] {
  return entries.flatMap((entry) => {
    const content = (entry.message as { content?: unknown } | null | undefined)?.content
    return Array.isArray(content) ? content.filter(item => item?.type === 'tool_use').map(toolUseOf) : []
  })
}

function timestampSpan(entries: RawEntry[]): number | null {
  const marks = entries.map(entry => typeof entry.timestamp === 'string' ? Date.parse(entry.timestamp) : Number.NaN).filter(mark => !Number.isNaN(mark))
  return marks.length < 2 ? null : Math.max(...marks) - Math.min(...marks)
}

function endOf(result: RawEntry | null): Pick<SessionReading, 'end' | 'failure'> {
  if (result === null)
    return { end: 'missing', failure: null }
  if (result.is_error !== true)
    return { end: 'completed', failure: null }
  return { end: 'failed', failure: nonEmpty(result.result) ?? nonEmpty(result.subtype) ?? 'the client reported an error and no text' }
}

function runEndOf(entries: RawEntry[], place: SessionPlace): Pick<SessionReading, 'end' | 'failure'> {
  if (entries.length > 0 || place.exitCode === null || place.exitCode === 0)
    return endOf(resultLineOf(entries))
  return { end: 'failed', failure: nonEmpty(textOf(place.stderrPath)) ?? `the client exited ${place.exitCode} with no stream and no error text` }
}

function clientSessionOf(entries: RawEntry[], place: SessionPlace): string | null {
  return nonEmpty(place.session) ?? nonEmpty(entries.find(entry => typeof entry.session_id === 'string')?.session_id)
}

export function readingOf(place: SessionPlace): SessionReading {
  const transcript = clientTranscript(process.env, place.cwd, place.session)
  const source = place.stdoutPath === null ? transcript : textOf(place.stdoutPath)
  const entries = rawEntriesOf(source ?? '')
  const result = resultLineOf(entries)
  return {
    ...runEndOf(entries, place),
    usage: usageOf(result?.usage),
    costUsd: numberOrNull(result?.total_cost_usd),
    turns: numberOrNull(result?.num_turns),
    durationMs: timestampSpan(entries),
    model: place.stdoutPath === null ? (transcript === null ? null : transcriptModel(transcript)) : initModelOf(entries),
    denials: denialsOf(result),
    toolUses: toolUsesOf(entries),
    journal: journalOf(transcript, place.cwd),
    lastSteps: transcript === null ? null : lastSteps(transcript),
    contextTokens: transcript === null ? null : reportedContext(transcript),
    clientSession: clientSessionOf(entries, place),
  }
}

export function rawUsageIn(stdoutPath: string): unknown | null {
  return resultLineOf(rawEntriesOf(textOf(stdoutPath) ?? ''))?.usage ?? null
}

export function resultTextIn(stdoutPath: string): string | null {
  const text = resultLineOf(rawEntriesOf(textOf(stdoutPath) ?? ''))?.result
  return typeof text === 'string' ? text : null
}
