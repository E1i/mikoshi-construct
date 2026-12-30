import type { SessionPlace, SessionReading, StreamedCommand, ToolUse, Usage, UsageLimit } from '../contract.js'
import type { CommandAt, Conditions, FailureAt, FieldAt, LimitWords, StreamDescription, UsageAt } from './schema.js'
import { existsSync, readFileSync } from 'node:fs'
import { FENCE_ENDED_A_SILENT_CLIENT, FENCE_STARTS_THE_CLIENT, measuredOr } from '../contract.js'
import { resetOf } from '../reset-date.js'

export const FAILED_WITH_NO_TEXT = 'the client reported a failed turn and no text'

const WORD_GOES_ON = /^\w/

export type RawEntry = Record<string, unknown>

export function isObject(value: unknown): value is RawEntry {
  return value !== null && typeof value === 'object'
}

export function entryOf(line: string): RawEntry | null {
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

export function streamTextOf({ stdoutPath, stdoutFrom = 0, stdoutTo }: SessionPlace): string {
  return textOf(stdoutPath)?.slice(stdoutFrom, stdoutTo) ?? ''
}

export function failedStart(place: SessionPlace, exitCode: number): string {
  const text = textOf(place.stderrPath)?.trim()
  return text === undefined || text === '' ? `the client exited ${exitCode} with no stream and no error text` : text
}

function valueAt(entry: RawEntry, path: string): unknown {
  return path.split('.').reduce<unknown>((value, key) => isObject(value) && Object.hasOwn(value, key) ? value[key] : undefined, entry)
}

function textAt(entry: RawEntry, path: string): string | null {
  const text = valueAt(entry, path)
  return typeof text === 'string' ? text : null
}

function spokenAt(entry: RawEntry, path: string): string | null {
  const text = textAt(entry, path)?.trim() ?? ''
  return text === '' ? null : text
}

function meets(entry: RawEntry, conditions: Conditions): boolean {
  return Object.entries(conditions).every(([path, equal]) => valueAt(entry, path) === equal)
}

function linesOfTheLastStart(place: SessionPlace): string[] {
  const lines = streamTextOf(place).split('\n')
  return lines.slice(lines.lastIndexOf(FENCE_STARTS_THE_CLIENT) + 1)
}

function limitIn(words: LimitWords, failure: string | null): UsageLimit {
  const opening = words.openings.find(each => failure?.startsWith(each) && !WORD_GOES_ON.test(failure.slice(each.length)))
  if (failure === null || opening === undefined)
    return { kind: 'not-reached' }
  return { kind: 'reached', resetsAt: words.reset === null ? { unmeasured: `the description names no form of a reset date, and the client said: ${failure}` } : resetOf(words.reset, failure) }
}

type SessionEnd = Pick<SessionReading, 'end' | 'failure' | 'usageLimit' | 'mayBeTriedAgain'>

const ENDED_SILENT: SessionEnd = { end: 'failed', failure: FENCE_ENDED_A_SILENT_CLIENT, usageLimit: { kind: 'reached', resetsAt: { unmeasured: FENCE_ENDED_A_SILENT_CLIENT } } }

function limitSaid(stream: StreamDescription, failure: string | null): Pick<SessionEnd, 'usageLimit'> {
  const words = measuredOr(stream.limit, null)
  return words === null ? {} : { usageLimit: limitIn(words, failure) }
}

function failedOn(entry: RawEntry, { text, retryable }: FailureAt, stream: StreamDescription): SessionEnd {
  const failure = spokenAt(entry, text) ?? FAILED_WITH_NO_TEXT
  const limit = limitSaid(stream, failure)
  const again = limit.usageLimit?.kind !== 'reached' && retryable !== null && meets(entry, retryable)
  return { end: 'failed', failure, ...limit, ...(again ? { mayBeTriedAgain: true } : {}) }
}

function endOf(stream: StreamDescription, entries: readonly RawEntry[], place: SessionPlace): SessionEnd {
  if (entries.length === 0 && place.exitCode !== null && place.exitCode !== 0)
    return { end: 'failed', failure: failedStart(place, place.exitCode) }
  const failure = measuredOr(stream.failure, null)
  const ends = measuredOr(stream.end, [])
  const hasFailed = (entry: RawEntry): boolean => failure !== null && meets(entry, failure.when)
  const last = entries.filter(entry => hasFailed(entry) || ends.some(end => meets(entry, end))).at(-1)
  if (last === undefined)
    return { end: 'missing', failure: null }
  return failure !== null && hasFailed(last) ? failedOn(last, failure, stream) : { end: 'completed', failure: null, ...limitSaid(stream, null) }
}

function usageIn(entry: RawEntry, { cached: standsIn, counts }: UsageAt): Usage | null {
  const [input, cached, cacheWrite, output, reasoning] = [counts.input, counts.cached, counts.cacheWrite, counts.output, counts.reasoning].map(path => valueAt(entry, path))
  if (typeof input !== 'number' || typeof cached !== 'number' || typeof cacheWrite !== 'number' || typeof output !== 'number' || typeof reasoning !== 'number')
    return null
  return { input: standsIn === 'inside' ? input - cached : input, cached, cacheWrite, output, reasoning }
}

function bothUsages(one: Usage, other: Usage): Usage {
  return { input: one.input + other.input, cached: one.cached + other.cached, cacheWrite: one.cacheWrite + other.cacheWrite, output: one.output + other.output, reasoning: one.reasoning + other.reasoning }
}

function usageOf(described: UsageAt, entries: readonly RawEntry[]): Usage | null {
  const counted = entries.filter(entry => meets(entry, described.when)).map(entry => usageIn(entry, described))
  const taken = described.take === 'last' ? counted.slice(-1) : counted
  const whole = taken.filter(usage => usage !== null)
  return whole.length === 0 || whole.length < taken.length ? null : whole.reduce(bothUsages)
}

function toolUseIn(entry: RawEntry, commands: readonly CommandAt[], writes: readonly FieldAt[]): ToolUse[] {
  const command = commands.find(each => meets(entry, each.when))
  if (command !== undefined)
    return [{ kind: 'exec', command: textAt(entry, command.path), path: null }]
  const write = writes.find(each => meets(entry, each.when))
  return write === undefined ? [] : [{ kind: 'write', command: null, path: textAt(entry, write.path) }]
}

function firstSession({ when, path }: FieldAt, entries: readonly RawEntry[]): string | null {
  return entries.filter(entry => meets(entry, when)).map(entry => spokenAt(entry, path)).find(session => session !== null) ?? null
}

function lastMessage({ when, path }: FieldAt, entries: readonly RawEntry[]): string | null {
  const said = entries.filter(entry => meets(entry, when)).at(-1)
  return said === undefined ? null : textAt(said, path)
}

function givenOr<T, F>(value: T | null, read: (given: T) => F): F | null {
  return value === null ? null : read(value)
}

export function describedReading(stream: StreamDescription, place: SessionPlace): SessionReading {
  const lines = linesOfTheLastStart(place)
  const entries = entriesOf(lines.join('\n'))
  const ended = lines.includes(FENCE_ENDED_A_SILENT_CLIENT) ? ENDED_SILENT : endOf(stream, entries, place)
  const [commands, writes] = [measuredOr(stream.commands, []), measuredOr(stream.writes, [])]
  return {
    ...ended,
    usage: givenOr(measuredOr(stream.usage, null), usage => usageOf(usage, entries)),
    costUsd: null,
    turns: null,
    durationMs: null,
    model: null,
    denials: null,
    toolUses: entries.flatMap(entry => toolUseIn(entry, commands, writes)),
    journal: 'unreadable',
    lastSteps: null,
    contextTokens: null,
    clientSession: givenOr(measuredOr(stream.session, null), session => firstSession(session, entries)),
    resultText: ended.end === 'completed' ? givenOr(measuredOr(stream.message, null), message => lastMessage(message, entries)) : null,
    reportedUsage: null,
  }
}

export function describedCommand(stream: StreamDescription, line: string): StreamedCommand | null {
  const entry = entryOf(line)
  const described = entry === null ? undefined : measuredOr(stream.commands, []).find(each => meets(entry, each.when))
  if (entry === null || described === undefined || described.id === null || described.exit === null)
    return null
  const [id, command] = [textAt(entry, described.id), textAt(entry, described.path)]
  if (id === null || command === null)
    return null
  return { id, command, ended: { failed: valueAt(entry, described.exit) !== 0, output: givenOr(described.output, output => textAt(entry, output)) ?? '' } }
}
