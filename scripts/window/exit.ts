import type { RoleStop, WindowEnd } from '../core/session/roles.js'
import type { ClientProcesses, Measured } from '../ports/client/contract.js'
import type { ProcessTable } from '../ports/process-table.js'
import type { ExitLine, ExitReadings, Reading, StopReason } from './eddies-measure.js'
import { statSync } from 'node:fs'
import path from 'node:path'
import process from 'node:process'
import { HANDOFF_WRITE_COMMAND, MIKO_COMMAND, MIKO_WATCH_COMMAND } from '../core/command-registry/owner-commands.js'
import { FACTORY_RUNTIME } from '../core/layout/factory-paths.js'
import { RAISED_STATUS } from '../core/session/roles.js'
import { isUnmeasured, unmeasuredNote } from '../ports/client/contract.js'
import { projectRootOfAnyClient } from '../ports/client/index.js'
import { rowsOf } from '../ports/process-table.js'
import { EXIT_REQUEST_VARIABLE, LOOP_PID_VARIABLE } from '../ports/session.js'
import { EDDIES_JOURNAL_FILE, exitLineOf, SESSION_EXIT_EVENT, stopReasonOf, UNKNOWN } from './eddies-measure.js'
import { MIKO_HANDOFF_NAME, PREFIX } from './loop.js'
import { cardTreeHomes } from './tab.js'

export { stopReasonOf }

export const FRESH_MS = 2 * 60 * 1000
export const LOOP_SCRIPT = path.normalize(FACTORY_RUNTIME.mikoLoopEntry)
export const BUILT_LOOP_SCRIPT = LOOP_SCRIPT.replace(/\.ts$/, '.js')
export const NOT_AT_A_STOP_CONDITION = `not at a stop condition: wait with ${MIKO_WATCH_COMMAND} --once --card <N> or take the next card`
export const TAB_THRESHOLD = 'in a tab window a threshold ends no session: continue in this session; compaction carries it on from the handoff (PreCompact insures it, SessionStart compact returns the continue prompt); nothing ended'
export const SANDBOX_REFUSAL = `outside the ${MIKO_COMMAND} loop the sandbox lets this command neither find nor signal any process: nothing ended; run the session under ${MIKO_COMMAND}`
const MESSAGES_BEFORE_THE_OWNER_SPOKE = 1

export type { StopReason }

export interface ProcessRow {
  pid: number
  ppid: number
  args: string
}

export interface MikoExitDeps {
  client: Pick<ClientProcesses, 'isClient'>
  pid: number
  table: () => ProcessRow[]
  handoffMtime: () => number | undefined
  now: () => number
  kill: (pid: number) => void
  loopRequest?: string
  requestEnd?: (request: string) => void
  err: (line: string) => void
  readings: () => ExitReadings
  recordExit: (line: ExitLine) => void
  handoff?: string
  status?: () => string | null
  raised?: boolean
  observeStop?: (stop: RoleStop) => void
  endWindow?: (end: WindowEnd) => void
  tab?: boolean
  liveAgents?: () => string[]
  subagents?: () => Measured<unknown>
  dirtyTrees?: () => string[]
  ownerMessages?: () => Measured<number>
  spendBasis?: () => Reading<string>
}

export function doneWaitsForTheOwner(): string {
  return `${MIKO_HANDOFF_NAME} says STATUS: DONE and the owner has not written in this session yet: wait for the owner's first message here and take its task, or end when the owner says so; nothing ended`
}

function atTheStop(reason: StopReason, readings: ExitReadings): string {
  return reason === 'core' ? `at a core change: main carries window-core v${readings.coreOnMain}, this session loaded v${readings.coreLoaded}` : `at the ${reason} limit`
}

function ownerHasNotSpoken(messages: Measured<number> | undefined): boolean {
  return messages !== undefined && !isUnmeasured(messages) && messages <= MESSAGES_BEFORE_THE_OWNER_SPOKE
}

export function chainRowsOf(table: ProcessTable): ProcessRow[] {
  return rowsOf(table.snapshot()).map(row => ({ pid: row.pid, ppid: row.ppid, args: row.command }))
}

export function ancestors(table: ProcessRow[], pid: number): ProcessRow[] {
  const byPid = new Map(table.map(row => [row.pid, row]))
  const chain: ProcessRow[] = []
  const seen = new Set<number>()
  let row = byPid.get(pid)
  while (row !== undefined && !seen.has(row.pid)) {
    seen.add(row.pid)
    chain.push(row)
    row = byPid.get(row.ppid)
  }
  return chain.slice(1)
}

export function sessionClaudeOf(client: Pick<ClientProcesses, 'isClient'>, table: () => ProcessRow[], pid: number): number | undefined {
  try {
    return ancestors(table(), pid).find(row => client.isClient(row.args))?.pid
  }
  catch {
    return undefined
  }
}

export function isMikoLoop(row: ProcessRow): boolean {
  return row.args.includes(LOOP_SCRIPT) || row.args.includes(BUILT_LOOP_SCRIPT)
}

function budgetWarnFinding(budgetWarned: Reading<boolean>): string {
  if (budgetWarned === UNKNOWN)
    return UNKNOWN
  return budgetWarned ? 'found' : 'not found'
}

export function notAtAStopRefusal(readings: ExitReadings): string {
  return `${NOT_AT_A_STOP_CONDITION}; read context ${readings.context} (${readings.contextSource}), line ${readings.contextWarn} (${readings.contextWarnSource}), budget-warn of this session ${budgetWarnFinding(readings.budgetWarned)} (${EDDIES_JOURNAL_FILE}); nothing ended`
}

export type ExitDecision = { kill: number | null, line: string, reason: StopReason, stopped?: true } | { refuse: string }

function freshHandoff(handoffMtime: number | undefined, now: number): boolean {
  return handoffMtime !== undefined && now - handoffMtime <= FRESH_MS
}

function missingHandoffRefusal(): string {
  return `${MIKO_HANDOFF_NAME} does not exist: write it with ${HANDOFF_WRITE_COMMAND} first; nothing ended`
}

function missingHandoffDecision(handoffMtime: number | undefined, status: string | null): ExitDecision | null {
  return handoffMtime === undefined && status !== 'DONE' ? { refuse: missingHandoffRefusal() } : null
}

function staleHandoffRefusal(handoffMtime: number | undefined, now: number): string | null {
  if (handoffMtime === undefined)
    return missingHandoffRefusal()
  const age = now - handoffMtime
  return age > FRESH_MS ? `${MIKO_HANDOFF_NAME} was written ${Math.round(age / 1000)}s ago, more than ${FRESH_MS / 1000}s: write it with ${HANDOFF_WRITE_COMMAND} first; nothing ended` : null
}

export function loopExitDecision(handoffMtime: number | undefined, now: number, status: string | null, readings: ExitReadings): ExitDecision {
  const reason = stopReasonOf(status, readings)
  if (reason === null)
    return { refuse: notAtAStopRefusal(readings) }
  if (reason === 'done')
    return { kill: null, reason, line: `the loop ends the session: ${MIKO_HANDOFF_NAME} says STATUS: ${status}` }
  const stale = staleHandoffRefusal(handoffMtime, now)
  if (stale !== null)
    return { refuse: stale }
  return { kill: null, reason, line: `the loop ends the session ${atTheStop(reason, readings)}: the ${MIKO_COMMAND} loop starts the next session` }
}

export function tabThresholdDecision(handoffMtime: number | undefined, now: number, status: string | null, readings: ExitReadings): ExitDecision | null {
  const reason = stopReasonOf(status, readings)
  if (reason === null || reason === 'done')
    return null
  return { refuse: staleHandoffRefusal(handoffMtime, now) ?? TAB_THRESHOLD }
}

export function isPermissionDenied(error: unknown): boolean {
  return (error as NodeJS.ErrnoException).code === 'EPERM' || /EPERM|not permitted/i.test(error instanceof Error ? error.message : String(error))
}

function chainOf(deps: MikoExitDeps): ProcessRow[] | null {
  try {
    return ancestors(deps.table(), deps.pid)
  }
  catch (error) {
    if (isPermissionDenied(error))
      return null
    throw error
  }
}

function decisionOf(deps: MikoExitDeps, status: string | null, readings: ExitReadings): ExitDecision {
  if (deps.loopRequest !== undefined)
    return loopExitDecision(deps.handoffMtime(), deps.now(), status, readings)
  const tab = deps.tab === true ? tabThresholdDecision(deps.handoffMtime(), deps.now(), status, readings) : null
  if (tab !== null)
    return tab
  const missing = missingHandoffDecision(deps.handoffMtime(), status)
  if (missing !== null)
    return missing
  const chain = chainOf(deps)
  return chain === null ? { refuse: SANDBOX_REFUSAL } : exitDecision(deps.client, chain, deps.handoffMtime(), deps.now(), status, readings)
}

export function exitDecision(client: Pick<ClientProcesses, 'isClient'>, chain: ProcessRow[], handoffMtime: number | undefined, now: number, status: string | null, readings: ExitReadings): ExitDecision {
  const isClaude = (row: ProcessRow): boolean => client.isClient(row.args)
  const at = chain.findIndex(isClaude)
  if (at === -1)
    return { refuse: 'no claude process among the ancestors of this command: nothing to end' }
  const claude = chain[at]!
  const reason = stopReasonOf(status, readings)
  if (reason === null)
    return { refuse: notAtAStopRefusal(readings) }
  if (reason === 'done')
    return { kill: claude.pid, reason, line: `ending claude ${claude.pid}: ${MIKO_HANDOFF_NAME} says STATUS: ${status}` }
  const above = chain.slice(at + 1)
  const nextClaude = above.findIndex(isClaude)
  const underLoop = (nextClaude === -1 ? above : above.slice(0, nextClaude)).some(isMikoLoop)
  if (!underLoop && reason !== 'core' && status === RAISED_STATUS && freshHandoff(handoffMtime, now))
    return { kill: claude.pid, reason, line: `ending claude ${claude.pid} at the ${reason} limit: no ${MIKO_COMMAND} loop stands above it, so role.stopped goes to the bus for the restart queue`, stopped: true }
  if (!underLoop)
    return { refuse: `claude ${claude.pid} does not run under the ${MIKO_COMMAND} loop (${LOOP_SCRIPT}): nothing ended` }
  const stale = staleHandoffRefusal(handoffMtime, now)
  if (stale !== null)
    return { refuse: stale }
  return { kill: claude.pid, reason, line: `ending claude ${claude.pid} ${atTheStop(reason, readings)}: the ${MIKO_COMMAND} loop starts the next session` }
}

function unfinishedWork(deps: MikoExitDeps): string | null {
  const agents = deps.liveAgents?.() ?? []
  if (agents.length > 0)
    return `subagents still running: ${agents.join(', ')}: wait for them and write their results into the handoff`
  const trees = deps.dirtyTrees?.() ?? []
  return trees.length > 0 ? `uncommitted changes in: ${trees.join(', ')}: commit or hand them off first` : null
}

export function runMikoExit(deps: MikoExitDeps): number {
  const readings = deps.readings()
  const status = deps.status?.() ?? null
  const decision = decisionOf(deps, status, readings)
  if ('refuse' in decision) {
    deps.err(`${PREFIX}${decision.refuse}`)
    return 1
  }
  const ownerMessages = decision.reason === 'done' ? deps.ownerMessages?.() : undefined
  if (ownerHasNotSpoken(ownerMessages)) {
    deps.err(`${PREFIX}${doneWaitsForTheOwner()}`)
    return 1
  }
  const unfinished = unfinishedWork(deps)
  if (unfinished !== null) {
    deps.err(`${PREFIX}${unfinished}; nothing ended`)
    return 1
  }
  if (decision.stopped === true) {
    deps.endWindow?.('eddies')
    deps.observeStop?.({ role: 'miko', handoff: deps.handoff ?? '', status: RAISED_STATUS, reason: decision.reason, raised: deps.raised ?? false })
  }
  else if (decision.reason === 'done') {
    deps.endWindow?.('miko:exit')
  }
  try {
    deps.recordExit(exitLineOf(readings, decision.reason, new Date(deps.now()).toISOString(), deps.spendBasis?.()))
  }
  catch (error) {
    deps.err(`${PREFIX}the ${SESSION_EXIT_EVENT} line was not written (${error instanceof Error ? error.message : String(error)})`)
  }
  deps.err(`${PREFIX}${decision.line}${unmeasuredNote('whether the owner wrote in this session', ownerMessages)}${unmeasuredNote('whether a subagent still runs', deps.subagents?.())}`)
  try {
    if (decision.kill === null)
      deps.requestEnd?.(deps.loopRequest!)
    else
      deps.kill(decision.kill)
  }
  catch (error) {
    if (!isPermissionDenied(error))
      throw error
    deps.err(`${PREFIX}${SANDBOX_REFUSAL}`)
    return 1
  }
  return 0
}

export function loopRequestOf(env: NodeJS.ProcessEnv): string | undefined {
  return env[LOOP_PID_VARIABLE] === undefined ? undefined : env[EXIT_REQUEST_VARIABLE]
}

export function mtimeOf(file: string): number | undefined {
  try {
    return statSync(file).mtimeMs
  }
  catch {
    return undefined
  }
}

export function windowTreeHomes(env: NodeJS.ProcessEnv, busPath: string, worktreeHomeOf: (busPath: string) => string): string[] {
  return cardTreeHomes(env, worktreeHomeOf(busPath))
}

export function endSession(pid: number): void {
  process.kill(pid, 'SIGTERM')
}

export function exitRootOf(env: NodeJS.ProcessEnv, cwd: string): string {
  return projectRootOfAnyClient(env) ?? cwd
}
