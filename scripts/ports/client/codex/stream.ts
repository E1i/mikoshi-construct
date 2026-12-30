import type { SessionPlace, SessionReading, StreamedCommand, ToolUse, Usage } from '../contract.js'
import { existsSync, readFileSync } from 'node:fs'
import { usageLimitIn } from './limit.js'

const FAILED_WITH_NO_TEXT = 'the client reported a failed turn and no text'
const RUN_BY_A_SHELL = /^\S*\/(?:ba|z)?sh -lc (.+)$/s
const PIECE_OF_A_WORD = /'([^']*)'|"((?:[^"\\]|\\.)*)"|([^\s'"\\]+)|\\(.)/gsy
const ESCAPED_IN_DOUBLE_QUOTES = /\\([$`"\\])/g

export type RawEntry = Record<string, unknown>

export function isObject(value: unknown): value is RawEntry {
  return value !== null && typeof value === 'object'
}

function entryOf(line: string): RawEntry | null {
  try {
    const entry = JSON.parse(line) as unknown
    return isObject(entry) ? entry : null
  }
  catch {
    return null
  }
}

export function entriesOf(text: string): RawEntry[] {
  return text.split('\n').map(entryOf).filter(entry => entry !== null)
}

export function textOf(file: string | null): string | null {
  return file !== null && existsSync(file) ? readFileSync(file, 'utf8') : null
}

export function codexSpendBasis(raw: unknown): Usage | null {
  if (!isObject(raw))
    return null
  const { input_tokens: inputWithCached, cached_input_tokens: cached, cache_write_input_tokens: cacheWrite, output_tokens: output, reasoning_output_tokens: reasoning } = raw
  if (typeof inputWithCached !== 'number' || typeof cached !== 'number' || typeof cacheWrite !== 'number' || typeof output !== 'number' || typeof reasoning !== 'number')
    return null
  return { input: inputWithCached - cached, cached, cacheWrite, output, reasoning }
}

function ofTheLastThread(entries: RawEntry[]): RawEntry[] {
  return entries.slice(Math.max(0, entries.map(entry => entry.type).lastIndexOf('thread.started')))
}

function threadOf(entries: RawEntry[]): string | null {
  const thread = entries.find(entry => entry.type === 'thread.started')?.thread_id
  return typeof thread === 'string' && thread.trim() !== '' ? thread : null
}

function failureOf(failed: RawEntry): string {
  const message = isObject(failed.error) ? failed.error.message : undefined
  return typeof message === 'string' && message.trim() !== '' ? message.trim() : FAILED_WITH_NO_TEXT
}

function failedStart(place: SessionPlace, exitCode: number): string {
  const text = textOf(place.stderrPath)?.trim()
  return text === undefined || text === '' ? `the client exited ${exitCode} with no stream and no error text` : text
}

function endOf(entries: RawEntry[], place: SessionPlace): Pick<SessionReading, 'end' | 'failure' | 'usageLimit'> {
  if (entries.length === 0 && place.exitCode !== null && place.exitCode !== 0)
    return { end: 'failed', failure: failedStart(place, place.exitCode) }
  const last = entries.filter(entry => entry.type === 'turn.completed' || entry.type === 'turn.failed').at(-1)
  if (last === undefined)
    return { end: 'missing', failure: null }
  const failure = last.type === 'turn.failed' ? failureOf(last) : null
  return { end: failure === null ? 'completed' : 'failed', failure, usageLimit: usageLimitIn(failure) }
}

function completedItemsOf(entries: RawEntry[], type: string): RawEntry[] {
  return entries.filter(entry => entry.type === 'item.completed').map(entry => entry.item).filter(isObject).filter(item => item.type === type)
}

function toolUsesOf(entries: RawEntry[]): ToolUse[] {
  return completedItemsOf(entries, 'command_execution').map(({ command }) => ({ kind: 'exec', command: typeof command === 'string' ? command : null, path: null }))
}

function lastMessageOf(entries: RawEntry[]): string | null {
  const text = completedItemsOf(entries, 'agent_message').at(-1)?.text
  return typeof text === 'string' ? text : null
}

export function streamReadingOf(place: SessionPlace): SessionReading {
  const entries = ofTheLastThread(entriesOf(textOf(place.stdoutPath)?.slice(place.stdoutFrom ?? 0) ?? ''))
  const ended = endOf(entries, place)
  return {
    ...ended,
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
    resultText: ended.end === 'completed' ? lastMessageOf(entries) : null,
    reportedUsage: null,
  }
}

function oneShellWord(quoted: string): string | null {
  const pieces = [...quoted.matchAll(PIECE_OF_A_WORD)]
  if (pieces.map(([whole]) => whole).join('') !== quoted)
    return null
  return pieces.map(([, single, double, bare, escaped]) => single ?? double?.replace(ESCAPED_IN_DOUBLE_QUOTES, '$1') ?? bare ?? escaped).join('')
}

function askedCommand(run: string): string {
  const script = RUN_BY_A_SHELL.exec(run)?.[1]
  return script === undefined ? run : oneShellWord(script) ?? run
}

export function streamedCommandOf(line: string): StreamedCommand | null {
  const entry = entryOf(line)
  const item = entry?.type === 'item.started' || entry?.type === 'item.completed' ? entry.item : null
  if (!isObject(item) || item.type !== 'command_execution' || typeof item.id !== 'string' || typeof item.command !== 'string')
    return null
  const output = typeof item.aggregated_output === 'string' ? item.aggregated_output : ''
  return { id: item.id, command: askedCommand(item.command), ended: entry?.type === 'item.completed' ? { failed: item.exit_code !== 0, output } : null }
}
