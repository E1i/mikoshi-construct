import type { DatabaseSync } from 'node:sqlite'
import type { EventType } from '../../../core/events/events.js'
import type { Fold, StoredEvent, WaitLiftKind } from '../../../core/events/stored-event.js'
import type { BusAfterFailure, BusCardTransitions, BusCarriedTree, BusDelay, BusEventDraft, BusFailure, BusHolderReading, BusProcessStartOf, BusRetirement } from '../../../core/ports/bus-contract.js'
import type { HolderJudgement } from './lease.js'
import type { EventsOf, ExecutorAlive, ExecutorEnd, ExecutorStart, HeldByExecutors, HolderStart, Lease, LeaseOrder, LiftAsk, LiveIdentity, PullHead, Queue, QueuedTask, QueueHolder, QueueStarter, TaskRow, WorkerStart } from './names.js'
import type { BusEvent, EventData, FakeStoreProjections, JournalRow, ReduceCount, ReduceScope, RejectionClass } from './store.js'
import { keyOf, segmentsOfKey, taskKey } from './keys.js'
import { byGrant, carrying, FakeStaleLease, heldByLiveExecutors, heldElsewhere, holderIn, holdsATree, leaseEvent, leaseOf, leaseUntil, processEvent, queueEvent, renewedByTheSupervisorFor, retryAfterIn, runsNow, standingOf, startIn } from './lease.js'
import { BACKFILLED, BOARD_ALARM, BOARD_TIMER_PROCESS, CARD_ADMITTED, CARD_STOPPED, CARD_VERIFIED, CHILD_ENDED, CHILD_STARTED, COMPLETED, FAILURES_TO_STOP, GENERATION_ENDED, HANDOVER_DEADLINE_MS, HELD_BY_NOBODY, HOLDER_DEAD, HOLDER_STOPPED, HOLDER_UNPROVEN, IN_ARRIVAL_ORDER, LEASE_EXPIRED, LEASE_MS, LEASE_NOT_RECORDED, LEASED, LEASES_DRAINING, MERGE_BEFORE_THE_BUS, MERGE_DONE, OPEN_FOR_OTHER_PROCESSES, POLICY, PR_CLOSED, PR_OBSERVED, PR_OPENED, PROCESS_HEARTBEAT, QUEUE_HELD, QUEUE_NAMES, QUEUED, QUEUES_IN_THE_CARD_TREE, QUEUES_IN_THE_NODE_PROCESS, QUEUES_REOPENED_AFTER_COMPLETION, RENEW_MS, REOPENED_BY_THE_CARD_DECISION, RESTART_CUT, RETIRED_UNSTARTED, REVIEW_RECORDED, REVIVED, SESSION_HEARTBEAT, SIGNAL_SENT, STOPPED, SUPERSEDED, SUPERVISOR_RESTARTED, TASK_COMPLETED, TASK_ENQUEUED, TASK_EXPIRED, TASK_FAILED, TASK_LEASED, TASK_RELEASED, TASK_RENEWED, TASK_REQUEUED, TASK_SUPERSEDED, TASK_WITHDRAWN, WITHDRAWN, WITNESS_RECORDED, WORKER_HUNG, WORKER_RETIRING, WORKER_STARTED } from './names.js'
import { BusFakeStore, dataOf, positiveInteger, storedOf, taskKeyOf } from './store.js'

export interface TaskBusParts {
  staleLease?: new (reason: string) => Error
  archivedMerged?: (db: DatabaseSync) => readonly number[]
}

export class TaskQueueFake {
  readonly folds: Readonly<Record<string, Fold>>

  constructor(private readonly store: BusFakeStore, private readonly parts: TaskBusParts) {
    this.folds = {
      [TASK_ENQUEUED]: (_db, event) => this.foldEnqueued(event),
      [TASK_SUPERSEDED]: (_db, event) => this.foldMoved(event, SUPERSEDED),
      [TASK_WITHDRAWN]: (_db, event) => this.foldMoved(event, WITHDRAWN),
      [TASK_REQUEUED]: (_db, event) => this.foldRequeued(event),
      [TASK_LEASED]: (_db, event) => this.foldLeased(event),
      [TASK_RENEWED]: (_db, event) => this.foldHeld(event, () => ({ lease_until: leaseUntil(event.ts) })),
      [TASK_COMPLETED]: (_db, event) => this.foldHeld(event, () => ({ state: COMPLETED, lease_until: null })),
      [TASK_RELEASED]: (_db, event) => this.foldHeld(event, () => ({ state: QUEUED, lease_until: null })),
      [TASK_FAILED]: (_db, event) => this.foldFailed(event),
      [TASK_EXPIRED]: (_db, event) => this.foldFailed(event),
      [SESSION_HEARTBEAT]: (_db, event) => this.foldHeartbeat(event),
    }
  }

  appendedAndReduced(event: BusEvent): boolean {
    return this.store.appendedAndFolded(event, 'tasks', this.folds)
  }

  queueTaskWithin(ts: string, task: QueuedTask): boolean {
    return this.appendedAndReduced(queueEvent(ts, TASK_ENQUEUED, task))
  }

  queueTask(ts: string, task: QueuedTask): boolean {
    return this.store.within(() => this.queueTaskWithin(ts, task))
  }

  supersedeTask(ts: string, task: QueuedTask): boolean {
    const event = queueEvent(ts, TASK_SUPERSEDED, task, this.row(keyOf(task))?.event_id)
    return this.store.within(() => this.appendedAndReduced(event))
  }

  withdrawTaskWithin(ts: string, task: QueuedTask, reason?: string): boolean {
    return this.appendedAndReduced(queueEvent(ts, TASK_WITHDRAWN, task, this.row(keyOf(task))?.event_id, reason === undefined ? {} : { reason }))
  }

  withdrawTask(ts: string, task: QueuedTask, reason?: string): boolean {
    return this.store.within(() => this.withdrawTaskWithin(ts, task, reason))
  }

  leaseNext(pulls: readonly PullHead[], ts: string, queue: Queue, actor: string, order: LeaseOrder = IN_ARRIVAL_ORDER, held: HeldByExecutors = HELD_BY_NOBODY): Lease | null {
    return this.store.within(() => {
      if (this.workerRetiring(actor))
        return null
      const heads = new Set(pulls.filter(pull => pull.head !== null && pull.state === (queue === 'close' ? 'merged' : 'open')).map(pull => `${pull.pr}:${pull.head}`))
      const rows = this.rows('queue = ?', queue)
      const beingWorked = new Set(rows.filter(row => row.state === LEASED).map(row => row.card_id))
      const leasable = rows.filter(row => row.state === QUEUED
        && (row.pr === null || heads.has(`${row.pr}:${row.head}`))
        && !(order.onePerCard && beingWorked.has(row.card_id))
        && !heldElsewhere(row, held)
        && !this.heldBack(row, ts))
      for (const row of leasable.sort(byGrant(order.firstCards))) {
        const lease = this.leased(ts, row, actor)
        if (lease !== null)
          return lease
      }
      return null
    })
  }

  grantOrder(pulls: readonly PullHead[], queue: Queue, order: LeaseOrder = IN_ARRIVAL_ORDER): { taskKey: string, cardId: number }[] {
    const heads = new Set(pulls.filter(pull => pull.head !== null && pull.state === (queue === 'close' ? 'merged' : 'open')).map(pull => `${pull.pr}:${pull.head}`))
    const rows = this.rows('queue = ?', queue)
    const granted = new Set(order.onePerCard ? rows.filter(row => row.state === LEASED).map(row => row.card_id) : [])
    const [now, later]: [TaskRow[], TaskRow[]] = [[], []]
    for (const row of rows.filter(each => each.state === QUEUED && (each.pr === null || heads.has(`${each.pr}:${each.head}`))).sort(byGrant(order.firstCards))) {
      const waits = order.onePerCard && granted.has(row.card_id)
      granted.add(row.card_id)
      ;(waits ? later : now).push(row)
    }
    return [...now, ...later].map(row => ({ taskKey: row.task_key, cardId: row.card_id }))
  }

  leaseQueued(ts: string, key: string, actor: string): Lease | null {
    return this.store.within(() => {
      const row = this.row(key)
      return row?.state === QUEUED && !this.heldBack(row, ts) ? this.leased(ts, row, actor) : null
    })
  }

  leaseWhileFree(ts: string, task: QueuedTask, actor: string, slots: number): Lease | null {
    return this.store.within(() => {
      if (this.leasedCount(task.queue) >= slots)
        return null
      this.queueTaskWithin(ts, task)
      const row = this.row(taskKey(task)) ?? this.store.reject(`task ${taskKey(task)} was never queued`)
      return row.state === QUEUED ? this.leased(ts, row, actor) : null
    })
  }

  leasedCount(queue: Queue): number {
    return this.rows('queue = ?', queue).filter(row => row.state === LEASED).length
  }

  assertHeld(lease: Lease): void {
    this.held(lease)
  }

  renewLease(ts: string, lease: Lease): void {
    this.store.within(() => this.appendedAndReduced(leaseEvent(ts, TASK_RENEWED, lease.actor, this.held(lease), lease.leaseGen, {}, `:${lease.leaseGen}:${ts}`)))
  }

  completeTask(cards: BusCardTransitions, ts: string, lease: Lease, outcome: BusEventDraft[], stillDue: (db: DatabaseSync) => void = () => {}): void {
    this.store.within(() => {
      const row = this.held(lease)
      stillDue(this.store.db)
      this.onTheCard(cards, outcome)
      this.appendedAndReduced(leaseEvent(ts, TASK_COMPLETED, lease.actor, row, lease.leaseGen))
    })
  }

  delayTask(cards: BusCardTransitions, ts: string, lease: Lease, wait: BusDelay, context: BusEventDraft[] = [], tree?: BusCarriedTree): typeof QUEUED {
    return this.store.within(() => this.waited(cards, ts, lease.actor, this.held(lease), wait, context, tree))
  }

  failTask(cards: BusCardTransitions, ts: string, lease: Lease, failure: BusFailure, silentMs: number, context: BusEventDraft[] = []): BusAfterFailure {
    if (failure.reason === 'stale_head' && !failure.withdraw)
      return this.supersedeLease(cards, ts, lease, context)
    const until = failure.withdraw ? null : retryAfterIn(ts, context)
    if (until !== null)
      return this.delayTask(cards, ts, lease, { reason: failure.reason, until }, context, failure.tree)
    return this.store.within(() => this.failed(cards, ts, TASK_FAILED, lease.actor, this.held(lease), failure, silentMs, context))
  }

  releaseTask(cards: BusCardTransitions, ts: string, lease: Lease, reason: string, context: BusEventDraft[] = [], tree?: BusCarriedTree): void {
    this.store.within(() => {
      const row = this.held(lease)
      this.onTheCard(cards, context)
      this.appendedAndReduced(leaseEvent(ts, TASK_RELEASED, lease.actor, row, row.lease_gen, { reason, ...carrying(tree) }))
    })
  }

  expireLeases(cards: BusCardTransitions, ts: string, silentMs: number): string[] {
    return this.store.within(() => {
      const lapsed = this.rows('state = ?', LEASED).filter(row => row.lease_until !== null && row.lease_until < ts)
      const unattended = lapsed.filter(row => !this.hasAnOpenExecutor(row))
      for (const row of unattended)
        this.failed(cards, ts, TASK_EXPIRED, POLICY, row, { reason: LEASE_EXPIRED, withdraw: false }, silentMs, [])
      return unattended.map(row => row.task_key)
    })
  }

  recordWorkerStarted(ts: string, worker: string, { pid, started }: HolderStart): boolean {
    return this.store.append(processEvent(ts, WORKER_STARTED, worker, worker, { worker, pid, started }))
  }

  recordWorkerIdentity(ts: string, { worker, pid, started, instance, generation, pgid, lstart }: WorkerStart): boolean {
    return this.store.append(processEvent(ts, WORKER_STARTED, worker, worker, { worker, pid, started, instance, generation, ...(pgid === null ? {} : { pgid }), lstart }))
  }

  recordChildStarted(ts: string, actor: string, { mode, instance, generation, pid, pgid, lstart, kind, taskKey: key, tree }: ExecutorStart): boolean {
    const oncePerTask = mode === 'inline' ? `:${key}` : ''
    return this.store.append(processEvent(ts, CHILD_STARTED, actor, `${instance}:${pid}:${lstart}${oncePerTask}`, { mode, instance, generation, pid, pgid, lstart, kind, task_key: key, tree }))
  }

  recordChildEnded(ts: string, actor: string, { instance, pid, taskKey: key, exit, signal }: ExecutorEnd): boolean {
    return this.store.append(processEvent(ts, CHILD_ENDED, actor, `${instance}:${pid}:${key}`, { instance, pid, task_key: key, exit, signal }))
  }

  eventsIn(): EventsOf {
    return types => this.store.journal(types).map(storedOf)
  }

  leaseHandedOver(pulls: readonly PullHead[], events: EventsOf, ts: string, queue: Queue, actor: string, order: LeaseOrder | undefined, alive: ExecutorAlive): Lease | null {
    return this.leaseNext(pulls, ts, queue, actor, order, heldByLiveExecutors(events, alive))
  }

  releaseUnstarted(events: EventsOf, ts: string, actor: string): string[] {
    return this.store.within(() => {
      const started = events([CHILD_STARTED])
      const startedSince = (row: TaskRow, leasedAt: number): boolean => started.some(event => event.id > leasedAt && taskKeyOf(event.payload) === row.task_key)
      const unstarted = this.rows('state = ?', LEASED).filter((row) => {
        const leased = this.leasedEventOf(row)
        return leased?.actor === actor && !startedSince(row, leased.id)
      })
      for (const row of unstarted)
        this.appendedAndReduced(leaseEvent(ts, TASK_RELEASED, actor, row, row.lease_gen, { reason: RETIRED_UNSTARTED }))
      return unstarted.map(row => row.task_key)
    })
  }

  codeHandedSinceStart(kind: string, { worker, generation }: Pick<QueueHolder, 'worker' | 'generation'>): boolean {
    const startedAt = this.store.byKey(`${WORKER_STARTED}:${worker}`)?.id ?? 0
    return this.store.journal([SUPERVISOR_RESTARTED, LEASES_DRAINING])
      .filter(event => event.id > startedAt)
      .some(event => event.type === SUPERVISOR_RESTARTED ? event.data.sha !== generation : event.data.node === kind)
  }

  queueHeldByGeneration(kind: string, generation: string, identityOf: NonNullable<LiveIdentity>): boolean {
    const keeps = (holder: QueueHolder): boolean => holder.generation === generation || !this.codeHandedSinceStart(kind, holder)
    return this.holdersOf(kind, { worker: '', pid: 0, generation }).some(holder => keeps(holder) && runsNow(holder, identityOf))
  }

  refusedForAHeldQueue(ts: string, kind: string, starter: QueueStarter, identityOf: LiveIdentity): string | null {
    const holder = identityOf === undefined ? undefined : this.holdersOf(kind, starter).find(each => runsNow(each, identityOf))
    if (holder === undefined)
      return null
    const ofTheSameGeneration = holder.generation === starter.generation
    const keeps = ofTheSameGeneration || !this.codeHandedSinceStart(kind, holder)
    const sameCode = ofTheSameGeneration ? 'the holder is of that same generation' : `no restart and no drain of the ${kind} node is recorded since the holder started, so it runs the code ${starter.generation} runs`
    const outcome = keeps
      ? `${sameCode}, so no handover comes and it keeps the queue`
      : `the generation handover stops the holder when ${starter.generation} is the generation the supervisor hands; ${QUEUE_HELD} is raised only once ${HANDOVER_DEADLINE_MS / 60_000} min have passed since ${starter.generation} started and the holder still runs`
    const detail = `${holder.worker} (pid ${holder.pid}, generation ${holder.generation}) is alive and holds the ${kind} queue; ${starter.worker} (pid ${starter.pid}, generation ${starter.generation}) does not start beside it, and ${outcome}`
    if (!keeps && this.pastTheHandoverDeadline(ts, starter.generation))
      this.store.append(processEvent(ts, BOARD_ALARM, starter.worker, `${QUEUE_HELD}:${starter.worker}`, { reason: QUEUE_HELD, worker: holder.worker, cause: starter.generation, ref: starter.worker, detail }))
    return detail
  }

  recordBoardBeat(ts: string, building = false): boolean {
    const last = this.store.db.prepare('SELECT payload FROM heartbeats WHERE process = ? AND type = ?').get(BOARD_TIMER_PROCESS, PROCESS_HEARTBEAT) as { payload: string } | undefined
    if (building && last !== undefined && dataOf(last.payload)?.building === true)
      return false
    return this.store.recordBeat({ process: BOARD_TIMER_PROCESS, type: PROCESS_HEARTBEAT, ts, payload: { process: BOARD_TIMER_PROCESS, ...(building ? { building } : {}) } })
  }

  liftHeldAtOpen({ pr, lift }: LiftAsk): WaitLiftKind | null {
    const ofThePr = this.store.journal([PR_OBSERVED, WITNESS_RECORDED, REVIEW_RECORDED, PR_CLOSED]).filter(event => !event.legacy && event.pr === (pr ?? null) && pr !== undefined)
    const head = ofThePr.filter(event => event.type === PR_OBSERVED && event.head !== null).at(-1)?.head
    const verdictOf = (type: EventType): unknown => ofThePr.filter(event => event.type === type && event.head === head).at(-1)?.data.verdict
    const held: Partial<Record<WaitLiftKind, boolean>> = {
      'passed-on-head': head !== undefined && verdictOf(WITNESS_RECORDED) === 'green' && verdictOf(REVIEW_RECORDED) === 'pass',
      'pr-merged': ofThePr.some(event => event.type === PR_CLOSED && event.data.merged === true),
    }
    return lift?.on.find(kind => held[kind] === true) ?? null
  }

  workerRetiring(actor: string): boolean {
    return this.store.byKey(`${WORKER_RETIRING}:${actor}`) !== null
  }

  holdsALease(actor: string): boolean {
    return this.rows('state = ?', LEASED).some(row => this.leasedEventOf(row)?.actor === actor)
  }

  leasedByRetiring(queue: Queue): number {
    return this.rows('queue = ?', queue).filter(row => row.state === LEASED && this.workerRetiring(this.leasedEventOf(row)?.actor ?? '')).length
  }

  slotsHeldInHandover(kind: Queue, slots: number, starter: QueueStarter, identityOf: LiveIdentity): number {
    const held = this.leasedByRetiring(kind)
    const closed = QUEUES_IN_THE_NODE_PROCESS.includes(kind) && (held > 0 || this.aRetiringProcessRuns(kind, starter, identityOf))
    return closed ? Math.max(held, slots) : held
  }

  drainOpen(ts: string, node: string, codeSha: string | null = null): boolean {
    const restarted = this.store.journal([SUPERVISOR_RESTARTED]).at(-1)?.id ?? 0
    const drain = this.store.journal([LEASES_DRAINING]).filter(event => event.id > restarted && (event.data.node ?? node) === node).at(-1)?.data
    return drain !== undefined && typeof drain.until === 'string' && drain.until > ts && (codeSha === null || codeSha !== drain.sha)
  }

  unmergedDependenciesOf(mergedCards: readonly number[], cardId: number): number[] {
    const merged = new Set([...mergedCards, ...this.parts.archivedMerged?.(this.store.db) ?? []])
    return this.dependenciesOf(cardId).filter(card => !merged.has(card) && !this.endedOnTheJournal(card)).sort((a, b) => a - b)
  }

  dependencyUpdateDueOn(mergedCards: readonly number[], at: { card: number, pr: number, head: string }): boolean {
    if (this.unmergedDependenciesOf(mergedCards, at.card).length > 0)
      return false
    const seen = this.store.journal([PR_OPENED, PR_OBSERVED]).find(event => event.pr === at.pr && event.head === at.head)
    const settled = this.rows('queue = ?', 'update').filter(row => row.pr === at.pr && row.head === at.head && [COMPLETED, WITHDRAWN, STOPPED].includes(row.state))
    return seen !== undefined && this.dependenciesOf(at.card).flatMap(card => this.mergesOf(card)).some(merge => merge.id > seen.id && !settled.some(row => row.event_id > merge.id))
  }

  private dependenciesOf(cardId: number): number[] {
    const admission = this.store.journal([CARD_ADMITTED], cardId).filter(event => !event.legacy && event.data.source !== BACKFILLED).at(-1)
    const depends = admission?.data.depends
    return Array.isArray(depends) ? depends.filter((card): card is number => Number.isInteger(card)) : []
  }

  private mergesOf(cardId: number): JournalRow[] {
    return this.store.journal([MERGE_DONE, PR_CLOSED], cardId).filter(event => event.type === MERGE_DONE ? !event.legacy : event.data.merged === true)
  }

  private endedOnTheJournal(cardId: number): boolean {
    return this.mergesOf(cardId).length > 0
      || this.store.journal([MERGE_BEFORE_THE_BUS], cardId).some(event => event.legacy)
      || this.store.journal([CARD_VERIFIED], cardId).some(event => !event.legacy && event.pr === null && (event.data.report ?? null) !== null && event.id > this.lastReviveOf(cardId))
  }

  private lastReviveOf(cardId: number): number {
    return this.store.journal([CARD_ADMITTED], cardId).filter(event => !event.legacy && event.data.source === REVIVED).at(-1)?.id ?? 0
  }

  private rows(condition: string, value: string): TaskRow[] {
    return this.store.db.prepare(`SELECT * FROM tasks WHERE ${condition} ORDER BY id`).all(value) as unknown as TaskRow[]
  }

  private row(key: string): TaskRow | undefined {
    return this.rows('task_key = ?', key)[0]
  }

  private write(key: string, fields: Partial<TaskRow>): void {
    const columns = Object.keys(fields)
    this.store.db.prepare(`UPDATE tasks SET ${columns.map(column => `${column} = ?`).join(', ')} WHERE task_key = ?`).run(...Object.values(fields), key)
  }

  private held(lease: Lease): TaskRow {
    const row = this.row(lease.taskKey)
    const StaleLease = this.parts.staleLease ?? FakeStaleLease
    if (row === undefined || row.state !== LEASED || row.lease_gen !== lease.leaseGen)
      throw new StaleLease(`task ${lease.taskKey} is no longer leased under lease_gen ${lease.leaseGen}`)
    return row
  }

  private onTheCard(cards: BusCardTransitions, context: readonly BusEventDraft[]): void {
    for (const event of context)
      cards.appendedOnCard(this.store.db, event)
  }

  private leased(ts: string, row: TaskRow, actor: string): Lease | null {
    const leaseGen = row.lease_gen + 1
    this.appendedAndReduced(leaseEvent(ts, TASK_LEASED, actor, row, leaseGen))
    const recorded = this.row(row.task_key)
    if (recorded?.state === LEASED && recorded.lease_gen === leaseGen)
      return leaseOf(recorded, actor)
    this.alarm(ts, row, `${LEASE_NOT_RECORDED}:${row.task_key}:${leaseGen}`, { reason: LEASE_NOT_RECORDED, task_key: row.task_key, lease_gen: leaseGen, detail: `the bus did not record ${row.task_key} as leased under lease_gen ${leaseGen}: its row in tasks is behind its events, so no lease is given and no session starts on it` })
    return null
  }

  private alarm(ts: string, row: TaskRow, key: string, payload: EventData): boolean {
    return this.store.append({ ts, type: BOARD_ALARM, actor: POLICY, cardId: row.card_id, pr: row.pr, head: row.head, dedupeKey: `${BOARD_ALARM}:${key}`, payload, legacy: false })
  }

  private heldBack(row: TaskRow, ts: string): boolean {
    const last = this.store.db.prepare('SELECT type, payload FROM events WHERE id = ?').get(row.event_id) as { type: string, payload: string } | undefined
    const until = last?.type === TASK_RELEASED ? dataOf(last.payload)?.until : undefined
    return (typeof until === 'string' && until > ts) || (row.queue === 'update' && this.anAnswerStillCarriesTheTree(row.card_id))
  }

  private anAnswerStillCarriesTheTree(cardId: number): boolean {
    const turns = this.store.journal([TASK_COMPLETED, TASK_FAILED, TASK_SUPERSEDED, TASK_RELEASED], cardId).filter(event => !event.legacy && event.data.queue === 'answer')
    const lastEnded = turns.filter(event => event.type !== TASK_RELEASED).at(-1)?.id ?? 0
    return turns.some(event => event.id >= lastEnded && (event.type === TASK_FAILED || event.type === TASK_RELEASED) && holdsATree(event.data))
  }

  private leasedEventOf(row: TaskRow): JournalRow | null {
    return this.store.byKey(`${TASK_LEASED}:${row.task_key}:${row.lease_gen}`)
  }

  cutByRestart(lease: Lease): boolean {
    const leased = this.store.byKey(`${TASK_LEASED}:${lease.taskKey}:${lease.leaseGen}`)
    if (leased === null)
      return false
    const after = this.store.journal([CHILD_STARTED, SIGNAL_SENT, WORKER_RETIRING, LEASES_DRAINING]).filter(event => event.id > leased.id)
    const restarted = after.some(event => event.dedupe_key === `${WORKER_RETIRING}:${leased.actor}` || (event.type === LEASES_DRAINING && event.data.node === lease.queue))
    const children = after.filter(event => event.type === CHILD_STARTED && event.data.task_key === lease.taskKey)
    return restarted && children.some(child => after.some(sent => sent.type === SIGNAL_SENT && sent.id > child.id && sent.data.pid === child.data.pid && sent.data.lstart === child.data.lstart))
  }

  judgeHolders(cards: BusCardTransitions, ts: string, startOf: BusProcessStartOf, silentMs: number): BusHolderReading {
    const judged = this.rows('state = ?', LEASED).flatMap((row) => {
      const holder = this.leasedEventOf(row)?.actor
      const judgement = holder === undefined || holder === null ? null : this.judgedLease(cards, ts, row, holder, startOf, silentMs)
      return judgement === null ? [] : [{ judgement, key: row.task_key }]
    })
    const keysOf = (judgement: HolderJudgement): string[] => judged.filter(each => each.judgement === judgement).map(each => each.key)
    const [renewed, returned] = [keysOf('renewed'), keysOf('returned')]
    return { freed: keysOf('freed'), hung: keysOf('hung'), unproven: keysOf('unproven'), ...(renewed.length === 0 ? {} : { renewed }), ...(returned.length === 0 ? {} : { returned }) }
  }

  private judgedLease(cards: BusCardTransitions, ts: string, row: TaskRow, holder: string, startOf: BusProcessStartOf, silentMs: number): HolderJudgement | null {
    const start = startIn(this.store.journal([WORKER_STARTED]).filter(event => event.actor === holder).at(-1)?.data)
    const standing = standingOf(start, startOf)
    if (standing === 'dead')
      return this.judgedExecutor(cards, ts, row, holder, startOf, silentMs)
    if (Date.parse(row.lease_until ?? '') - LEASE_MS + silentMs >= Date.parse(ts))
      return null
    if (standing === 'alive')
      return this.holderAlarm(ts, row, holder, WORKER_HUNG, `${holder} (pid ${start!.pid}) is running and has not renewed ${row.task_key} for ${silentMs / 60_000} min; the lease stays with it`) ? 'hung' : null
    const evidence = start === null ? 'no worker.started record' : `pid ${start.pid} unreadable`
    return this.holderAlarm(ts, row, holder, HOLDER_UNPROVEN, `${holder} holds ${row.task_key} with ${evidence}; whether it is alive cannot be proven, so the lease is not freed`) ? 'unproven' : null
  }

  private judgedExecutor(cards: BusCardTransitions, ts: string, row: TaskRow, holder: string, startOf: BusProcessStartOf, silentMs: number): HolderJudgement | null {
    const executors = this.openExecutorsOf(row).map(child => ({ child, standing: standingOf({ pid: Number(child.data.pid), started: String(child.data.lstart) }, startOf) }))
    const live = executors.find(each => each.standing === 'alive')?.child
    if (live !== undefined)
      return this.renewedFor(ts, row, Number(live.data.pid)) ? 'renewed' : null
    const unread = executors.find(each => each.standing === 'unproven')?.child
    if (unread !== undefined)
      return this.holderAlarm(ts, row, holder, HOLDER_UNPROVEN, `${holder} has ended and the executor pid ${Number(unread.data.pid)} of ${row.task_key} cannot be read in the process table; whether it is alive cannot be proven, so the lease is not freed`) ? 'unproven' : null
    const signalled = executors.map(({ child }) => ({ child, signal: this.signalSentTo(child) })).find(each => each.signal !== null)
    if (signalled !== undefined)
      return this.whileStillLeased(row, current => this.returnAfterTheSignal(ts, current, signalled.child, signalled.signal)) ? 'returned' : null
    return this.whileStillLeased(row, current => void this.failed(cards, ts, TASK_EXPIRED, POLICY, current, { reason: HOLDER_DEAD, withdraw: false }, silentMs, [])) ? 'freed' : null
  }

  private renewedFor(ts: string, row: TaskRow, executorPid: number): boolean {
    const renewable = Date.parse(row.lease_until ?? '') - LEASE_MS + RENEW_MS <= Date.parse(ts)
    return renewable && this.whileStillLeased(row, current => void this.appendedAndReduced(leaseEvent(ts, TASK_RENEWED, renewedByTheSupervisorFor(executorPid), current, current.lease_gen, {}, `:${current.lease_gen}:${ts}`)))
  }

  private returnAfterTheSignal(ts: string, row: TaskRow, child: JournalRow, signal: unknown): void {
    const { instance, pid } = child.data
    this.store.append(processEvent(ts, CHILD_ENDED, POLICY, `${String(instance)}:${Number(pid)}:${row.task_key}`, { instance, pid: Number(pid), task_key: row.task_key, exit: null, signal }))
    this.appendedAndReduced(leaseEvent(ts, TASK_RELEASED, POLICY, row, row.lease_gen, { reason: RESTART_CUT }))
  }

  private whileStillLeased(row: TaskRow, work: (current: TaskRow) => void): boolean {
    return this.store.within(() => {
      const current = this.row(row.task_key)
      if (current?.state !== LEASED || current.lease_gen !== row.lease_gen)
        return false
      work(current)
      return true
    })
  }

  private holderAlarm(ts: string, row: TaskRow, worker: string, reason: typeof WORKER_HUNG | typeof HOLDER_UNPROVEN, detail: string): boolean {
    return this.alarm(ts, row, `${reason}:${row.task_key}:${row.lease_gen}`, { reason, lease: row.task_key, lease_gen: row.lease_gen, worker, detail })
  }

  private signalSentTo(child: JournalRow): unknown {
    return this.store.journal([SIGNAL_SENT]).filter(sent => sent.id > child.id && sent.data.pid === child.data.pid && sent.data.lstart === child.data.lstart).at(-1)?.data.signal ?? null
  }

  private openExecutorsOf(row: TaskRow): JournalRow[] {
    const leased = this.leasedEventOf(row)
    if (leased === null)
      return []
    const children = this.store.journal([CHILD_STARTED, CHILD_ENDED]).filter(event => event.id > leased.id && event.data.task_key === row.task_key)
    const sameChild = (a: JournalRow, b: JournalRow): boolean => a.data.instance === b.data.instance && a.data.pid === b.data.pid
    return children.filter(child => child.type === CHILD_STARTED && !children.some(ended => ended.type === CHILD_ENDED && ended.id > child.id && sameChild(ended, child)))
  }

  private hasAnOpenExecutor(row: TaskRow): boolean {
    return this.openExecutorsOf(row).length > 0
  }

  private aRetiringProcessRuns(kind: Queue, starter: QueueStarter, identityOf: LiveIdentity): boolean {
    const retiring = this.store.journal([WORKER_RETIRING]).filter(event => event.dedupe_key.startsWith(`${WORKER_RETIRING}:worker:${kind}:`) && event.data.worker !== starter.worker)
    const starts = retiring.flatMap(event => this.store.byKey(`${WORKER_STARTED}:${String(event.data.worker ?? '')}`) ?? [])
    const processes = new Map(this.unendedBeside(starts, starter).map(holder => [`${holder.pid}:${holder.lstart}`, holder]))
    return identityOf !== undefined && [...processes.values()].some(holder => runsNow(holder, identityOf))
  }

  private holdersOf(kind: string, starter: QueueStarter): QueueHolder[] {
    const starts = this.store.journal([WORKER_STARTED]).filter(event => event.actor !== starter.worker && event.actor?.startsWith(`worker:${kind}:`))
    return this.unendedBeside(starts.reverse(), starter).filter(holder => !this.workerRetiring(holder.worker))
  }

  private unendedBeside(starts: readonly JournalRow[], starter: QueueStarter): QueueHolder[] {
    return starts.map(holderIn).filter(holder => holder.pid !== starter.pid && this.store.byKey(`${GENERATION_ENDED}:${holder.generation}`) === null)
  }

  generationStartedAt(generation: string): string | null {
    return this.store.journal([WORKER_STARTED]).filter(event => holderIn(event).generation === generation).map(event => event.ts).sort()[0] ?? null
  }

  holders(): { taskKey: string, holder: string }[] {
    return this.rows('state = ?', LEASED).map(row => ({ taskKey: row.task_key, holder: this.leasedEventOf(row)?.actor ?? '' }))
  }

  retireHolders(ts: string, retirement: BusRetirement): string[] {
    return this.store.within(() => {
      const pidOf = (holder: string): unknown => this.store.byKey(`${WORKER_STARTED}:${holder}`)?.data.pid
      const held = this.holders().filter(({ holder }) => holder.startsWith(`worker:${retirement.node}:`) && retirement.pids.includes(Number(pidOf(holder) ?? 0)))
      for (const holder of new Set(held.map(each => each.holder)))
        this.store.append(processEvent(ts, WORKER_RETIRING, POLICY, holder, { worker: holder, ...retirement }))
      return held.map(each => each.taskKey)
    })
  }

  leasesHeldBy(workerKinds: readonly string[]): string[] {
    return this.heldByKinds(workerKinds).map(row => row.task_key)
  }

  expireLeasesHeldBy(cards: BusCardTransitions, ts: string, workerKinds: readonly string[], silentMs: number): string[] {
    return this.store.within(() => {
      const unattended = this.heldByKinds(workerKinds).filter(row => !this.hasAnOpenExecutor(row))
      for (const row of unattended)
        this.failed(cards, ts, TASK_EXPIRED, POLICY, row, { reason: HOLDER_STOPPED, withdraw: false }, silentMs, [])
      return unattended.map(row => row.task_key)
    })
  }

  private heldByKinds(workerKinds: readonly string[]): TaskRow[] {
    const leased = this.rows('state = ?', LEASED).map(row => ({ row, holder: this.leasedEventOf(row)?.actor ?? '' }))
    return workerKinds.flatMap(kind => leased.filter(({ holder }) => holder.startsWith(`worker:${kind}:`) && !this.workerRetiring(holder)).map(({ row }) => row))
  }

  private pastTheHandoverDeadline(ts: string, generation: string): boolean {
    const began = this.generationStartedAt(generation)
    return began === null || Date.parse(ts) - Date.parse(began) >= HANDOVER_DEADLINE_MS
  }

  private waited(cards: BusCardTransitions, ts: string, actor: string, row: TaskRow, wait: BusDelay, context: readonly BusEventDraft[], tree?: BusCarriedTree): typeof QUEUED {
    this.onTheCard(cards, context)
    this.appendedAndReduced(leaseEvent(ts, TASK_RELEASED, actor, row, row.lease_gen, { reason: wait.reason, until: wait.until, ...carrying(tree) }))
    return QUEUED
  }

  supersedeLease(cards: BusCardTransitions, ts: string, lease: Lease, context: BusEventDraft[] = []): typeof SUPERSEDED {
    return this.store.within(() => {
      const row = this.held(lease)
      this.onTheCard(cards, context)
      this.appendedAndReduced(leaseEvent(ts, TASK_SUPERSEDED, lease.actor, row, row.lease_gen, {}, `:after-${row.event_id}`))
      return SUPERSEDED
    })
  }

  private failed(cards: BusCardTransitions, ts: string, type: EventType, actor: string, row: TaskRow, failure: BusFailure, silentMs: number, context: readonly BusEventDraft[]): BusAfterFailure {
    const uncounted = failure.reason === 'not_mergeable' && failure.behind === true && this.anUpdateIsDueOnTheHead(row)
    const next = failure.withdraw ? WITHDRAWN : !uncounted && row.failures + 1 >= FAILURES_TO_STOP ? STOPPED : QUEUED
    const until = next === STOPPED ? this.beatingUntil(ts, row, silentMs) : null
    if (until !== null)
      return this.waited(cards, ts, actor, row, { reason: failure.reason, until }, context, failure.tree)
    this.onTheCard(cards, context)
    this.appendedAndReduced(leaseEvent(ts, type, actor, row, row.lease_gen, { reason: failure.reason, next, ...(uncounted ? { uncounted } : {}), ...carrying(failure.tree) }))
    if (next === STOPPED)
      this.stopTheCard(cards, ts, actor, row, failure.reason)
    return next
  }

  private stopTheCard(cards: BusCardTransitions, ts: string, actor: string, row: TaskRow, reason: string): void {
    const detail = `${FAILURES_TO_STOP} failures in a row on ${row.task_key}, the last: ${reason}`
    cards.appendedOnCard(this.store.db, { ts, type: CARD_STOPPED, actor, cardId: row.card_id, pr: row.pr, head: row.head, dedupeKey: `${CARD_STOPPED}:${row.task_key}`, payload: { reason: 'fault', detail }, legacy: false })
    this.alarm(ts, row, row.task_key, { task_key: row.task_key, reason: 'fault', failures: row.failures + 1, detail })
  }

  private anUpdateIsDueOnTheHead(row: TaskRow): boolean {
    return row.pr !== null && this.rows('queue = ?', 'update').some(update => update.pr === row.pr && update.head === row.head && row.head !== null && [QUEUED, LEASED].includes(update.state))
  }

  private beatingUntil(ts: string, row: TaskRow, silentMs: number): string | null {
    const ofTheTask = (data: EventData): boolean => data.task_key === row.task_key || (data.task_key === undefined && QUEUES_IN_THE_CARD_TREE.includes(row.queue))
    const beats = this.store.journal([SESSION_HEARTBEAT], row.card_id).filter(event => !event.legacy && ofTheTask(event.data)).map(event => event.ts).sort()
    const last = beats.at(-1)
    const until = last === undefined ? null : new Date(Date.parse(last) + silentMs).toISOString()
    return until !== null && until > ts ? until : null
  }

  private payloadOf(event: StoredEvent): EventData {
    return dataOf(event.payload) ?? this.store.reject('payload is not a JSON object')
  }

  private identityOf(event: StoredEvent): { key: string, queue: Queue, generation: string | undefined, payload: EventData } {
    const payload = this.payloadOf(event)
    const queue = QUEUE_NAMES.find(each => each === payload.queue) ?? this.store.reject(`queue is not one of ${QUEUE_NAMES.join(' | ')}`)
    const cardId = event.card_id ?? this.store.reject(`${event.type} needs a card_id`)
    const generation = typeof payload.generation === 'string' ? payload.generation : undefined
    const segments = segmentsOfKey(queue, String(payload.task_key))
    if (segments.input !== undefined && (event.pr === null || event.head === null))
      this.store.reject(`${event.type} of a review input needs a pr and a head`)
    const key = keyOf({ queue, cardId, pr: event.pr ?? undefined, head: event.head ?? undefined, generation, ...segments })
    if (payload.task_key !== key)
      this.store.reject(`task_key ${String(payload.task_key)} is not ${key}`)
    return { key, queue, generation, payload }
  }

  private queuedRow(key: string): TaskRow {
    return this.row(key) ?? this.store.reject(`task ${key} was never queued`)
  }

  private leaseGenOf(payload: EventData): number {
    const value = payload.lease_gen
    return typeof value === 'number' && positiveInteger(value) ? value : this.store.reject('lease_gen is not a positive integer')
  }

  private foldEnqueued(event: StoredEvent): void {
    const { key, queue } = this.identityOf(event)
    if (this.row(key) !== undefined)
      this.store.reject(`task ${key} is already queued`)
    this.store.db.prepare('INSERT INTO tasks (task_key, queue, card_id, pr, head, state, event_id) VALUES (?, ?, ?, ?, ?, ?, ?)').run(key, queue, event.card_id, event.pr, event.head, QUEUED, event.id)
  }

  private foldMoved(event: StoredEvent, state: typeof SUPERSEDED | typeof WITHDRAWN): void {
    const { key } = this.identityOf(event)
    const row = this.queuedRow(key)
    if (state === SUPERSEDED && row.state === SUPERSEDED)
      this.store.reject(`task ${key} is already superseded`)
    if (state === WITHDRAWN && ![QUEUED, LEASED, STOPPED].includes(row.state))
      this.store.reject(`task ${key} is ${row.state}, not ${[QUEUED, LEASED, STOPPED].join(' or ')}`)
    this.write(key, { state, event_id: event.id })
  }

  private foldRequeued(event: StoredEvent): void {
    const { key, queue, generation, payload } = this.identityOf(event)
    const row = this.queuedRow(key)
    if (generation !== undefined && this.replacedBefore(event, generation))
      this.store.reject(`task ${key} is of an admission a later ${CARD_ADMITTED} of card ${event.card_id} replaced`)
    const reopens = QUEUES_REOPENED_AFTER_COMPLETION.includes(queue) || (queue === 'review' && payload.cause === REOPENED_BY_THE_CARD_DECISION)
    const requeuable = [STOPPED, WITHDRAWN, SUPERSEDED, ...(reopens ? [COMPLETED] : [])]
    if (!requeuable.includes(row.state))
      this.store.reject(`task ${key} is ${row.state}, not ${requeuable.join(' or ')}`)
    this.write(key, { state: QUEUED, failures: payload.fault === true ? row.failures + 1 : 0, event_id: event.id })
  }

  private replacedBefore(event: StoredEvent, generation: string): boolean {
    const admissions = this.store.journal([CARD_ADMITTED], event.card_id!).filter(each => !each.legacy && each.id < event.id).map(each => typeof each.data.admission === 'string' && each.data.admission !== '' ? each.data.admission : each.dedupe_key)
    const names = (admission: string): boolean => generation === admission || generation.startsWith(`${admission}:`)
    return admissions.length > 0 && !names(admissions.at(-1)!) && admissions.some(names)
  }

  private foldLeased(event: StoredEvent): void {
    const { key, payload } = this.identityOf(event)
    const row = this.queuedRow(key)
    if (row.state !== QUEUED)
      this.store.reject(`task ${key} is ${row.state}, not queued`)
    if (this.leaseGenOf(payload) !== row.lease_gen + 1)
      this.store.reject(`lease_gen ${String(payload.lease_gen)} does not follow ${row.lease_gen}`)
    this.write(key, { state: LEASED, lease_gen: row.lease_gen + 1, lease_until: leaseUntil(event.ts), event_id: event.id })
  }

  private foldHeld(event: StoredEvent, fieldsOf: (row: TaskRow, payload: EventData) => Partial<TaskRow>): void {
    const { key, payload } = this.identityOf(event)
    const row = this.queuedRow(key)
    if (row.state !== LEASED || row.lease_gen !== this.leaseGenOf(payload))
      this.store.reject(`task ${key} is not leased under lease_gen ${String(payload.lease_gen)}`)
    this.write(key, { ...fieldsOf(row, payload), event_id: event.id })
  }

  private foldFailed(event: StoredEvent): void {
    this.foldHeld(event, (row, payload) => {
      const next = [QUEUED, WITHDRAWN, STOPPED].find(each => each === payload.next) ?? this.store.reject(`next is not one of ${[QUEUED, WITHDRAWN, STOPPED].join(' | ')}`)
      return { state: next, lease_until: null, failures: row.failures + (payload.uncounted === true ? 0 : 1) }
    })
  }

  private foldHeartbeat(event: StoredEvent): void {
    if (event.card_id === null)
      this.store.reject('a heartbeat names no card')
    const payload = this.payloadOf(event)
    if (typeof payload.task_key !== 'string')
      return
    const leaseGen = this.leaseGenOf(payload)
    const row = this.row(payload.task_key)
    if (row?.state === LEASED && row.lease_gen === leaseGen && row.card_id === event.card_id)
      this.write(row.task_key, { lease_until: leaseUntil(event.ts) })
  }
}

export type StoreDatabase = new (file: string) => DatabaseSync

type OnADatabase<Method> = Method extends (...args: infer Args) => infer Answer ? (db: DatabaseSync, ...args: Args) => Answer : never

const TASK_BUS_METHODS = ['appendedAndReduced', 'queueTaskWithin', 'queueTask', 'supersedeTask', 'withdrawTask', 'leaseNext', 'leaseQueued', 'leaseWhileFree', 'leasedCount', 'assertHeld', 'renewLease', 'completeTask', 'delayTask', 'failTask', 'releaseTask', 'supersedeLease', 'cutByRestart', 'expireLeases', 'leasesHeldBy', 'expireLeasesHeldBy', 'judgeHolders', 'retireHolders', 'recordWorkerStarted', 'recordWorkerIdentity', 'recordChildStarted', 'recordChildEnded', 'eventsIn', 'leaseHandedOver', 'releaseUnstarted', 'codeHandedSinceStart', 'queueHeldByGeneration', 'refusedForAHeldQueue', 'recordBoardBeat', 'liftHeldAtOpen', 'workerRetiring', 'leasedByRetiring', 'slotsHeldInHandover', 'drainOpen', 'unmergedDependenciesOf', 'dependencyUpdateDueOn'] as const

export type TaskBusOnFakeStore = { [Name in typeof TASK_BUS_METHODS[number]]: OnADatabase<TaskQueueFake[Name]> }

export interface BusOnFakeStore extends TaskBusOnFakeStore {
  openBus: (file: string) => DatabaseSync
  appendEvent: (db: DatabaseSync, event: BusEvent) => boolean
  reduce: (db: DatabaseSync, scope: ReduceScope, projections: FakeStoreProjections) => ReduceCount
  projectionDump: (db: DatabaseSync) => string
}

export function taskBusOn(queueOf: (db: DatabaseSync) => TaskQueueFake): TaskBusOnFakeStore {
  return Object.fromEntries(TASK_BUS_METHODS.map(name => [name, (db: DatabaseSync, ...args: unknown[]): unknown => {
    const queue = queueOf(db)
    return Reflect.apply(queue[name], queue, args)
  }])) as unknown as TaskBusOnFakeStore
}

export function busOnFakeStore(Database: StoreDatabase, rejection: RejectionClass, parts: TaskBusParts = {}): BusOnFakeStore {
  const storeOf = (db: DatabaseSync): BusFakeStore => new BusFakeStore(db, rejection)
  return {
    openBus: (file) => {
      const db = new Database(file)
      db.exec(OPEN_FOR_OTHER_PROCESSES)
      return storeOf(db).db
    },
    appendEvent: (db, event) => storeOf(db).append(event),
    reduce: (db, scope, projections) => storeOf(db).reduce(scope, projections),
    projectionDump: db => storeOf(db).dump(),
    ...taskBusOn(db => new TaskQueueFake(storeOf(db), parts)),
  }
}
