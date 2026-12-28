import type { SmokeStep, StepRecord } from './consumer-smoke.js'

export const NEVER_RAN = 'the session never ran this command'

export const READING_DEFECT = 'the session worked and the smoke found no transcript of it to read: a defect of the smoke\'s reading, the step\'s outcome is unknown'

const GIT_REFUSAL = /^(?:error|fatal):.*/m

export function firstLine(output: string): string {
  return output.split('\n').map(line => line.trim()).find(line => line.length > 0) ?? 'no output'
}

export function gitRefusalOf(output: string): string | null {
  return GIT_REFUSAL.exec(output)?.[0].trim() ?? null
}

const EXIT_CODE_LINE = /^Exit code \d+$/

const ERROR_LINE = /^(?:error|fatal):/i

const REASON_LIMIT = 600

function reportedErrorOf(line: string): string | null {
  const [event] = parsedLines(line)
  if (!isObject(event))
    return ERROR_LINE.test(line) ? line : null
  const error = event.type === 'turn.failed' ? event.error : event
  const failed = event.type === 'turn.failed' || event.type === 'error'
  return failed && isObject(error) && typeof error.message === 'string' && error.message.trim().length > 0 ? error.message.trim() : null
}

export function failureReasonOf(output: string): string {
  const lines = output.split('\n').map(line => line.trim()).filter(line => line.length > 0 && !EXIT_CODE_LINE.test(line))
  const reported = lines.map(reportedErrorOf).filter(reason => reason !== null).at(-1)
  return (reported ?? (lines.join(' ') || firstLine(output))).slice(0, REASON_LIMIT)
}

interface ToolCall {
  id: string
  command: string
}

interface ToolResult {
  text: string
  isError: boolean
}

export function isObject(value: unknown): value is Record<string, unknown> {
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
