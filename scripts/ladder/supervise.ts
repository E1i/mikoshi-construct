import type { BusEvent } from '../core/db.js'
import type { JournalEntry, RangeDiffOutcome } from '../core/journal.js'
import type { StartedTree, Task } from '../core/tasks.js'
import type { ClientAdapter } from '../ports/client/contract.js'
import type { SpawnSessionParams } from '../ports/session.js'
import type { StepExpect } from './expect-sample.js'
import type { Expect } from './expect.js'
import type { SessionEnding } from './ladder-fall.js'
import type { MatrixLookup } from './matrix.js'
import type { Sketch } from './sketch.js'
import { spawn } from 'node:child_process'
import { closeSync, openSync, readFileSync, realpathSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import process from 'node:process'
import { fileURLToPath } from 'node:url'
import { appendEvent, defaultBusPath, openBus } from '../core/db.js'
import { CARD_FELL } from '../core/events.js'
import { recordGhostLine, taskLine } from '../core/journal.js'
import { claudeAdapterWith } from '../ports/client/claude/adapter.js'
import { processGit } from '../ports/git.js'
import { readResultFields } from '../ports/result.js'
import { sessionEnv, spawnSession } from '../ports/session.js'
import { settingsFlag, shiftSettings } from '../ports/shift-settings.js'
import { writeAgreedText } from './agreed.js'
import { tiedArgsSha256 } from './args-chain.js'
import { runInstall } from './install.js'
import { ladderStopIsCardFall } from './ladder-fall.js'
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

export function sessionParams(client: ClientAdapter, task: PreparedTask): SpawnSessionParams {
  return {
    cwd: task.worktree,
    sessionId: task.sessionId,
    prompt: task.approvedText,
    stdoutPath: task.reportPath,
    stderrPath: task.stderrPath,
    env: sessionEnv(client, process.env, task.card.id),
  }
}

function stderrTextOf(stderrPath: string): string {
  try {
    return readFileSync(stderrPath, 'utf8')
  }
  catch {
    return ''
  }
}

function finalResultOf(client: ClientAdapter, reportPath: string): string {
  try {
    return client.reading({ session: '', cwd: '', stdoutPath: reportPath, stderrPath: null, exitCode: null }).failure ?? ''
  }
  catch {
    return ''
  }
}

export type FallSessionPaths = Pick<PreparedTask, 'reportPath' | 'stderrPath'>

export function sessionEndingOf(client: ClientAdapter, task: FallSessionPaths): SessionEnding {
  return { result: finalResultOf(client, task.reportPath), stderr: stderrTextOf(task.stderrPath) }
}

export type FallRecorder = (card: number, kind: FallKind, session: string) => void

export function recordLadderStop(client: ClientAdapter, task: FallSessionPaths & { card: { id: number }, sessionId: string }, status: string, record: FallRecorder): boolean {
  const fell = ladderStopIsCardFall(status, sessionEndingOf(client, task))
  if (fell)
    record(task.card.id, 'ladder-not-done', task.sessionId)
  return fell
}

export const FALL_ACTOR_PREFIX = 'worker:ladder:'

export function fallEvent(card: number, kind: FallKind, ts: string = new Date().toISOString()) {
  return { event: 'fall', card, kind, ts }
}

export function cardFellEvent(card: number, kind: FallKind, ts: string, session: string): BusEvent {
  return { ts, type: CARD_FELL, actor: `${FALL_ACTOR_PREFIX}${session}`, cardId: card, pr: null, head: null, dedupeKey: `${CARD_FELL}:${card}:${kind}:${ts}`, payload: { kind }, legacy: false }
}

function writeCardFell(event: BusEvent): void {
  try {
    const db = openBus(defaultBusPath())
    try {
      appendEvent(db, event)
    }
    finally {
      db.close()
    }
  }
  catch (error) {
    console.error(`${CARD_FELL} for #${event.cardId} could not be written to the bus ${defaultBusPath()}: ${errorMessage(error)}`)
  }
}

export function recordFall(card: number, kind: FallKind, session: string): void {
  const ts = new Date().toISOString()
  recordGhostLine('ladder', fallEvent(card, kind, ts))
  writeCardFell(cardFellEvent(card, kind, ts, session))
}

export function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

function sketchSha(task: PreparedTask): string | null {
  return task.sketch.kind === 'branch' ? task.sketch.sha : null
}

function approvalFields(task: PreparedTask): Pick<JournalEntry, 'agreedSha256' | 'approvedSha256' | 'approvedSketch' | 'rangeDiff'> {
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

async function closeOut(ctx: TaskContext, task: PreparedTask, start: string, outcome: string, journalEntry: JournalEntry): Promise<void> {
  const headSha = git(task.worktree, ['rev-parse', 'HEAD'])
  const end = rowTimestamp()
  recordGhostLine('ladder', taskLine(journalEntry))
  writeGhostRow(defaultBusPath(), task.card.id, task.id, freeRow({ id: task.id, worktree: task.worktree, headSha, start, end, outcome }), `${FALL_ACTOR_PREFIX}${task.sessionId}`)
}

async function launchTask(client: ClientAdapter, ctx: TaskContext, task: PreparedTask): Promise<TaskOutcome> {
  const start = rowTimestamp()

  prepareTree(ctx, task)
  writeAgreedText(task.worktree, task.approvedText)

  writeGhostRow(defaultBusPath(), task.card.id, task.id, writingRow({
    id: task.id,
    worktree: task.worktree,
    baseSha: ctx.baseSha,
    start,
    briefFileName: path.basename(task.brief),
    supervisorPid: process.pid,
    sessionId: task.sessionId,
  }), `${FALL_ACTOR_PREFIX}${task.sessionId}`)

  const runs = runSourceOf(task.worktree, task.card.id, sessionEnv(client, process.env, task.card.id))
  const runsMark = ladderRunMark(runs)
  const installLogPath = path.join(ctx.out, `ghost-${task.id}.install.log`)
  const matrixRow = lookupMatrixRow(ctx.matrixPath, task.id)

  let installCode: number
  try {
    installCode = await runInstall(task.worktree, installLogPath)
  }
  catch (error) {
    const message = errorMessage(error)
    await closeOut(ctx, task, start, installUnspawnableOutcome(message, installLogPath), noSessionJournalEntry(task, ctx.baseSha, matrixRow, null))
    return { id: task.id, line: `install failed: ${message}`, ok: false }
  }

  if (installCode !== 0) {
    await closeOut(ctx, task, start, installFailedOutcome(installCode, installLogPath), noSessionJournalEntry(task, ctx.baseSha, matrixRow, installCode))
    return { id: task.id, line: `install failed: exit ${installCode}`, ok: false }
  }

  if (task.rangeDiff === 'regenerated') {
    const failures = regeneratedCheckFailures(task.worktree, task.regenerated)
    if (failures.length > 0) {
      await closeOut(ctx, task, start, regeneratedCheckFailedOutcome(failures), noSessionJournalEntry(task, ctx.baseSha, matrixRow, installCode))
      return { id: task.id, line: 'regenerated check failed', ok: false }
    }
    stageSketch(ctx, task)
    recordGhostLine('ladder', approvalCarryEvent(task.id, task.approvedSketch, sketchSha(task), task.regenerated, new Date()))
  }

  let code: number
  try {
    code = await spawnSession(client, sessionParams(client, task))
  }
  catch (error) {
    const message = errorMessage(error)
    await closeOut(ctx, task, start, sessionUnspawnableOutcome(message), noSessionJournalEntry(task, ctx.baseSha, matrixRow, installCode))
    return { id: task.id, line: `session failed: ${message}`, ok: false }
  }

  const ladder = readLadderOutcome(runs, runsMark)
  const carryFailure = carryIntoMainLedger(runs.runsPath, ctx.repo)
  const resultFields = readResultFields(client, task.reportPath)
  const outcome = sessionOutcome(code, ladder.status, task.reportPath, task.sessionId)
  await closeOut(ctx, task, start, outcome, {
    task: task.id,
    baseSha: ctx.baseSha,
    sketch: sketchSha(task),
    session: task.sessionId,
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

  recordLadderStop(client, task, ladder.status, recordFall)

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

export const SUPERVISE_PATH = fileURLToPath(import.meta.url)

export function resultPathOf(payloadPath: string): string {
  return `${payloadPath.replace(/\.json$/, '')}.result.json`
}

export function supervisorSpawnOptions(logFd: number): { detached: true, stdio: ['ignore', number, number] } {
  return { detached: true, stdio: ['ignore', logFd, logFd] }
}

export function spawnSupervisor(payloadPath: string, logPath: string): Promise<number> {
  const logFd = openSync(logPath, 'w')
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [...process.execArgv, SUPERVISE_PATH, payloadPath], supervisorSpawnOptions(logFd))
    child.on('error', (error) => {
      closeSync(logFd)
      reject(error)
    })
    child.on('close', (code) => {
      closeSync(logFd)
      resolve(code ?? 1)
    })
  })
}

async function supervise(client: ClientAdapter, payloadPath: string): Promise<boolean> {
  const { ctx, tasks } = JSON.parse(readFileSync(payloadPath, 'utf8')) as SupervisorPayload
  const outcomes = await Promise.all(tasks.map(task => launchTask(client, ctx, task)))
  writeFileSync(resultPathOf(payloadPath), `${JSON.stringify(outcomes)}\n`)
  return outcomes.every(outcome => outcome.ok)
}

if (process.argv[1] !== undefined && realpathSync(process.argv[1]) === SUPERVISE_PATH) {
  const [payloadPath] = process.argv.slice(2)
  if (payloadPath === undefined) {
    console.error('usage: supervise.ts <payload.json>')
    process.exitCode = 1
  }
  else {
    process.exitCode = await supervise(claudeAdapterWith({ shiftSettings, settingsFlag }), payloadPath) ? 0 : 1
  }
}
