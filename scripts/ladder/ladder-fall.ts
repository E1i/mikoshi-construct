import { readFileSync } from 'node:fs'
import { resultTextIn } from '../ports/client/claude/session-journal.js'
import { hostFaultInText } from '../ports/host-fault.js'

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

function finalResultOf(reportPath: string): string {
  try {
    return resultTextIn(reportPath) ?? ''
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

export function sessionEndingOf(task: FallSessionPaths): SessionEnding {
  return { result: finalResultOf(task.reportPath), stderr: stderrTextOf(task.stderrPath) }
}

export function recordLadderStop(task: LadderStop, status: string, record: LadderFallRecorder): boolean {
  const fell = ladderStopIsCardFall(status, sessionEndingOf(task))
  if (fell)
    record(task.card.id, 'ladder-not-done', task.sessionId)
  return fell
}
