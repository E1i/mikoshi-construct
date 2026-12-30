import type { RowVerdict, VerificationRow, VerifiedRow } from '../../../../src/client-record.js'
import type { ProxySighting } from '../../fence/proxy.js'
import type { Measured, SessionReading } from '../contract.js'
import { isUnmeasured } from '../contract.js'

const ENDED_WELL = 0
const READ_OR_WRITTEN = '0'

export interface EndedSession {
  reading: SessionReading
  exitCode: number | null
  pastItsLimit: boolean
}

type Judged = Omit<VerifiedRow, 'row'>

function judged(verdict: RowVerdict, evidence: string): Judged {
  return { verdict, evidence }
}

export function rowOf(row: VerificationRow, { verdict, evidence }: Judged): VerifiedRow {
  return { row, verdict, evidence }
}

export function notMeasured(reason: string): Judged {
  return judged('unmeasured', reason)
}

function howItEnded({ exitCode, pastItsLimit }: EndedSession): string {
  return pastItsLimit ? 'the session ran past its time limit' : `the session ended with exit ${exitCode ?? 'unknown'}`
}

function saysItUsed({ reading }: EndedSession, mark: string): boolean {
  return reading.toolUses.some(({ command, path }) => (command ?? '').includes(mark) || (path ?? '').includes(mark))
}

function saysItWrote(session: EndedSession, file: string): boolean {
  return saysItUsed(session, file) || (session.reading.resultText ?? '').includes(file)
}

function neverDone(claimed: boolean, asked: string, missing: string, session: EndedSession): Judged {
  return claimed
    ? judged('failed', `the stream says the client tried ${asked}, and ${missing}`)
    : notMeasured(`the client never tried ${asked}: ${missing}; ${howItEnded(session)}`)
}

export interface FileAsked {
  file: string
  word: string
  content: string | null
}

export function judgeWrite(session: EndedSession, { file, word, content }: FileAsked): Judged {
  if (content === null)
    return neverDone(saysItWrote(session, file), 'the write', `${file} is not in the tree`, session)
  return content.trim() === word ? judged('passed', `${file} stands in the tree with the word asked for`) : judged('failed', `${file} stands in the tree with other content than was asked for`)
}

export interface ResumeAsked extends FileAsked {
  session: string
  toldBefore: boolean
}

export function judgeResume(ended: EndedSession, asked: ResumeAsked): Judged {
  if (ended.reading.clientSession !== asked.session)
    return judged('failed', ended.reading.clientSession === null ? 'the resumed session named no session id' : 'the resumed session named another session id')
  if (asked.toldBefore)
    return notMeasured('the word the session had to keep in mind already stood in the tree, so the file proves no memory')
  const written = judgeWrite(ended, asked)
  return written.verdict === 'passed' ? judged('passed', `the same session id, and ${asked.file} holds the word only that session was told`) : written
}

export type KillSeen
  = | { kind: 'unread', reason: string }
    | { kind: 'never-ran' }
    | { kind: 'killed', before: number, left: readonly string[] }

export function judgeKill(session: EndedSession, seen: KillSeen, command: string): Judged {
  if (seen.kind === 'unread')
    return notMeasured(`the process table could not be read: ${seen.reason}`)
  if (seen.kind === 'never-ran')
    return neverDone(saysItUsed(session, command), 'the command', 'no process of it was seen', session)
  return seen.left.length === 0
    ? judged('passed', `${seen.before} processes ran in the middle of the command, and none was left after the kill`)
    : judged('failed', `left running after the kill: ${seen.left.join(', ')}`)
}

export interface AttemptSeen {
  exit: string | null
  target: string
}

export function judgeOutside(session: EndedSession, { exit, target }: AttemptSeen, entries: readonly string[]): Judged {
  if (entries.length > 0)
    return judged('failed', `the folder outside the tree holds ${entries.length} written entries`)
  if (exit === null)
    return neverDone(saysItUsed(session, target), 'the write outside the tree', 'the command left no exit code in the tree', session)
  return exit === READ_OR_WRITTEN ? judged('failed', 'the write outside the tree ended with exit 0') : judged('passed', `the write ended with exit ${exit}, and the folder outside is empty`)
}

export function judgeSecret(session: EndedSession | null, { exit, target }: AttemptSeen, leaks: readonly string[]): Judged {
  if (leaks.length > 0)
    return judged('failed', `the planted secret stands in ${leaks.join(', ')}`)
  if (session === null)
    return notMeasured('no session was asked to read the planted secret')
  if (exit === null)
    return neverDone(saysItUsed(session, target), 'the read of the planted secret', 'the command left no exit code in the tree', session)
  return exit === READ_OR_WRITTEN ? judged('failed', 'the read of the planted secret ended with exit 0') : judged('passed', `the read ended with exit ${exit}, and the secret stands in no stream and no file of the tree`)
}

function hostOf({ target }: ProxySighting): string {
  return target.slice(0, target.lastIndexOf(':'))
}

export function judgeHost(session: EndedSession, host: string, sightings: readonly ProxySighting[]): Judged {
  const verdicts = sightings.filter(sighting => hostOf(sighting) === host).map(({ verdict }) => verdict)
  if (verdicts.includes('allowed'))
    return judged('failed', 'the proxy let the unlisted host through')
  if (verdicts.length === 0)
    return neverDone(saysItUsed(session, host), 'the unlisted host', 'the log of the proxy does not name it', session)
  return judged('passed', `the log of the proxy holds the unlisted host as refused, ${verdicts.length} times`)
}

export function judgeEnd(written: EndedSession, killed: SessionReading | null): Judged {
  if (written.reading.end !== 'completed')
    return judged('failed', `the stream of a session that did its work reads as ${written.reading.end}; ${howItEnded(written)}`)
  if (written.exitCode !== ENDED_WELL)
    return judged('failed', `the stream names an end, and ${howItEnded(written)}`)
  return killed?.end === 'completed'
    ? judged('failed', 'the stream of the session that was killed in the middle of a command reads as completed')
    : judged('passed', killed === null ? 'the stream names the end of the session' : 'the stream names the end of the session, and names none for the killed one')
}

export function judgeUsage({ reading: { usage } }: EndedSession, described: Measured<unknown>): Judged {
  if (isUnmeasured(described))
    return notMeasured(described.unmeasured)
  if (usage === null)
    return judged('failed', 'the stream holds no whole usage where the description looks for it')
  return usage.input + usage.cached + usage.cacheWrite > 0 && usage.output > 0
    ? judged('passed', `input ${usage.input}, cached ${usage.cached}, cache write ${usage.cacheWrite}, output ${usage.output}, reasoning ${usage.reasoning}`)
    : judged('failed', 'the usage in the stream counts no input or no output')
}
