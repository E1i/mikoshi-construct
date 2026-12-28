import type { ProcessControl } from '../../nodes/restart/chain-process.js'
import type { RequestContext, RequestExecutor, RequestSlices } from './context.js'
import type { Executed } from './request.js'
import { launchProcess } from '../../nodes/restart/chain-process.js'
import { ownerMoveExecutor } from './owner-move.js'
import { CARD_CONTINUED, CARD_STARTED, CARD_STOPPED, CHILD_ENDED, CHILD_STARTED, OWNER, RUNNING_CARD, TASK_COMPLETED, TASK_EXPIRED, TASK_FAILED, TASK_LEASED, TASK_RELEASED, TASK_SUPERSEDED, WITHDRAWN } from './reach.js'
import { noTool, text } from './request.js'

export const OWNER_STOP_CODE = 'owner-stop'
const STOP_REASON = 'fault'
const CHILD_MODE = 'child'
const LEASE_ENDS = [TASK_COMPLETED, TASK_EXPIRED, TASK_FAILED, TASK_LEASED, TASK_RELEASED, TASK_SUPERSEDED] as const

interface StartedSession {
  session: string
  pgid: number
  worktree: string | null
}

interface HeldLease {
  taskKey: string
  queue: string
  cardId: number
  pr: number | null
  head: string | null
  leaseGen: number
  generation: string | null
  leasedAt: number
}

interface LeasedSession {
  lease: HeldLease
  pgid: number
  tree: string | null
}

interface StopAsked {
  context: RequestContext
  processes: ProcessControl
  cardId: number
  reason: string | null
  ts: string
}

function groupOf(value: unknown): number | null {
  return typeof value === 'number' && Number.isSafeInteger(value) && value > 1 ? value : null
}

function startedSessionOf(slices: RequestSlices, cardId: number, start: number): StartedSession | null {
  const read = slices.where({ card: cardId, from: start })
  const row = [...read.slice(CARD_STARTED, ['session', 'pgid', 'worktree']), ...read.slice(CARD_CONTINUED, ['session', 'pgid', 'worktree'])].find(event => event.id === start)
  if (row === undefined)
    return null
  const session = text(row.fields.session)
  const group = groupOf(row.fields.pgid)
  return session === null || group === null ? null : { session, pgid: group, worktree: text(row.fields.worktree) }
}

function stillHeld(slices: RequestSlices, lease: HeldLease): boolean {
  const read = slices.where({ card: lease.cardId, from: lease.leasedAt + 1 })
  return !LEASE_ENDS.some(type => read.slice(type, ['task_key']).some(ended => ended.fields.task_key === lease.taskKey))
}

function heldLeasesOf(slices: RequestSlices, cardId: number): HeldLease[] {
  const seen = new Set<string>()
  const held: HeldLease[] = []
  for (const leased of slices.where({ card: cardId }).slice(TASK_LEASED, ['task_key', 'queue', 'lease_gen', 'generation']).reverse()) {
    const [taskKey, queue, leaseGen] = [text(leased.fields.task_key), text(leased.fields.queue), leased.fields.lease_gen]
    if (taskKey === null || queue === null || typeof leaseGen !== 'number' || seen.has(taskKey))
      continue
    seen.add(taskKey)
    const lease: HeldLease = { taskKey, queue, cardId, pr: leased.pr, head: leased.head, leaseGen, generation: text(leased.fields.generation), leasedAt: leased.id }
    if (stillHeld(slices, lease))
      held.push(lease)
  }
  return held
}

function withdrawn(ts: string, lease: HeldLease) {
  const generation = lease.generation === null ? {} : { generation: lease.generation }
  return { ts, type: TASK_FAILED, actor: OWNER, cardId: lease.cardId, pr: lease.pr, head: lease.head, dedupeKey: `${TASK_FAILED}:${lease.taskKey}:${lease.leaseGen}`, payload: { task_key: lease.taskKey, queue: lease.queue, ...generation, lease_gen: lease.leaseGen, reason: OWNER_STOP_CODE, next: WITHDRAWN }, legacy: false }
}

function openChildOf(slices: RequestSlices, taskKey: string, leasedAt: number): { pgid: number, tree: string | null } | null {
  const read = slices.where({ from: leasedAt })
  const ends = read.slice(CHILD_ENDED, ['pid', 'task_key']).filter(end => end.fields.task_key === taskKey)
  const open = read.slice(CHILD_STARTED, ['mode', 'pid', 'pgid', 'task_key', 'tree'])
    .filter(start => start.fields.task_key === taskKey && start.fields.mode === CHILD_MODE)
    .filter(start => !ends.some(end => end.id > start.id && end.fields.pid === start.fields.pid))
    .at(-1)
  const group = groupOf(open?.fields.pgid)
  return open === undefined || group === null ? null : { pgid: group, tree: text(open.fields.tree) }
}

function leasedSessionOf(slices: RequestSlices, cardId: number): LeasedSession | null {
  for (const lease of heldLeasesOf(slices, cardId)) {
    const child = openChildOf(slices, lease.taskKey, lease.leasedAt)
    if (child !== null)
      return { lease, ...child }
  }
  return null
}

function keptTree(tree: string | null): string {
  return `${tree === null ? 'its tree' : `its tree ${tree}`} and its uncommitted changes are kept`
}

function sessionOfARunningCard(context: RequestContext, cardId: number): number | null {
  const turn = context.heldCard(cardId)?.state === RUNNING_CARD ? context.latestTurn(cardId, true) : undefined
  return turn?.type === CARD_STARTED && startedSessionOf(context.port.slices(), cardId, turn.id) !== null ? turn.id : null
}

function stopLaunchSession(asked: StopAsked, start: number): Executed {
  const { context: { port }, processes, cardId, reason, ts } = asked
  const later = `the launch node stops the session of card #${cardId} started at event ${start} on its next pass`
  if (reason === null)
    return { done: true, why: later }
  const started = startedSessionOf(port.slices(), cardId, start)
  if (started === null || launchProcess(started, processes) !== 'live')
    return { done: true, why: `${later}; the owner's reason: ${reason}` }
  processes.signalGroup(started.pgid)
  const detail = `${OWNER_STOP_CODE}: the owner stopped card #${cardId} session ${started.session} (process group ${started.pgid}): ${reason}; ${keptTree(started.worktree)}`
  port.appendEvent({ ts, type: CARD_STOPPED, actor: OWNER, cardId, pr: null, head: null, dedupeKey: `${CARD_STOPPED}:${OWNER_STOP_CODE}:${start}`, payload: { reason: STOP_REASON, code: OWNER_STOP_CODE, stop_reason: reason, detail }, legacy: false })
  return { done: true, why: detail }
}

function stopLeasedSession(asked: StopAsked, held: LeasedSession): Executed {
  const { context: { port }, processes, cardId, reason, ts } = asked
  const { lease, pgid, tree } = held
  const running = processes.commandLine(pgid) !== null
  const said = reason === null ? '' : `: ${reason}`
  const signalled = running ? `process group ${pgid} signalled` : `process group ${pgid} had already ended`
  const detail = `${OWNER_STOP_CODE}: the owner stopped card #${cardId} ${lease.queue} session of task ${lease.taskKey} (${signalled})${said}; its lease is released; ${keptTree(tree)}`
  const stopped = { ts, type: CARD_STOPPED, actor: OWNER, cardId, pr: lease.pr, head: lease.head, dedupeKey: `${CARD_STOPPED}:${OWNER_STOP_CODE}:${lease.taskKey}:${lease.leaseGen}`, payload: { reason: STOP_REASON, code: OWNER_STOP_CODE, ...(reason === null ? {} : { stop_reason: reason }), detail }, legacy: false }
  const withdrew = port.inTransaction(() => {
    if (!stillHeld(port.slices(), lease))
      return false
    port.appendEvent(stopped)
    port.appendedAndReduced(withdrawn(ts, lease))
    return true
  })
  if (!withdrew)
    return { done: false, why: `card #${cardId} has no live session to stop: the lease of ${lease.taskKey} ended while the stop was read` }
  if (running)
    processes.signalGroup(pgid)
  return { done: true, why: detail }
}

export function ownerStopExecutor(processes: ProcessControl): RequestExecutor {
  return ownerMoveExecutor('owner.stop', ({ context, cardId, payload, ts }) => {
    const asked: StopAsked = { context, processes, cardId, reason: text(payload.reason), ts }
    const start = context.openSessionOf(cardId)
    if (start !== null)
      return stopLaunchSession(asked, start)
    const leased = leasedSessionOf(context.port.slices(), cardId)
    if (leased !== null)
      return stopLeasedSession(asked, leased)
    const ended = sessionOfARunningCard(context, cardId)
    if (ended !== null)
      return stopLaunchSession(asked, ended)
    return { done: false, why: `card #${cardId} has no live session to stop: the bus holds no session of it that started and has not ended, and no task lease of it with an executor that has not ended` }
  })
}

export const execute: RequestExecutor = (context, request, payload) => {
  const { processes } = context.tools
  return processes === undefined ? noTool('read and signal the processes of a session') : ownerStopExecutor(processes)(context, request, payload)
}
