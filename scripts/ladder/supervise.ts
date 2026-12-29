import type { StartedTree, Task } from '../core/session/tasks.js'
import type { BusEvent } from '../ports/bus-shapes.js'
import type { Programs, StartOptions } from '../ports/child-process.js'
import type { ClientAdapter, RoleStamp } from '../ports/client/contract.js'
import type { SpawnSessionParams } from '../ports/session.js'
import type { StepExpect } from './expect-sample.js'
import type { Expect } from './expect.js'
import type { JournalEntry, LadderBus, RangeDiffOutcome } from './journal.js'
import type { LadderFallRecorder } from './ladder-fall.js'
import type { RunMark, RunSource } from './ledger.js'
import type { MatrixLookup } from './matrix.js'
import type { Sketch } from './sketch.js'
import { closeSync, openSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import process from 'node:process'
import { CARD_FELL } from '../core/events/events.js'
import { builtEntry } from '../core/layout/built-entry.js'
import { pickedStartOf, policyOf, roleStampOf } from '../policy/role-contract.js'
import { processPrograms } from '../ports/child-process.js'
import { processGit } from '../ports/git.js'
import { factoryText } from '../ports/repository-text.js'
import { readResultFields } from '../ports/result.js'
import { sessionEnv, spawnSession } from '../ports/session.js'
import { roleStampEnv } from '../supervisor/heartbeat.js'
import { writeAgreedText } from './agreed.js'
import { tiedArgsSha256 } from './args-chain.js'
import { runInstall } from './install.js'
import { NO_ROLE_STAMP, recordGhostLine, taskLine } from './journal.js'
import { recordLadderStop } from './ladder-fall.js'
import { carryLedgerLines, ladderRunMark, ledgerPathOf, NO_LADDER_RUN, readLadderOutcome, runSourceOf } from './ledger.js'
import { lookupMatrixRow } from './matrix.js'
import { approvalCarryEvent, regeneratedCheckFailedOutcome, regeneratedCheckFailures } from './regenerated.js'
import { freeRow, installFailedOutcome, installUnspawnableOutcome, rowTimestamp, sessionOutcome, sessionUnspawnableOutcome, writeGhostRow, writingRow } from './status.js'

export interface PreparedTask extends Task, StartedTree {
  approvedText: string
  approvedSha256: string
  approvedSketch: string
  agreedSha256: string
  rangeDiff: RangeDiffOutcome | null
  regenerated: string[]
  sketch: Sketch
  expected: Expect | null
  stepsExpected: StepExpect[]
  sessionId: string
  reportPath: string
  stderrPath: string
}

export interface TaskContext {
  repo: string
  statusPath: string
  journalPath: string
  baseSha: string
  out: string
  matrixPath: string | undefined
}

export interface TaskOutcome {
  id: string
  line: string
  ok: boolean
}

export function git(repo: string, args: string[]): string {
  return processGit.read(repo, args).trim()
}

export const FALL_KINDS = ['base-red', 'ladder-not-done', 'review-hole', 'handoff-without-pr', 'hash-recounted'] as const
export type FallKind = typeof FALL_KINDS[number]

export function sessionParams(client: ClientAdapter, task: PreparedTask, stamp: RoleStamp): SpawnSessionParams {
  const { pick, stamp: sessionStamp } = pickedStartOf(client, stamp)
  return {
    role: 'ghost',
    policy: policyOf('ghost'),
    cwd: task.worktree,
    sessionId: task.sessionId,
    prompt: task.approvedText,
    stdoutPath: task.reportPath,
    stderrPath: task.stderrPath,
    model: pick.model ?? undefined,
    effort: pick.effort ?? undefined,
    env: { ...sessionEnv(client, process.env, task.card.id), ...roleStampEnv(sessionStamp) },
  }
}

export const FALL_ACTOR_PREFIX = 'worker:ladder:'

export function fallEvent(card: number, kind: FallKind, ts: string = new Date().toISOString()) {
  return { event: 'fall', card, kind, ts }
}

export function cardFellEvent(card: number, kind: FallKind, ts: string, session: string): BusEvent {
  return { ts, type: CARD_FELL, actor: `${FALL_ACTOR_PREFIX}${session}`, cardId: card, pr: null, head: null, dedupeKey: `${CARD_FELL}:${card}:${kind}:${ts}`, payload: { kind }, legacy: false }
}

function writeCardFell(bus: LadderBus, event: BusEvent): void {
  try {
    bus.journal.append(event)
  }
  catch (error) {
    console.error(`${CARD_FELL} for #${event.cardId} could not be written to the bus ${bus.busPath}: ${errorMessage(error)}`)
  }
}

export function fallRecorder(bus: LadderBus): LadderFallRecorder {
  return (card, kind, session) => {
    const ts = new Date().toISOString()
    recordGhostLine(bus.journal, 'ladder', fallEvent(card, kind, ts))
    writeCardFell(bus, cardFellEvent(card, kind, ts, session))
  }
}

export function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

function sketchSha(task: Pick<PreparedTask, 'sketch'>): string | null {
  return task.sketch.kind === 'branch' ? task.sketch.sha : null
}

function approvalFields(task: Pick<PreparedTask, 'agreedSha256' | 'approvedSha256' | 'approvedSketch' | 'rangeDiff'>): Pick<JournalEntry, 'agreedSha256' | 'approvedSha256' | 'approvedSketch' | 'rangeDiff'> {
  return {
    agreedSha256: task.agreedSha256,
    approvedSha256: task.approvedSha256,
    approvedSketch: task.approvedSketch === 'none' ? null : task.approvedSketch,
    rangeDiff: task.rangeDiff,
  }
}

function prepareTree(ctx: TaskContext, task: PreparedTask): void {
  processGit.read(task.worktree, ['reset', '--hard', task.sketch.kind === 'branch' ? task.sketch.sha : ctx.baseSha])
  if (task.rangeDiff !== 'regenerated')
    stageSketch(ctx, task)
}

function stageSketch(ctx: TaskContext, task: PreparedTask): void {
  processGit.read(task.worktree, ['reset', '--soft', ctx.baseSha])
}

function noSessionJournalEntry(task: PreparedTask, baseSha: string, matrixRow: MatrixLookup | null, install: number | null): JournalEntry {
  return {
    task: task.id,
    baseSha,
    sketch: sketchSha(task),
    session: null,
    ...NO_ROLE_STAMP,
    install,
    exit: null,
    ladder: 'no ladder run',
    run: null,
    iterations: null,
    class: matrixRow?.class ?? null,
    contour: matrixRow?.contour ?? null,
    resultLine: 'missing',
    total_cost_usd: null,
    num_turns: null,
    duration_ms: null,
    usage: null,
    ...approvalFields(task),
    argsSha256: null,
    expected: task.expected,
    actual: null,
  }
}

async function closeOut(bus: LadderBus, task: PreparedTask, start: string, outcome: string, journalEntry: JournalEntry): Promise<void> {
  const headSha = git(task.worktree, ['rev-parse', 'HEAD'])
  const end = rowTimestamp()
  recordGhostLine(bus.journal, 'ladder', taskLine(journalEntry))
  writeGhostRow(bus.journal, task.card.id, task.id, freeRow({ id: task.id, worktree: task.worktree, headSha, start, end, outcome }), `${FALL_ACTOR_PREFIX}${task.sessionId}`)
}

async function launchTask(client: ClientAdapter, bus: LadderBus, ctx: TaskContext, task: PreparedTask): Promise<TaskOutcome> {
  const start = rowTimestamp()

  prepareTree(ctx, task)
  writeAgreedText(task.worktree, task.approvedText)

  writeGhostRow(bus.journal, task.card.id, task.id, writingRow({
    id: task.id,
    worktree: task.worktree,
    baseSha: ctx.baseSha,
    start,
    briefFileName: path.basename(task.brief),
    supervisorPid: process.pid,
    sessionId: task.sessionId,
  }), `${FALL_ACTOR_PREFIX}${task.sessionId}`)

  const runs = runSourceOf(task.worktree, task.card.id, bus.runs, sessionEnv(client, process.env, task.card.id))
  const runsMark = ladderRunMark(runs)
  const installLogPath = path.join(ctx.out, `ghost-${task.id}.install.log`)
  const matrixRow = lookupMatrixRow(ctx.matrixPath, task.id)

  let installCode: number
  try {
    installCode = await runInstall(task.worktree, installLogPath)
  }
  catch (error) {
    const message = errorMessage(error)
    await closeOut(bus, task, start, installUnspawnableOutcome(message, installLogPath), noSessionJournalEntry(task, ctx.baseSha, matrixRow, null))
    return { id: task.id, line: `install failed: ${message}`, ok: false }
  }

  if (installCode !== 0) {
    await closeOut(bus, task, start, installFailedOutcome(installCode, installLogPath), noSessionJournalEntry(task, ctx.baseSha, matrixRow, installCode))
    return { id: task.id, line: `install failed: exit ${installCode}`, ok: false }
  }

  if (task.rangeDiff === 'regenerated') {
    const failures = regeneratedCheckFailures(task.worktree, task.regenerated)
    if (failures.length > 0) {
      await closeOut(bus, task, start, regeneratedCheckFailedOutcome(failures), noSessionJournalEntry(task, ctx.baseSha, matrixRow, installCode))
      return { id: task.id, line: 'regenerated check failed', ok: false }
    }
    stageSketch(ctx, task)
    recordGhostLine(bus.journal, 'ladder', approvalCarryEvent(task.id, task.approvedSketch, sketchSha(task), task.regenerated, new Date()))
  }

  const stamp = roleStampOf('ghost', factoryText)
  let code: number
  try {
    code = await spawnSession(client, sessionParams(client, task, stamp))
  }
  catch (error) {
    const message = errorMessage(error)
    await closeOut(bus, task, start, sessionUnspawnableOutcome(message), noSessionJournalEntry(task, ctx.baseSha, matrixRow, installCode))
    return { id: task.id, line: `session failed: ${message}`, ok: false }
  }

  return endLadderSession(client, ctx, task, { code, stamp, installCode, matrixRow, runs, runsMark }, {
    close: (outcome, entry) => closeOut(bus, task, start, outcome, entry),
    recordFall: fallRecorder(bus),
  })
}

export type EndedTask = Pick<PreparedTask, 'id' | 'worktree' | 'sessionId' | 'reportPath' | 'stderrPath' | 'card' | 'sketch' | 'agreedSha256' | 'approvedSha256' | 'approvedSketch' | 'rangeDiff' | 'expected'>

export interface SessionEnd {
  code: number
  stamp: RoleStamp
  installCode: number
  matrixRow: MatrixLookup | null
  runs: RunSource
  runsMark: RunMark
}

export interface LadderEndEffects {
  close: (outcome: string, entry: JournalEntry) => Promise<void>
  recordFall: LadderFallRecorder
}

export async function endLadderSession(client: ClientAdapter, ctx: Pick<TaskContext, 'repo' | 'baseSha'>, task: EndedTask, end: SessionEnd, effects: LadderEndEffects): Promise<TaskOutcome> {
  const { code, stamp, installCode, matrixRow, runs, runsMark } = end
  const ladder = readLadderOutcome(runs, runsMark)
  const carryFailure = carryIntoMainLedger(runs.runsPath, ctx.repo)
  const resultFields = readResultFields(client, task.reportPath)
  const outcome = sessionOutcome(code, ladder.status, task.reportPath, task.sessionId)
  await effects.close(outcome, {
    task: task.id,
    baseSha: ctx.baseSha,
    sketch: sketchSha(task),
    session: task.sessionId,
    ...stamp,
    install: installCode,
    exit: code,
    ladder: ladder.status,
    run: ladder.run,
    iterations: ladder.iterations,
    class: matrixRow?.class ?? null,
    contour: matrixRow?.contour ?? null,
    resultLine: resultFields.resultLine,
    total_cost_usd: resultFields.total_cost_usd,
    num_turns: resultFields.num_turns,
    duration_ms: resultFields.duration_ms,
    usage: resultFields.usage,
    ...approvalFields(task),
    argsSha256: tiedArgsSha256(task.worktree, task.agreedSha256, ladder.argsSha256),
    expected: task.expected,
    actual: ladder.actual,
  })

  recordLadderStop(client, task, ladder.status, effects.recordFall)

  const line = `${ladder.status === NO_LADDER_RUN ? NO_LADDER_RUN : `ladder ${ladder.status}`}${carryFailure}`
  const ok = code === 0 && ladder.status === 'done'
  return { id: task.id, line, ok }
}

function carryIntoMainLedger(runsPath: string, repo: string): string {
  const mainLedger = ledgerPathOf(repo)
  try {
    carryLedgerLines(runsPath, mainLedger)
    return ''
  }
  catch (error) {
    return `; ledger lines not carried into ${mainLedger}: ${errorMessage(error)}`
  }
}

export interface SupervisorPayload {
  ctx: TaskContext
  tasks: PreparedTask[]
}

export const SUPERVISE_PATH = builtEntry(new URL('./supervise-entry.ts', import.meta.url), import.meta.url).file

export function resultPathOf(payloadPath: string): string {
  return `${payloadPath.replace(/\.json$/, '')}.result.json`
}

const HOLD_TICK_MS = 60_000

export function supervisorStartOptions(logFd: number): StartOptions {
  return { detached: true, input: 'dropped', output: logFd, errors: logFd }
}

async function processHeldOpenUntil<T>(ended: Promise<T>): Promise<T> {
  const hold = setInterval(() => {}, HOLD_TICK_MS)
  try {
    return await ended
  }
  finally {
    clearInterval(hold)
  }
}

export async function spawnSupervisor(payloadPath: string, logPath: string, programs: Programs = processPrograms): Promise<number> {
  const logFd = openSync(logPath, 'w')
  try {
    const { ended } = programs.start(process.execPath, [...process.execArgv, SUPERVISE_PATH, payloadPath], supervisorStartOptions(logFd))
    const { exitCode, startError } = await processHeldOpenUntil(ended)
    if (startError !== null)
      throw new Error(startError.message)
    return exitCode ?? 1
  }
  finally {
    closeSync(logFd)
  }
}

async function supervise(client: ClientAdapter, bus: LadderBus, payloadPath: string): Promise<boolean> {
  const { ctx, tasks } = JSON.parse(readFileSync(payloadPath, 'utf8')) as SupervisorPayload
  const outcomes = await Promise.all(tasks.map(task => launchTask(client, bus, ctx, task)))
  writeFileSync(resultPathOf(payloadPath), `${JSON.stringify(outcomes)}\n`)
  return outcomes.every(outcome => outcome.ok)
}

export async function runSupervisor(argv: string[], client: ClientAdapter, bus: LadderBus): Promise<void> {
  const [payloadPath] = argv
  if (payloadPath === undefined) {
    console.error('usage: supervise-entry.ts <payload.json>')
    process.exitCode = 1
    return
  }
  process.exitCode = await supervise(client, bus, payloadPath) ? 0 : 1
}
