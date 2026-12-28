import type { Usage } from './usage.js'
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import path from 'node:path'

export const EDDIES_JOURNAL_FILE = '.construct/eddies.jsonl'
export const EDDIES_STATE_DIR = '.construct/eddies.d'

const JOURNAL_VERSION = 1
const SPEND_EVENTS: readonly unknown[] = ['budget-warn', 'budget-stop']
const SPEND_LEVEL = 'session-spend'
const STATE_SUFFIX = '.json'

export type EddiesTokens = Pick<Usage, 'input' | 'cacheWrite' | 'cacheRead'>

export interface EddiesTranscripts {
  transcripts: number
  tokens: EddiesTokens
}

export interface EddiesSession {
  session: string
  spent: number
  limit: number
  at: string
}

export interface MalformedEddiesLine {
  line: number
  reason: string
}

export type EddiesSummary
  = | { status: 'not recorded' }
    | {
      status: 'recorded'
      measured: EddiesTranscripts | null
      unreadStates: number
      sessions: EddiesSession[]
      malformed: MalformedEddiesLine[]
    }

function parsed(text: string): Record<string, unknown> | null {
  try {
    const value = JSON.parse(text) as unknown
    return value != null && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : null
  }
  catch {
    return null
  }
}

function isCount(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0
}

function tokensOf(input: unknown, cacheWrite: unknown, cacheRead: unknown): EddiesTokens | null {
  return isCount(input) && isCount(cacheWrite) && isCount(cacheRead) ? { input, cacheWrite, cacheRead } : null
}

function tokensOfRequest(value: unknown): EddiesTokens | null {
  if (!Array.isArray(value))
    return null
  const [, input, cacheWrite, cacheRead] = value as unknown[]
  return tokensOf(input, cacheWrite, cacheRead)
}

function tokensOfAnonymous(value: unknown): EddiesTokens | null {
  if (value == null || typeof value !== 'object')
    return null
  const { input, cacheWrite, cacheRead } = value as Record<string, unknown>
  return tokensOf(input, cacheWrite, cacheRead)
}

function summed(parts: EddiesTokens[]): EddiesTokens {
  return parts.reduce((total, part) => ({
    input: total.input + part.input,
    cacheWrite: total.cacheWrite + part.cacheWrite,
    cacheRead: total.cacheRead + part.cacheRead,
  }), { input: 0, cacheWrite: 0, cacheRead: 0 })
}

function tokensOfState(text: string): EddiesTokens | null {
  const state = parsed(text)
  if (state == null || !Array.isArray(state.requests))
    return null
  const parts = [tokensOfAnonymous(state.anonymous), ...state.requests.map(tokensOfRequest)]
  const read = parts.filter(part => part != null)
  return read.length === parts.length ? summed(read) : null
}

function stateFilesIn(directory: string): string[] {
  if (!existsSync(directory))
    return []
  return readdirSync(directory, { withFileTypes: true })
    .filter(entry => entry.isFile() && entry.name.endsWith(STATE_SUFFIX))
    .map(entry => path.join(directory, entry.name))
}

function spendLineOf(line: Record<string, unknown>): EddiesSession | string {
  if (line.v !== JOURNAL_VERSION)
    return `version ${String(line.v)} is not ${JOURNAL_VERSION}`
  if (typeof line.session_id !== 'string' || line.session_id === '')
    return 'no session'
  if (!isCount(line.spent) || !isCount(line.limit))
    return 'spent or limit is not a number'
  if (typeof line.at !== 'string')
    return 'no time'
  return { session: line.session_id, spent: line.spent, limit: line.limit, at: line.at }
}

function readSessions(file: string): { sessions: EddiesSession[], malformed: MalformedEddiesLine[] } {
  const latest = new Map<string, EddiesSession>()
  const malformed: MalformedEddiesLine[] = []
  const lines = existsSync(file) ? readFileSync(file, 'utf8').split('\n') : []
  for (const [index, text] of lines.entries()) {
    if (text.trim() === '')
      continue
    const line = parsed(text)
    if (line != null && (line.level !== SPEND_LEVEL || !SPEND_EVENTS.includes(line.event)))
      continue
    const reading = line == null ? 'not a JSON object' : spendLineOf(line)
    if (typeof reading === 'string')
      malformed.push({ line: index + 1, reason: reading })
    else
      latest.set(reading.session, reading)
  }
  return { sessions: [...latest.values()], malformed }
}

export function readEddies(root: string): EddiesSummary {
  const journal = path.join(root, EDDIES_JOURNAL_FILE)
  const states = stateFilesIn(path.join(root, EDDIES_STATE_DIR)).map(file => tokensOfState(readFileSync(file, 'utf8')))
  if (states.length === 0 && !existsSync(journal))
    return { status: 'not recorded' }
  const read = states.filter(tokens => tokens != null)
  return {
    status: 'recorded',
    measured: read.length === 0 ? null : { transcripts: read.length, tokens: summed(read) },
    unreadStates: states.length - read.length,
    ...readSessions(journal),
  }
}
