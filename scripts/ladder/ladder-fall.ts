import type { ClientAdapter } from '../ports/client/contract.js'
import { readFileSync } from 'node:fs'
import { hostFaultInText } from '../ports/host-fault.js'
import { streamReading } from '../ports/session.js'

const LADDER_STOPS_THAT_ARE_NOT_FALLS = new Set(['done', 'base moved'])

export interface SessionEnding {
  result: string
  stderr: string
}

export function ladderStopIsCardFall(status: string, ending: SessionEnding): boolean {
  return !LADDER_STOPS_THAT_ARE_NOT_FALLS.has(status) && hostFaultInText(ending.result) === null && hostFaultInText(ending.stderr) === null
}

function stderrTextOf(stderrPath: string): string {
  try {
    return readFileSync(stderrPath, 'utf8')
  }
  catch {
    return ''
  }
}

function resultEntryOf(line: string): { type?: unknown, result?: unknown } | null {
  try {
    const entry: unknown = JSON.parse(line)
    return entry !== null && typeof entry === 'object' ? entry as { type?: unknown, result?: unknown } : null
  }
  catch {
    return null
  }
}

function resultEntryTextOf(reportPath: string): string {
  const entries = readFileSync(reportPath, 'utf8').split('\n').map(resultEntryOf)
  const result = entries.filter(entry => entry?.type === 'result').at(-1)
  return typeof result?.result === 'string' ? result.result : ''
}

function finalResultOf(client: ClientAdapter, reportPath: string): string {
  try {
    const reading = streamReading(client, reportPath)
    if (reading.end === 'missing')
      return ''
    return [...new Set([reading.failure ?? '', resultEntryTextOf(reportPath)])].filter(text => text !== '').join('\n')
  }
  catch {
    return ''
  }
}

export interface FallSessionPaths {
  reportPath: string
  stderrPath: string
}

export interface LadderStop extends FallSessionPaths {
  card: { id: number }
  sessionId: string
}

export type LadderFallRecorder = (card: number, kind: 'ladder-not-done', session: string) => void

export function sessionEndingOf(client: ClientAdapter, task: FallSessionPaths): SessionEnding {
  return { result: finalResultOf(client, task.reportPath), stderr: stderrTextOf(task.stderrPath) }
}

export function recordLadderStop(client: ClientAdapter, task: LadderStop, status: string, record: LadderFallRecorder): boolean {
  const fell = ladderStopIsCardFall(status, sessionEndingOf(client, task))
  if (fell)
    record(task.card.id, 'ladder-not-done', task.sessionId)
  return fell
}
