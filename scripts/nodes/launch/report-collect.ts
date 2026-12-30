import type { BusEvent } from '../../ports/bus-shapes.js'
import type { ClientAdapter, Measured, UsageLimit } from '../../ports/client/contract.js'
import type { LaunchBus, StartedCard } from './launch-executor.js'
import { existsSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { defaultBusPath } from '../../core/layout/bus-path.js'
import { messageOf } from '../../core/layout/errors.js'
import { exitCodePath, treeReportPath } from '../../core/session/places.js'
import { DROPPED_CONNECTION, isUnmeasured, undatedLimitRecheckAt, USAGE_LIMIT } from '../../ports/client/contract.js'
import { launchLogPath, startInTheLaunchLog } from './session-journal.js'

export const REPORT_MISSING = 'report-missing'

export const TREE_GATE_RUN_SPOOL = path.join('.construct', 'gate-runs.jsonl')

export type GateRunBus = Pick<LaunchBus, 'appendEvent' | 'openExisting'>

export type GateRunDrain
  = | { kind: 'drained', count: number }
    | { kind: 'kept', reason: string }

export function drainTreeGateRuns(worktree: string, append: (event: BusEvent) => void): GateRunDrain {
  const spool = path.join(worktree, TREE_GATE_RUN_SPOOL)
  if (!existsSync(spool))
    return { kind: 'drained', count: 0 }
  try {
    const events = readFileSync(spool, 'utf8').split('\n').filter(line => line.trim() !== '').map(line => JSON.parse(line) as BusEvent)
    events.forEach(append)
    rmSync(spool, { force: true })
    return { kind: 'drained', count: events.length }
  }
  catch (error) {
    return { kind: 'kept', reason: messageOf(error) }
  }
}

export function drainTreeGateRunsInto(bus: GateRunBus, worktree: string, busPath: string = defaultBusPath()): GateRunDrain {
  if (!existsSync(path.join(worktree, TREE_GATE_RUN_SPOOL)))
    return { kind: 'drained', count: 0 }
  if (!existsSync(busPath))
    return { kind: 'kept', reason: `no bus file at ${busPath}` }
  const db = bus.openExisting(busPath)
  try {
    return drainTreeGateRuns(worktree, event => bus.appendEvent(db, event))
  }
  finally {
    db.close()
  }
}

export type ReportCollection
  = | { kind: 'collected', tree: string, saved: string, gateRuns?: GateRunDrain }
    | { kind: 'absent', tree: string, gateRuns?: GateRunDrain }
    | { kind: 'unreadable', tree: string, reason: string, gateRuns?: GateRunDrain }

function removeFromTree(tree: string): void {
  rmSync(tree, { recursive: true, force: true })
}

function drainedOnCollection(bus: GateRunBus, worktree: string, busPath: string | undefined): GateRunDrain {
  try {
    return drainTreeGateRunsInto(bus, worktree, busPath)
  }
  catch (error) {
    return { kind: 'kept', reason: messageOf(error) }
  }
}

export function collectReport(bus: GateRunBus, worktree: string, saved: string, busPath?: string): ReportCollection {
  const gateRuns = drainedOnCollection(bus, worktree, busPath)
  const report = reportOf(worktree, saved)
  return gateRuns.kind === 'drained' && gateRuns.count === 0 ? report : { ...report, gateRuns }
}

function reportOf(worktree: string, saved: string): ReportCollection {
  const tree = treeReportPath(worktree)
  if (!existsSync(tree))
    return { kind: 'absent', tree }
  let text: string
  try {
    text = readFileSync(tree, 'utf8')
  }
  catch (error) {
    removeFromTree(tree)
    return { kind: 'unreadable', tree, reason: messageOf(error) }
  }
  if (text.trim() === '') {
    removeFromTree(tree)
    return { kind: 'unreadable', tree, reason: 'the file is empty' }
  }
  mkdirSync(path.dirname(saved), { recursive: true })
  writeFileSync(saved, text)
  removeFromTree(tree)
  return { kind: 'collected', tree, saved }
}

export function recordedExitCode(launchDir: string, cardId: number, sinceMs: number): string | null {
  const file = exitCodePath(launchDir, String(cardId))
  if (!existsSync(file) || statSync(file).mtimeMs < sinceMs)
    return null
  const code = readFileSync(file, 'utf8').trim()
  return code === '' ? null : code
}

export function missingReportDetail(cardId: number, collection: Exclude<ReportCollection, { kind: 'collected' }>, exitCode: string | null): string {
  const what = collection.kind === 'absent' ? 'no report was written there' : `the report cannot be read: ${collection.reason}`
  const exit = exitCode === null ? 'no exit code was recorded (the session was stopped or killed)' : `the session exited with code ${exitCode}`
  return `${REPORT_MISSING}: card #${cardId}: the shift report ${collection.tree}: ${what}; ${exit}`
}

export { USAGE_LIMIT } from '../../ports/client/contract.js'
export { launchLogPath, threadInTheLaunchLog } from './session-journal.js'

export interface UndatedLimit { undated: string, dropped?: string }

export type LimitWait = string | UndatedLimit

const WAITS_UNTIL = /\b(?:resets|looked at again) at (\d{4}-\d{2}-\d{2}T[\d:.]+Z)/

export function limitWaitOf(limit: Measured<UsageLimit>): Measured<LimitWait | null> {
  const reset = usageLimitResetOf(limit)
  return !isUnmeasured(limit) && isUnmeasured(reset) ? { undated: reset.unmeasured } : reset
}

export function usageLimitAtTheEnd(launchDir: string, client: Pick<ClientAdapter, 'measure' | 'reading'>, env: NodeJS.ProcessEnv): (card: Pick<StartedCard, 'session' | 'worktree'>, start: { cardId: number }) => Measured<LimitWait | null> {
  return ({ session, worktree: cwd }, { cardId }) => {
    const { usageLimit, mayBeTriedAgain, failure } = client.reading({ session, cwd, stdoutPath: launchLogPath(launchDir, cardId), stdoutFrom: startInTheLaunchLog(launchDir, cardId, session), stderrPath: null, exitCode: null })
    if (mayBeTriedAgain)
      return { undated: 'a dropped connection names no time to come back', dropped: failure ?? 'the client gave no text' }
    return limitWaitOf(usageLimit ?? client.measure({ session, cwd, env }).usageLimit)
  }
}

export function waitCodeOf(wait: LimitWait): typeof USAGE_LIMIT | typeof DROPPED_CONNECTION {
  return typeof wait !== 'string' && wait.dropped !== undefined ? DROPPED_CONNECTION : USAGE_LIMIT
}

export function limitWaitWords(wait: LimitWait): string {
  if (typeof wait === 'string')
    return `${USAGE_LIMIT}: the limit resets at ${wait}`
  return wait.dropped === undefined ? `${USAGE_LIMIT}: its reset is not known (${wait.undated})` : `${DROPPED_CONNECTION}: ${wait.dropped}`
}

export function waitsForTheConnection(detail: string): boolean {
  return detail.startsWith(`${DROPPED_CONNECTION}: `)
}

export function isLimitWait(limit: Measured<LimitWait | null>): limit is LimitWait {
  return limit !== null && !isUnmeasured(limit)
}

export function usageLimitResetOf(limit: Measured<UsageLimit>): Measured<string | null> {
  if (isUnmeasured(limit))
    return limit
  return limit.kind === 'reached' ? limit.resetsAt : null
}

export function usageLimitDetail(cardId: number, session: string, wait: LimitWait, now: Date): string {
  if (typeof wait !== 'string' && wait.dropped !== undefined)
    return `${DROPPED_CONNECTION}: card #${cardId} session ${session} lost its connection (${wait.dropped}); the card is looked at again at ${undatedLimitRecheckAt(now)}, and is launched again then with no fault and nothing taken from its requeue budget`
  const until = typeof wait === 'string' ? `the limit resets at ${wait}` : `its reset is not known (${wait.undated}), and the card is looked at again at ${undatedLimitRecheckAt(now)}`
  return `${USAGE_LIMIT}: card #${cardId} session ${session} ended on the account's usage limit; ${until}, no session starts before then, and the card is launched again after it with no fault and nothing taken from its requeue budget`
}

export function usageLimitResetIn(detail: string): string | null {
  return WAITS_UNTIL.exec(detail)?.[1] ?? null
}
