import type { GhCall, GhPort } from './gh.js'
import { PROCESS_GH_PORT } from './gh.js'

export const TECHNOLOGY_WORDS = ['endpoint', 'gh', 'headers'] as const

export interface GhResponse {
  status: number
  headers: Record<string, string>
  body: unknown
}

export type GitHub = (endpoint: string) => GhResponse

export const RATE_LIMIT_STATUSES = new Set([403, 429])
export const BUDGET_SPENT_STATUS = 429
export const NO_ANSWER_STATUS = 599

const FIRST_FAILING_STATUS = 400
const JOB_LOG = /\/actions\/jobs\/\d+\/logs$/
const PRINT_ESCAPE_SEQUENCES = '--allow-escape-sequences'

const STATUS_LINE = /^HTTP\/\S+\s+(\d{3})/

export function parseIncluded(output: string): GhResponse {
  const normalised = output.replace(/\r\n/g, '\n')
  const split = normalised.indexOf('\n\n')
  const head = split === -1 ? normalised : normalised.slice(0, split)
  const text = split === -1 ? '' : normalised.slice(split + 2).trim()
  const [statusLine = '', ...headerLines] = head.split('\n')
  const status = STATUS_LINE.exec(statusLine)
  if (status === null)
    throw new Error(`gh api printed no HTTP status line: ${statusLine}`)
  const headers: Record<string, string> = {}
  for (const line of headerLines) {
    const colon = line.indexOf(':')
    if (colon > 0)
      headers[line.slice(0, colon).trim().toLowerCase()] = line.slice(colon + 1).trim()
  }
  let body: unknown = text
  try {
    body = text === '' ? null : JSON.parse(text)
  }
  catch {}
  return { status: Number(status[1]), headers, body }
}

export type GitHubPut = (endpoint: string, fields: Record<string, string>) => GhResponse

export type CommandResult = { ok: boolean, status: number } | { ok: false, error: string } | { ok: true }

function technical(endpoint: string, result: GhCall): GhResponse {
  if (result.kind === 'failed' && result.cause === 'budget')
    return { status: BUDGET_SPENT_STATUS, headers: { 'retry-after': String(result.retryAfterSeconds ?? 0) }, body: { message: `gh api ${endpoint}: ${result.reason}` } }
  return { status: NO_ANSWER_STATUS, headers: {}, body: { message: result.kind === 'failed' ? `gh api ${endpoint}: ${result.reason}` : `gh api ${endpoint} printed nothing` } }
}

function namingItsAccount(response: GhResponse, result: GhCall): GhResponse {
  if (result.kind === 'ran' || result.ranUnder === undefined)
    return response
  const fields = typeof response.body === 'object' && response.body !== null ? response.body as { message?: unknown } : {}
  const said = typeof fields.message === 'string' ? `${fields.message}; ` : ''
  return { ...response, body: { ...fields, message: `${said}${result.ranUnder}` } }
}

function included(port: GhPort, cwd: string, args: string[], endpoint: string): GhResponse {
  const result = port.call(['api', '--include', ...args], { cwd })
  if (result.stdout.trim() === '')
    return technical(endpoint, result)
  try {
    const response = parseIncluded(result.stdout)
    return result.kind === 'failed' && response.status < FIRST_FAILING_STATUS ? technical(endpoint, result) : namingItsAccount(response, result)
  }
  catch (error) {
    return { status: NO_ANSWER_STATUS, headers: {}, body: { message: `gh api ${endpoint}: ${error instanceof Error ? error.message : String(error)}` } }
  }
}

export function ghApi(cwd: string, port: GhPort = PROCESS_GH_PORT): GitHub {
  return endpoint => included(port, cwd, ['--method', 'GET', ...(JOB_LOG.test(endpoint) ? [PRINT_ESCAPE_SEQUENCES] : []), endpoint], endpoint)
}

function withFields(method: 'PUT' | 'POST' | 'PATCH', cwd: string, port: GhPort): GitHubPut {
  return (endpoint, fields) => included(port, cwd, ['--method', method, endpoint, ...Object.entries(fields).flatMap(([key, value]) => ['-f', `${key}=${value}`])], endpoint)
}

export function ghApiPut(cwd: string, port: GhPort = PROCESS_GH_PORT): GitHubPut {
  return withFields('PUT', cwd, port)
}

export function ghApiPost(cwd: string, port: GhPort = PROCESS_GH_PORT): GitHubPut {
  return withFields('POST', cwd, port)
}

export function ghApiPatch(cwd: string, port: GhPort = PROCESS_GH_PORT): GitHubPut {
  return withFields('PATCH', cwd, port)
}
