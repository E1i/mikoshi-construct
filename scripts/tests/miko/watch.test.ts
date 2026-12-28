import type { BoardBeat, BusEvent, CardActivity, WatchDeps, WatchSignal } from '../../window/watch.js'
import type { WindowPr } from '../../window/window-prs.js'
import { Buffer } from 'node:buffer'
import { spawn } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import process from 'node:process'
import { DatabaseSync } from 'node:sqlite'
import { pathToFileURL } from 'node:url'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import * as holds from '../../core/card/card-hold.js'
import { BOARD_ALARM, CARD_CLOSED, CARD_STOPPED, CARD_WAITING, GHOST_LINE, LADDER_APPROVAL, MERGE_DONE, OWNER_WAIT_OPENED, POLICY_DENIED, PR_CLOSED, PR_OBSERVED, PROCESS_JUDGED, REQUEST_DONE, REQUEST_REFUSED, REVIEW_RECORDED, TASK_COMPLETED, TASK_EXPIRED, TASK_RELEASED, WINDOW_REQUEST, WINDOW_WOKEN, WITNESS_RECORDED, WORKER_DOWN } from '../../core/events/events.js'
import { Rejection } from '../../core/events/stored-event.js'
import { MACHINE_DIR_VARIABLE, machineDir, machineQuiet } from '../../core/quality/machine-sessions.js'
import { windowWatchRepositoryOf } from '../../core/repositories/window-watch-repository.js'
import { ghostJournalAt, recordGhostLine } from '../../ladder/journal.js'
import { noPullRequestDetail } from '../../nodes/launch/ended-session.js'
import { REVIEW_ROUNDS_SPENT } from '../../nodes/review/review-executor.js'
import { WINDOW_MARK, WINDOW_VARIABLE } from '../../ports/session.js'
import { ReleaseLoops } from '../../window/release-loop.js'
import { ANOTHER_CONSUMER, ONCE_STORE, OnceStore } from '../../window/watch-cursor-repository.js'
import { holdsReadBy } from '../../window/watch-holds.js'
import { ownerAnswersOfWaits } from '../../window/watch-owner-answer.js'
import * as store from '../../window/watch-store.js'
import * as watchModule from '../../window/watch.js'
import { BOARD_STALE, boardStaleOf, BUS_ALIVE_MS, cardOfEvent, deliverOnce, LEGACY_CURSOR, ONCE, parseWatchArgs, parseWokenStalls, selectOnce, skippedLine, STALL_MS, stalledOf, STOP_EVENT, stuckOf, tick, USER_SETTINGS, wakesTheWindow, WATCHING, WATCHING_FROM_CURSOR, watchState, withWoken, withWokenSignals, WOKEN_SIGNALS, WOKEN_STALLS } from '../../window/watch.js'
import * as prs from '../../window/window-prs.js'
import { requestActor } from '../../window/window-requests.js'
import { lastProcessBeatsOn, recordJudged, recordWorkerDown } from '../bus/bound-supervisor.js'
import * as heartbeat from '../bus/bound-window.js'
import { busOnFakeStore, leaseHoldersOnFakeStore, netWatchBusOnFakeStore, watchBusOnFakeStore, watchDepsOnFakeStore } from '../bus/bus-fake.js'
import { BUS_CONTRACT } from '../bus/merge-bench.js'
import { claudeClient } from '../client/claude-client.js'
import { waitFor } from '../wait-for.js'

const { appendEvent, openBus } = busOnFakeStore(DatabaseSync, Rejection)
const { ghostLinesText, queueActor: QUEUE_ACTOR } = BUS_CONTRACT
const SUPERVISOR_BUS = leaseHoldersOnFakeStore(DatabaseSync, Rejection)
const WINDOW_SESSION_BUS = watchBusOnFakeStore(DatabaseSync, Rejection, existsSync)
const productionDeps = watchDepsOnFakeStore(WINDOW_SESSION_BUS, { watch: watchModule, store, holds, holdsReadBy, repositoryOf: windowWatchRepositoryOf, prs, heartbeat, lastProcessBeatsOn, ownerAnswersOfWaits, requestActor, quiet: () => machineQuiet(machineDir(process.env)), env: process.env })
const { events: busEventsOf, EITHER_JOURNAL } = WINDOW_SESSION_BUS
const { prClosed } = netWatchBusOnFakeStore(DatabaseSync, Rejection)
const RELAUNCH_ACTOR = 'worker:relaunch:'

const REPO_ROOT = path.join(import.meta.dirname, '..', '..', '..')
const WATCH = path.join(REPO_ROOT, 'scripts', 'window', 'watch-root.ts')
const WATCH_LIBRARY = path.join(REPO_ROOT, 'scripts', 'window', 'watch.ts')
const CLAUDE_CLIENT = path.join(REPO_ROOT, 'scripts', 'tests', 'client', 'claude-client.ts')
const TSX_LOADER = import.meta.resolve('tsx')
const DEADLINE_MS = 15_000

const roots: string[] = []
const children: Array<ReturnType<typeof spawn>> = []

async function exitOf(child: ReturnType<typeof spawn>): Promise<void> {
  if (child.exitCode !== null || child.signalCode !== null)
    return
  const exited = new Promise<void>(resolve => child.once('exit', () => resolve()))
  child.kill()
  await exited
}

beforeEach(() => {
  const machine = mkdtempSync(path.join(tmpdir(), 'miko-watch-machine-'))
  roots.push(machine)
  vi.stubEnv(MACHINE_DIR_VARIABLE, machine)
})

afterEach(async () => {
  vi.unstubAllEnvs()
  await Promise.all(children.splice(0).map(exitOf))
  for (const root of roots.splice(0))
    rmSync(root, { recursive: true, force: true })
})

function journal(): string {
  const dir = mkdtempSync(path.join(tmpdir(), 'miko-watch-'))
  roots.push(dir)
  return path.join(dir, 'bus.db')
}

function ghost(line: string): string {
  return `bus ${GHOST_LINE} card - pr - ${line}`
}

function latestPerPr(events: BusEvent[], type: string, id: number): BusEvent[] {
  return [...new Map(events.filter(event => event.type === type && event.id <= id).map(event => [event.pr, event])).values()]
}

function fileDeps(file: string, events: BusEvent[] = [], stalls: CardActivity[] = [], windowPrs: ReadonlySet<number> = new Set(), ownRequests: ReadonlySet<number> = new Set()): WatchDeps {
  let woken = new Map<number, number>()
  let wokenSignals = new Map<string, string>()
  return {
    bus: file,
    heldQueues: WINDOW_SESSION_BUS.HEARTBEAT_QUEUES,
    openStore: WINDOW_SESSION_BUS.openStore,
    observedUpTo: id => latestPerPr(events, PR_OBSERVED, id),
    witnessedUpTo: id => latestPerPr(events, WITNESS_RECORDED, id),
    deniedUpTo: id => events.filter(event => event.type === POLICY_DENIED && event.id <= id),
    releasedUpTo: () => [],
    windowPrs: () => windowPrs,
    ownRequest: request => ownRequests.has(request),
    observedHeads: (pr, beforeId) => {
      const observed = events.filter(event => event.type === PR_OBSERVED && event.pr === pr && event.id < beforeId && event.head !== null)
      return [...new Map(observed.map(event => [event.head!, event.id])).entries()].sort((a, b) => a[1] - b[1]).map(([head]) => head)
    },
    stalls: () => [...stalls],
    stuck: () => [],
    emit: async () => {},
    beforeCommit: async () => {},
    beat: () => {},
    lastBusId: () => 0,
    busEventsAfter: id => events.filter(event => event.id > id),
    wokenStalls: () => woken,
    rememberStalls: (stalls) => {
      woken = withWoken(woken, stalls)
    },
    wokenSignals: () => wokenSignals,
    rememberSignals: (signals) => {
      wokenSignals = withWokenSignals(wokenSignals, signals)
    },
  }
}

function writeBusEvent(bus: string, type: string, actor: string, dedupeKey: string, payload: string, pr: number | null = null, head: string | null = null, cardId: number | null = null): string {
  const db = openBus(bus)
  try {
    appendEvent(db, { ts: '2026-10-12T06:00:00.000Z', type, actor, cardId, pr, head, dedupeKey, payload, legacy: false })
  }
  finally {
    db.close()
  }
  return payload
}

function writeStop(bus: string, pid: number): string {
  const payload = JSON.stringify({ event: STOP_EVENT, reason: 'max', ts: '2026-10-12T06:00:00.000Z' })
  return writeBusEvent(bus, STOP_EVENT, `${RELAUNCH_ACTOR}${pid}`, `${STOP_EVENT}:${pid}`, payload)
}

const BUS_EVENT_WAKES: Array<{ name: string, type: string, payload: object, wakes: boolean }> = [
  { name: 'a review.recorded changes verdict', type: REVIEW_RECORDED, payload: { verdict: 'changes', findings: ['x'] }, wakes: true },
  { name: 'a review.recorded pass verdict', type: REVIEW_RECORDED, payload: { verdict: 'pass', findings: [] }, wakes: true },
  { name: 'a pr.observed with a failed check', type: PR_OBSERVED, payload: { ci: 'red', failed_checks: ['vitest 2/2'] }, wakes: true },
  { name: 'a merge.done', type: MERGE_DONE, payload: { commit: '99225d31', rule: 'auto' }, wakes: true },
  { name: 'a pr.closed with a merge', type: PR_CLOSED, payload: { merged: true, commit: 'c0ffee' }, wakes: true },
  { name: 'a card.closed', type: CARD_CLOSED, payload: { verification: 'run' }, wakes: true },
  { name: 'a relaunch-stop', type: STOP_EVENT, payload: { event: STOP_EVENT, reason: 'max' }, wakes: true },
  { name: 'a card.stopped', type: CARD_STOPPED, payload: { reason: 'fault', detail: 'the session died' }, wakes: true },
  { name: 'a worker.down past its backoff', type: WORKER_DOWN, payload: { worker: 'bus:merge --on', failures: 2, cause: 'spawn failed', next_attempt_at: '2026-10-20T19:49:20.000Z' }, wakes: true },
  { name: 'a process.judged silence of a card session', type: PROCESS_JUDGED, payload: { process: 'card:1071', verdict: 'silent', last_beat: '2026-10-21T10:00:00.000Z', silent_ms: 1_260_000, limit_ms: 1_200_000 }, wakes: true },
  { name: 'a first policy.denied of a task', type: POLICY_DENIED, payload: { command: 'record_verdict', kind: 'technical', reason: 'no_isolation' }, wakes: false },
  { name: 'a pr.observed with green CI', type: PR_OBSERVED, payload: { ci: 'green' }, wakes: false },
  { name: 'a pr.observed with pending CI', type: PR_OBSERVED, payload: { ci: 'pending' }, wakes: false },
  { name: 'a chain pulse', type: 'chain.observed', payload: { alive: true }, wakes: false },
  { name: 'a task.enqueued', type: 'task.enqueued', payload: { queue: 'review' }, wakes: false },
]

interface Watch {
  child: ReturnType<typeof spawn>
  stdout: () => string
  stderr: () => string
  watching: () => Promise<void>
  exited: Promise<number | null>
}

function startWatch(file: string, args: string[] = [], bus = path.join(path.dirname(file), 'bus.db')): Watch {
  const child = spawn(process.execPath, ['--import', TSX_LOADER, WATCH, ...args], {
    env: { ...process.env, [WINDOW_VARIABLE]: WINDOW_MARK, CONSTRUCT_HANDOFF_DIR: path.dirname(file), CONSTRUCT_BUS_DB: bus },
    stdio: ['ignore', 'pipe', 'pipe'],
  })
  return observe(child, args.includes(ONCE) ? WATCHING_FROM_CURSOR : WATCHING)
}

function startNode(file: string, nodeArgs: string[], bus = path.join(path.dirname(file), 'bus.db')): Watch {
  const child = spawn(process.execPath, ['--import', 'tsx', ...nodeArgs], {
    cwd: REPO_ROOT,
    env: { ...process.env, [WINDOW_VARIABLE]: WINDOW_MARK, CONSTRUCT_HANDOFF_DIR: path.dirname(file), CONSTRUCT_BUS_DB: bus },
    stdio: ['ignore', 'pipe', 'pipe'],
  })
  return observe(child, WATCHING_FROM_CURSOR)
}

function observe(child: ReturnType<typeof spawn>, startLine: string): Watch {
  children.push(child)
  let stdout = ''
  let stderr = ''
  child.stdout!.setEncoding('utf8')
  child.stdout!.on('data', (chunk: string) => {
    stdout += chunk
  })
  child.stderr!.setEncoding('utf8')
  child.stderr!.on('data', (chunk: string) => {
    stderr += chunk
  })
  const exited = new Promise<number | null>(resolve => child.on('exit', code => resolve(code)))
  const watching = (): Promise<void> => waitFor(() => stderr.includes(startLine), () => `"${startLine}" on stderr (stderr so far: ${JSON.stringify(stderr)})`, DEADLINE_MS)
  return { child, stdout: () => stdout, stderr: () => stderr, watching, exited }
}

function append(file: string, event: object): string {
  recordGhostLine(ghostJournalAt(path.join(path.dirname(file), 'bus.db'), BUS_CONTRACT, ghostLinesText), 'test', event)
  return JSON.stringify(event)
}

function busDeps(file: string): WatchDeps {
  return { ...productionDeps(path.dirname(file), path.join(path.dirname(file), 'bus.db'), claudeClient), beat: () => {} }
}

describe('pnpm miko:watch wakes the foreman on an event and on nothing else', () => {
  it.each(['merge', 'fall', 'relaunch-stop', 'stop', 'STOP'])('wakes on a %s ghost line recorded in the bus with one line, and never on one already in the bus', (event) => {
    const file = journal()
    append(file, { event, task: '708' })
    const deps = busDeps(file)
    const state = watchState(deps)
    const line = append(file, { event, task: '709' })
    expect(tick(state, deps, Date.now())).toEqual([ghost(line)])
    expect(tick(state, deps, Date.now())).toEqual([])
  })

  it('wakes once on each relaunch-stop the bus holds after the watch started, and never on one before it', () => {
    const file = journal()
    const events: BusEvent[] = [{ id: 3, type: STOP_EVENT, cardId: null, pr: null, head: null, payload: '{"event":"relaunch-stop"}' }]
    const deps = { ...fileDeps(file, events), lastBusId: () => 3 }
    const state = watchState(deps)
    expect(tick(state, deps, Date.now())).toEqual([])
    events.push({ id: 7, type: STOP_EVENT, cardId: null, pr: null, head: null, payload: '{"event":"relaunch-stop","reason":"max"}' })
    expect(tick(state, deps, Date.now())).toEqual(['bus relaunch-stop card - pr - {"event":"relaunch-stop","reason":"max"}'])
    expect(tick(state, deps, Date.now())).toEqual([])
  })

  it('an expired lease wakes the window', () => {
    const events: BusEvent[] = []
    const deps = fileDeps(journal(), events)
    const state = watchState(deps)
    const text = JSON.stringify({ task_key: 'review:1110', queue: 'review', lease_gen: 1, reason: 'lease_expired', next: 'queued' })
    events.push({ id: 1, type: TASK_EXPIRED, cardId: 1110, pr: 940, head: 'h1', payload: text })
    expect(tick(state, deps, Date.now())).toEqual([`bus ${TASK_EXPIRED} card 1110 pr 940 ${text}`])
    expect(tick(state, deps, Date.now())).toEqual([])
  })

  it('an expiry of a lease the timer renews does not wake the window, whatever its reason', () => {
    const events: BusEvent[] = []
    const deps = fileDeps(journal(), events)
    const state = watchState(deps)
    const timed = JSON.stringify({ task_key: 'merge:1110', queue: 'merge', lease_gen: 1, reason: 'lease_expired', next: 'queued' })
    const slot = JSON.stringify({ task_key: 'quality:1110', queue: 'quality', lease_gen: 1, reason: 'lease_expired', next: 'queued' })
    const dead = JSON.stringify({ task_key: 'merge:1110', queue: 'merge', lease_gen: 2, reason: 'holder_dead', next: 'queued' })
    events.push(
      { id: 1, type: TASK_EXPIRED, cardId: 1110, pr: 940, head: 'h1', payload: timed },
      { id: 2, type: TASK_EXPIRED, cardId: 1110, pr: 940, head: 'h1', payload: slot },
      { id: 3, type: TASK_EXPIRED, cardId: 1110, pr: 940, head: 'h1', payload: dead },
    )
    expect(tick(state, deps, Date.now())).toEqual([])
  })

  function expirySeenBy(reason: string): void {
    const events: BusEvent[] = []
    const deps = fileDeps(journal(), events)
    const state = watchState(deps)
    const text = JSON.stringify({ task_key: 'review:1110', queue: 'review', lease_gen: 1, reason, next: 'queued' })
    events.push({ id: 1, type: TASK_EXPIRED, cardId: 1110, pr: 940, head: 'h1', payload: text })
    expect(tick(state, deps, Date.now())).toEqual([`bus ${TASK_EXPIRED} card 1110 pr 940 ${text}`])
    expect(tick(state, deps, Date.now())).toEqual([])
  }

  it('a dead holder of a session task wakes the window', () => {
    expirySeenBy('holder_dead')
  })

  it('an expiry forced on a stopped holder of a session task wakes the window', () => {
    expirySeenBy('holder_stopped')
  })

  it('an opened owner wait wakes the window', () => {
    const events: BusEvent[] = []
    const deps = fileDeps(journal(), events)
    const state = watchState(deps)
    const text = JSON.stringify({ id: 'Q186', need: 'merge', text: 'the pull request is the owner\'s to merge' })
    events.push({ id: 1, type: OWNER_WAIT_OPENED, cardId: 1669, pr: 1418, head: null, payload: text })
    expect(tick(state, deps, Date.now())).toEqual([`bus ${OWNER_WAIT_OPENED} card 1669 pr 1418 ${text}`])
    expect(tick(state, deps, Date.now())).toEqual([])
  })

  it('a board alarm wakes the window', () => {
    const events: BusEvent[] = []
    const deps = fileDeps(journal(), events)
    const state = watchState(deps)
    const text = JSON.stringify({ task_key: 'merge:1669', reason: 'fault', failures: 1, detail: 'withdrawn' })
    events.push({ id: 1, type: BOARD_ALARM, cardId: 1669, pr: 1418, head: 'h1', payload: text })
    expect(tick(state, deps, Date.now())).toEqual([`bus ${BOARD_ALARM} card 1669 pr 1418 ${text}`])
    expect(tick(state, deps, Date.now())).toEqual([])
  })

  it('a card.stopped for a session that ended with no pull request wakes the window', () => {
    const file = journal()
    const events: BusEvent[] = []
    const deps = fileDeps(file, events)
    const state = watchState(deps)
    const text = JSON.stringify({ reason: 'fault', detail: noPullRequestDetail(1077, 's-1077', 'result: stopped at the gate') })
    events.push({ id: 1, type: CARD_STOPPED, cardId: 1077, pr: null, head: null, payload: text })
    expect(tick(state, deps, Date.now())).toEqual([`bus ${CARD_STOPPED} card 1077 pr - ${text}`])
    expect(tick(state, deps, Date.now())).toEqual([])
  })

  it.each(BUS_EVENT_WAKES)('$name in the bus wakes the window: $wakes', ({ type, payload, wakes }) => {
    const file = journal()
    const events: BusEvent[] = []
    const deps = fileDeps(file, events)
    const state = watchState(deps)
    const text = JSON.stringify(payload)
    events.push({ id: 1, type, cardId: null, pr: 801, head: 'h1', payload: text })
    expect(tick(state, deps, Date.now())).toEqual(wakes ? [`bus ${type} card - pr 801 ${text}`] : [])
    expect(tick(state, deps, Date.now())).toEqual([])
  })

  it('the second event is written only after the watcher says it is watching', async () => {
    const file = journal()
    append(file, { event: 'fall', task: '903' })
    const watch = startWatch(file)
    try {
      await watch.watching()
      const second = append(file, { event: 'merge', task: '904' })
      await waitFor(() => watch.stdout().includes('\n'), () => 'the line for the second event, written after the watcher said it is watching', DEADLINE_MS)
      const fence = append(file, { event: 'merge', task: 'fence' })
      await waitFor(() => watch.stdout().includes(fence), () => 'the fence line after the second event', DEADLINE_MS)
      expect(watch.stdout()).toBe(`${ghost(second)}\n${ghost(fence)}\n`)
    }
    finally {
      watch.child.kill()
    }
  }, 20_000)

  it('a PR wakes the window once when its CI turns red, not again on later red observations of it, and again after it left red', () => {
    const file = journal()
    const events: BusEvent[] = []
    const deps = fileDeps(file, events)
    const state = watchState(deps)
    const observe = (id: number, pr: number, head: string, ci: string, extra: object = {}): string => {
      const text = JSON.stringify({ head, ci, ...extra })
      events.push({ id, type: PR_OBSERVED, cardId: null, pr, head, payload: text })
      return text
    }
    const red = observe(1, 801, 'a', 'red')
    expect(tick(state, deps, Date.now())).toEqual([`bus ${PR_OBSERVED} card - pr 801 ${red}`])
    observe(2, 801, 'a', 'red', { verdict_on_head: 'changes' })
    observe(3, 801, 'a', 'red', { mergeable: 'clean' })
    expect(tick(state, deps, Date.now())).toEqual([])
    const otherPr = observe(4, 802, 'a', 'red')
    expect(tick(state, deps, Date.now())).toEqual([`bus ${PR_OBSERVED} card - pr 802 ${otherPr}`])
    observe(5, 801, 'a', 'pending')
    const again = observe(6, 801, 'a', 'red')
    expect(tick(state, deps, Date.now())).toEqual([`bus ${PR_OBSERVED} card - pr 801 ${again}`])
  })

  describe('an event of a superseded head does not wake the window', () => {
    const OLD_HEAD_EVENTS: Array<{ type: string, payload: object }> = [
      { type: REVIEW_RECORDED, payload: { verdict: 'changes', findings: ['x'] } },
      { type: REVIEW_ROUNDS_SPENT, payload: { rounds: 3 } },
      { type: CARD_STOPPED, payload: { reason: 'ended', detail: 'answer session' } },
      { type: STOP_EVENT, payload: { event: STOP_EVENT, reason: 'max' } },
    ]
    const green = (head: string): string => JSON.stringify({ head, ci: 'green' })

    function pushed(): BusEvent[] {
      return [
        { id: 1, type: PR_OBSERVED, cardId: 1130, pr: 923, head: 'f48dd3b9', payload: green('f48dd3b9') },
        { id: 2, type: PR_OBSERVED, cardId: 1130, pr: 923, head: '64e26987', payload: green('64e26987') },
      ]
    }

    it.each(OLD_HEAD_EVENTS)('a $type of the head the PR moved past wakes no watch', ({ type, payload }) => {
      const events = pushed()
      const deps = { ...fileDeps(journal(), events), lastBusId: () => 2 }
      const state = watchState(deps)
      events.push({ id: 3, type, cardId: 1130, pr: 923, head: 'f48dd3b9', payload: JSON.stringify(payload) })
      expect(tick(state, deps, Date.now())).toEqual([])
      const once = { ...deps, lastBusId: () => 3 }
      expect(selectOnce({ offset: 0, busId: 2 }, once, 1130)).toEqual({ line: null, cursor: { offset: 0, busId: 3 } })
    })

    it('the same event of the current head wakes, and so does one of a head not observed yet', () => {
      const events = pushed()
      const deps = fileDeps(journal(), events)
      const state = watchState({ ...deps, lastBusId: () => 2 })
      const current = JSON.stringify({ verdict: 'changes' })
      events.push({ id: 3, type: REVIEW_RECORDED, cardId: 1130, pr: 923, head: '64e26987', payload: current })
      events.push({ id: 4, type: CARD_STOPPED, cardId: 1130, pr: 923, head: 'a1b2c3d4', payload: current })
      expect(tick(state, deps, Date.now())).toEqual([`bus ${REVIEW_RECORDED} card 1130 pr 923 ${current}`, `bus ${CARD_STOPPED} card 1130 pr 923 ${current}`])
    })

    it('a card.stopped written before the new head was observed wakes the window', () => {
      const file = journal()
      const faulted = 'ff4984b3'.padEnd(40, '0')
      const pushedAfter = '41e90705'.padEnd(40, '0')
      writeBusEvent(file, PR_OBSERVED, 'netwatch', `observed:${faulted}`, green(faulted), 923, faulted, 1130)
      const stopped = writeBusEvent(file, CARD_STOPPED, 'reducer', `stopped:${faulted}`, JSON.stringify({ reason: 'fault' }), 923, faulted, 1130)
      writeBusEvent(file, PR_OBSERVED, 'netwatch', `observed:${pushedAfter}`, green(pushedAfter), 923, pushedAfter, 1130)
      const deps = busDeps(file)
      expect(selectOnce({ offset: 0, busId: 1 }, deps, 1130)).toEqual({ line: `bus ${CARD_STOPPED} card 1130 pr 923 ${stopped}`, cursor: { offset: 0, busId: 2 } })
      const state = watchState({ ...deps, lastBusId: () => 1 })
      expect(tick(state, deps, Date.now())).toContain(`bus ${CARD_STOPPED} card 1130 pr 923 ${stopped}`)
    })

    it('a merge of a head the PR moved past still wakes the window', () => {
      const events = pushed()
      const deps = fileDeps(journal(), events)
      const state = watchState({ ...deps, lastBusId: () => 2 })
      const merged = JSON.stringify({ commit: '99225d31' })
      events.push({ id: 3, type: MERGE_DONE, cardId: 1130, pr: 923, head: 'f48dd3b9', payload: merged })
      expect(tick(state, deps, Date.now())).toEqual([`bus ${MERGE_DONE} card 1130 pr 923 ${merged}`])
    })
  })

  it('red on head A, then red on head B with no pending between, wakes twice', () => {
    const file = journal()
    const events: BusEvent[] = []
    const deps = fileDeps(file, events)
    const state = watchState(deps)
    const onA = JSON.stringify({ head: 'a', ci: 'red' })
    const onB = JSON.stringify({ head: 'b', ci: 'red' })
    events.push({ id: 1, type: PR_OBSERVED, cardId: null, pr: 801, head: 'a', payload: onA })
    events.push({ id: 2, type: PR_OBSERVED, cardId: null, pr: 801, head: 'b', payload: onB })
    expect(tick(state, deps, Date.now())).toEqual([`bus ${PR_OBSERVED} card - pr 801 ${onA}`, `bus ${PR_OBSERVED} card - pr 801 ${onB}`])
  })

  it('two red pr.observed of one pull request and head written to the bus wake miko once, with another pull request\'s red between them, and its red on a new head wakes again', async () => {
    const file = journal()
    const bus = path.join(path.dirname(file), 'bus.db')
    writeStop(bus, 1)
    const head = 'a'.repeat(40)
    const otherHead = 'b'.repeat(40)
    const watch = startWatch(file, [], bus)
    try {
      await watch.watching()
      const first = writeBusEvent(bus, PR_OBSERVED, 'netwatch', 'pr.observed:red:1', JSON.stringify({ head, ci: 'red', mergeable: 'blocked' }), 801, head)
      const other = writeBusEvent(bus, PR_OBSERVED, 'netwatch', 'pr.observed:red:2', JSON.stringify({ head: otherHead, ci: 'red' }), 802, otherHead)
      writeBusEvent(bus, PR_OBSERVED, 'netwatch', 'pr.observed:red:3', JSON.stringify({ head, ci: 'red', mergeable: 'clean' }), 801, head)
      const newHead = writeBusEvent(bus, PR_OBSERVED, 'netwatch', 'pr.observed:red:4', JSON.stringify({ head: otherHead, ci: 'red' }), 801, otherHead)
      await waitFor(() => watch.stdout().split('\n').length > 3, () => 'the lines for the first red of each pull request and head', DEADLINE_MS)
      const fence = writeStop(bus, 2)
      await waitFor(() => watch.stdout().includes(fence), () => 'the fence line after the reds', DEADLINE_MS)
      expect(watch.stdout()).toBe(`bus ${PR_OBSERVED} card - pr 801 ${first}\nbus ${PR_OBSERVED} card - pr 802 ${other}\nbus ${PR_OBSERVED} card - pr 801 ${newHead}\nbus ${STOP_EVENT} card - pr - ${fence}\n`)
    }
    finally {
      watch.child.kill()
    }
  }, 20_000)

  it('a relaunch-stop written to the bus wakes miko', async () => {
    const file = journal()
    const bus = path.join(path.dirname(file), 'bus.db')
    writeStop(bus, 1)
    const watch = startWatch(file, [], bus)
    try {
      await watch.watching()
      const payload = writeStop(bus, 2)
      await waitFor(() => watch.stdout().includes('\n'), () => 'the line for the relaunch-stop', DEADLINE_MS)
      const fence = writeStop(bus, 3)
      await waitFor(() => watch.stdout().split('\n').length > 2, () => `the fence line after the relaunch-stop ${fence}`, DEADLINE_MS)
      expect(watch.stdout()).toBe(`bus ${STOP_EVENT} card - pr - ${payload}\nbus ${STOP_EVENT} card - pr - ${fence}\n`)
    }
    finally {
      watch.child.kill()
    }
  }, 20_000)

  it('each wake of the streaming watch is written to the bus as window.woken with the lines it delivered', async () => {
    const file = journal()
    const bus = path.join(path.dirname(file), 'bus.db')
    openBus(bus).close()
    const child = spawn(process.execPath, ['--import', 'tsx', WATCH], {
      cwd: REPO_ROOT,
      env: { ...process.env, [WINDOW_VARIABLE]: WINDOW_MARK, CONSTRUCT_HANDOFF_DIR: path.dirname(file), CONSTRUCT_BUS_DB: bus, [MACHINE_DIR_VARIABLE]: path.dirname(file) },
      stdio: ['ignore', 'pipe', 'pipe'],
    })
    const watch = observe(child, WATCHING)
    const wokenRows = (): Array<Record<string, unknown> | null> => {
      const db = openBus(bus)
      try {
        return busEventsOf(db, { types: [WINDOW_WOKEN], legacy: EITHER_JOURNAL }).map(row => row.data)
      }
      finally {
        db.close()
      }
    }
    try {
      await watch.watching()
      writeStop(bus, 2)
      await waitFor(() => watch.stdout().includes('\n'), () => 'the line for the relaunch-stop', DEADLINE_MS)
      await waitFor(() => wokenRows().length > 0, () => `a ${WINDOW_WOKEN} event after the streaming wake (stderr so far: ${JSON.stringify(watch.stderr())})`, DEADLINE_MS)
      expect(wokenRows()).toEqual([{ through: expect.any(Number), lines: 1, quiet: false }])
    }
    finally {
      watch.child.kill()
    }
  }, 20_000)

  it('a review.recorded written to the bus wakes miko, and a pr.observed with green CI before it does not', async () => {
    const file = journal()
    const bus = path.join(path.dirname(file), 'bus.db')
    writeStop(bus, 1)
    const watch = startWatch(file, [], bus)
    try {
      await watch.watching()
      writeBusEvent(bus, PR_OBSERVED, 'netwatch', 'pr.observed:green', JSON.stringify({ ci: 'green' }))
      const payload = writeBusEvent(bus, REVIEW_RECORDED, 'worker:review:s1', 'review.recorded:changes', JSON.stringify({ verdict: 'changes' }))
      await waitFor(() => watch.stdout().includes('\n'), () => 'the line for the review.recorded', DEADLINE_MS)
      const fence = writeStop(bus, 2)
      await waitFor(() => watch.stdout().includes(fence), () => 'the fence line after the review.recorded', DEADLINE_MS)
      expect(watch.stdout()).toBe(`bus ${REVIEW_RECORDED} card - pr - ${payload}\nbus ${STOP_EVENT} card - pr - ${fence}\n`)
    }
    finally {
      watch.child.kill()
    }
  }, 20_000)

  it('a window.request.refused written to the bus wakes the window', () => {
    const file = journal()
    const bus = path.join(path.dirname(file), 'bus.db')
    writeStop(bus, 1)
    const deps = { ...productionDeps(path.dirname(file), bus, claudeClient), beat: () => {} }
    const state = watchState(deps)
    const refused = writeBusEvent(bus, REQUEST_REFUSED, QUEUE_ACTOR, 'window.request:7:answered', JSON.stringify({ request: 7, kind: 'review', detail: 'the card is not in review' }), 950, null, 1050)
    expect(tick(state, deps, Date.now())).toEqual([`bus ${REQUEST_REFUSED} card 1050 pr 950 ${refused}`])
    expect(tick(state, deps, Date.now())).toEqual([])
  })

  it('a window.request.done wakes the window that made the request, and not a window of another session', () => {
    const file = journal()
    const bus = path.join(path.dirname(file), 'bus.db')
    writeStop(bus, 1)
    writeBusEvent(bus, WINDOW_REQUEST, requestActor(WINDOW_SESSION_BUS, claudeClient, process.env), 'window.request:own', JSON.stringify({ kind: 'tree.cut', card: 1050 }), null, null, 1050)
    writeBusEvent(bus, WINDOW_REQUEST, 'worker:window:another-session', 'window.request:other', JSON.stringify({ kind: 'tree.cut', card: 1051 }), null, null, 1051)
    const deps = { ...productionDeps(path.dirname(file), bus, claudeClient), beat: () => {} }
    const state = watchState(deps)
    const own = writeBusEvent(bus, REQUEST_DONE, QUEUE_ACTOR, 'window.request:2:answered', JSON.stringify({ request: 2, kind: 'tree.cut', detail: 'cut' }), null, null, 1050)
    writeBusEvent(bus, REQUEST_DONE, QUEUE_ACTOR, 'window.request:3:answered', JSON.stringify({ request: 3, kind: 'tree.cut', detail: 'cut' }), null, null, 1051)
    const fence = writeStop(bus, 2)
    expect(tick(state, deps, Date.now())).toEqual([`bus ${REQUEST_DONE} card 1050 pr - ${own}`, `bus ${STOP_EVENT} card - pr - ${fence}`])
  })

  describe('wakesTheWindow wakes the window on what changes on its own card', () => {
    const WINDOW_PR = 1161
    const memory = (ownRequests: number[] = []): Parameters<typeof wakesTheWindow>[0] => ({ ciByPr: new Map(), witnessByPr: new Map(), deniedByTask: new Map(), releaseLoops: new ReleaseLoops({ released: TASK_RELEASED, completed: TASK_COMPLETED, fieldsOf: () => ({}) }), windowPrs: new Set([WINDOW_PR]), ownRequest: request => ownRequests.includes(request), heldQueues: WINDOW_SESSION_BUS.HEARTBEAT_QUEUES })
    const event = (type: string, payload: object, pr: number | null = WINDOW_PR): BusEvent => ({ id: 1, type, cardId: 1357, pr, head: 'h1', payload: JSON.stringify(payload) })

    it('wakes on a window.request.done of a request this window made, and not on one of another', () => {
      const state = memory([11683553])
      expect(wakesTheWindow(state, event(REQUEST_DONE, { request: 11683553, kind: 'tree.cut' }, null))).toBe(true)
      expect(wakesTheWindow(state, event(REQUEST_DONE, { request: 11683554, kind: 'tree.cut' }, null))).toBe(false)
    })

    it('wakes on every red witness.recorded and on a green one after red, and not on a green with no red before it', () => {
      const state = memory()
      expect(wakesTheWindow(state, event(WITNESS_RECORDED, { verdict: 'green' }))).toBe(false)
      expect(wakesTheWindow(state, event(WITNESS_RECORDED, { verdict: 'red' }))).toBe(true)
      expect(wakesTheWindow(state, event(WITNESS_RECORDED, { verdict: 'red' }))).toBe(true)
      expect(wakesTheWindow(state, event(WITNESS_RECORDED, { verdict: 'green' }))).toBe(true)
      expect(wakesTheWindow(state, event(WITNESS_RECORDED, { verdict: 'green' }))).toBe(false)
    })

    it('wakes on a witness that could not check, and on a green after it, so a red before it keeps its green wake', () => {
      const state = memory()
      expect(wakesTheWindow(state, event(WITNESS_RECORDED, { verdict: 'unchecked' }))).toBe(true)
      expect(wakesTheWindow(state, event(WITNESS_RECORDED, { verdict: 'green' }))).toBe(true)
      expect(wakesTheWindow(state, event(WITNESS_RECORDED, { verdict: 'red' }))).toBe(true)
      expect(wakesTheWindow(state, event(WITNESS_RECORDED, { verdict: 'unchecked' }))).toBe(true)
      expect(wakesTheWindow(state, event(WITNESS_RECORDED, { verdict: 'green' }))).toBe(true)
      expect(wakesTheWindow(state, event(WITNESS_RECORDED, { verdict: 'green' }))).toBe(false)
    })

    it('wakes once when CI on a window card\'s PR turns green, and not when CI of another PR does', () => {
      const state = memory()
      expect(wakesTheWindow(state, event(PR_OBSERVED, { ci: 'pending' }))).toBe(false)
      expect(wakesTheWindow(state, event(PR_OBSERVED, { ci: 'green' }))).toBe(true)
      expect(wakesTheWindow(state, event(PR_OBSERVED, { ci: 'green', mergeable: 'clean' }))).toBe(false)
      expect(wakesTheWindow(state, event(PR_OBSERVED, { ci: 'pending' }, 801))).toBe(false)
      expect(wakesTheWindow(state, event(PR_OBSERVED, { ci: 'green' }, 801))).toBe(false)
    })

    it('carries a red witness across the --once cursor, so the green after it still wakes', () => {
      const events: BusEvent[] = [{ ...event(WITNESS_RECORDED, { verdict: 'red' }), id: 1 }]
      const deps = { ...fileDeps(journal(), events, [], new Set([WINDOW_PR])), lastBusId: () => 2 }
      const green = { ...event(WITNESS_RECORDED, { verdict: 'green' }), id: 2 }
      events.push(green)
      expect(selectOnce({ offset: 0, busId: 1 }, deps, 1357)).toEqual({ line: `bus ${WITNESS_RECORDED} card 1357 pr ${WINDOW_PR} ${green.payload}`, cursor: { offset: 0, busId: 2 } })
    })
  })

  it('stays silent on ghost lines of other events and on ghost lines with no event', () => {
    const file = journal()
    const deps = busDeps(file)
    const state = watchState(deps)
    for (const event of ['path', 'start', 'chain', 'review', 'merge-skip', 'budget-stop'])
      append(file, { event, task: '709' })
    append(file, { task: '709' })
    expect(tick(state, deps, Date.now())).toEqual([])
  })

  it('reads --once and --card <N>, and refuses --pid and anything else', () => {
    expect(parseWatchArgs([])).toEqual({ once: false })
    expect(parseWatchArgs(['--once'])).toEqual({ once: true })
    expect(parseWatchArgs(['--once', '--card', '943'])).toEqual({ once: true, card: 943 })
    expect(parseWatchArgs(['--pid', '12'])).toBeUndefined()
    expect(parseWatchArgs(['--once', '--pid', '12'])).toBeUndefined()
    expect(parseWatchArgs(['12'])).toBeUndefined()
    expect(parseWatchArgs(['--card', '943'])).toBeUndefined()
    expect(parseWatchArgs(['--once', '--card'])).toBeUndefined()
    expect(parseWatchArgs(['--once', '--card', 'x'])).toBeUndefined()
    expect(parseWatchArgs(['--once', '--card', '0'])).toBeUndefined()
    expect(parseWatchArgs(['--once', '--card', '1', '--card', '2'])).toBeUndefined()
  })

  it('wakes on events end to end and stays silent otherwise: the script prints one line per event and nothing else', async () => {
    const file = journal()
    const watch = startWatch(file, [])
    try {
      await watch.watching()
      append(file, { event: 'path', task: '709' })
      const merge = append(file, { event: 'merge', task: '709' })
      await waitFor(() => watch.stdout().includes('\n'), () => 'the line for the merge', DEADLINE_MS)
      append(file, { event: 'start', task: '709' })
      const fence = append(file, { event: 'fall', task: '709' })
      await waitFor(() => watch.stdout().split('\n').length > 2, () => 'the line for the fall', DEADLINE_MS)
      expect(watch.stdout()).toBe(`${ghost(merge)}\n${ghost(fence)}\n`)
    }
    finally {
      watch.child.kill()
    }
  }, 20_000)

  it('with --once exits 0 after the first review.recorded and prints exactly one line', async () => {
    const file = journal()
    const bus = path.join(path.dirname(file), 'bus.db')
    writeStop(bus, 1)
    const watch = startWatch(file, [ONCE], bus)
    const exited = watch.exited
    try {
      await watch.watching()
      const first = writeBusEvent(bus, REVIEW_RECORDED, 'worker:review:s1', 'review.recorded:first', JSON.stringify({ verdict: 'changes' }))
      writeBusEvent(bus, MERGE_DONE, 'worker:merge:s1', 'merge.done:second', JSON.stringify({ commit: 'c0ffee', rule: 'auto' }))
      expect(await exited).toBe(0)
      expect(watch.stdout()).toBe(`bus ${REVIEW_RECORDED} card - pr - ${first}\n`)
    }
    finally {
      watch.child.kill()
    }
  }, 20_000)

  it('a merge outside the merge worker wakes the window after the cutoff', async () => {
    const file = journal()
    const bus = path.join(path.dirname(file), 'bus.db')
    writeStop(bus, 1)
    const watch = startWatch(file, [ONCE], bus)
    const exited = watch.exited
    try {
      await watch.watching()
      const db = openBus(bus)
      const closed = prClosed('2026-10-13T18:00:00.000Z', { pr: 810, cardId: 937, merged: true, commit: 'c0ffee', mergedBy: 'E1i', mergedAt: '2026-10-13T17:59:00Z' })
      try {
        appendEvent(db, closed)
      }
      finally {
        db.close()
      }
      expect(await exited).toBe(0)
      expect(watch.stdout()).toBe(`bus ${PR_CLOSED} card 937 pr 810 ${typeof closed.payload === 'string' ? closed.payload : JSON.stringify(closed.payload)}\n`)
      expect(existsSync(path.join(path.dirname(file), 'ghosts.jsonl'))).toBe(false)
    }
    finally {
      watch.child.kill()
    }
  }, 20_000)

  it('without --once keeps waiting after the first waking event', async () => {
    const file = journal()
    const bus = path.join(path.dirname(file), 'bus.db')
    writeStop(bus, 1)
    const watch = startWatch(file, [], bus)
    try {
      await watch.watching()
      writeBusEvent(bus, REVIEW_RECORDED, 'worker:review:s1', 'review.recorded:waits', JSON.stringify({ verdict: 'pass' }))
      await waitFor(() => watch.stdout().includes('\n'), () => 'the line for the review.recorded', DEADLINE_MS)
      writeBusEvent(bus, MERGE_DONE, 'worker:merge:s1', 'merge.done:waits', JSON.stringify({ commit: 'c0ffee', rule: 'auto' }))
      await waitFor(() => watch.stdout().split('\n').length > 2, () => 'the line for the merge.done after the first waking event', DEADLINE_MS)
      expect(watch.child.exitCode).toBeNull()
    }
    finally {
      watch.child.kill()
    }
  }, 20_000)

  it('an event that does not wake does not end --once, and the next waking one does', async () => {
    const file = journal()
    const bus = path.join(path.dirname(file), 'bus.db')
    writeStop(bus, 1)
    const watch = startWatch(file, [ONCE], bus)
    const exited = watch.exited
    try {
      await watch.watching()
      writeBusEvent(bus, PR_OBSERVED, 'netwatch', 'pr.observed:green-once', JSON.stringify({ ci: 'green' }))
      writeBusEvent(bus, 'chain.observed', 'reducer', 'chain.observed:once', JSON.stringify({ alive: true }))
      append(file, { event: 'path', task: '930' })
      const merge = writeBusEvent(bus, MERGE_DONE, 'worker:merge:s1', 'merge.done:once', JSON.stringify({ commit: 'c0ffee', rule: 'auto' }))
      expect(await exited).toBe(0)
      expect(watch.stdout()).toBe(`bus ${MERGE_DONE} card - pr - ${merge}\n`)
    }
    finally {
      watch.child.kill()
    }
  }, 20_000)
})

const WRITES_UNTIL_EXIT = `
const { writeFileSync } = require('node:fs')
const path = require('node:path')
let n = 0
const write = () => { writeFileSync(path.join(process.argv[1], 'side-' + n++), ''); setImmediate(write) }
process.on('SIGTERM', () => setTimeout(() => process.exit(0), 300))
console.error('${WATCHING}')
write()
`

describe('the teardown waits for every child it started', () => {
  it('the teardown removes a killed child’s directory only after it exited', async () => {
    const writers = Array.from({ length: 8 }, () => observe(spawn(process.execPath, ['-e', WRITES_UNTIL_EXIT, path.dirname(journal())], { stdio: ['ignore', 'pipe', 'pipe'] }), WATCHING))
    await Promise.all(writers.map(async writer => writer.watching()))
    for (const writer of writers)
      writer.child.kill()
  })
})

describe('pnpm miko:watch --once keeps its cursor in a SQLite file that one consumer holds', () => {
  const storeOf = (file: string): string => path.join(path.dirname(file), ONCE_STORE)
  const busOf = (file: string): string => path.join(path.dirname(file), 'bus.db')

  function storedCursor(file: string): { journal_offset: number, bus_id: number } {
    const db = new DatabaseSync(storeOf(file))
    try {
      return { ...db.prepare('SELECT journal_offset, bus_id FROM cursor WHERE id = 1').get() as { journal_offset: number, bus_id: number } }
    }
    finally {
      db.close()
    }
  }

  function seed(file: string, cursor: { offset: number, busId: number }): void {
    OnceStore.open(WINDOW_SESSION_BUS.openStore, storeOf(file), { file: path.join(path.dirname(file), LEGACY_CURSOR), text: JSON.stringify(cursor) }, () => cursor, Date.now).close()
  }

  async function runOnceToEnd(file: string, extra: string[] = []): Promise<{ code: number | null, stdout: string, stderr: string }> {
    const watch = startWatch(file, [ONCE, ...extra], busOf(file))
    try {
      const code = await watch.exited
      return { code, stdout: watch.stdout(), stderr: watch.stderr() }
    }
    finally {
      watch.child.kill()
    }
  }

  it('a first --once with no cursor reports on stderr the position it fixed and delivers nothing from before it', async () => {
    const file = journal()
    writeStop(busOf(file), 1)
    const watch = startWatch(file, [ONCE], busOf(file))
    try {
      await watch.watching()
      expect(watch.stderr()).toContain(`no cursor: initialized at journal offset 0, bus id 1; earlier events are not delivered`)
      const merge = append(file, { event: 'merge', task: '930' })
      expect(await watch.exited).toBe(0)
      expect(watch.stdout()).toBe(`${ghost(merge)}\n`)
    }
    finally {
      watch.child.kill()
    }
  }, 20_000)

  it('while one --once holds the file and waits, a second --once exits non-zero at once naming the file, and the first goes on waiting', async () => {
    const file = journal()
    writeStop(busOf(file), 1)
    const first = startWatch(file, [ONCE], busOf(file))
    try {
      await first.watching()
      const second = await runOnceToEnd(file)
      expect(second.code).toBe(1)
      expect(second.stderr).toContain(`${ANOTHER_CONSUMER} on ${storeOf(file)}`)
      expect(first.child.exitCode).toBeNull()
      const merge = append(file, { event: 'merge', task: '930' })
      expect(await first.exited).toBe(0)
      expect(first.stdout()).toBe(`${ghost(merge)}\n`)
    }
    finally {
      first.child.kill()
    }
  }, 30_000)

  it('a --once killed by SIGKILL before any event leaves the file free, and the next --once takes it at once and gets the event', async () => {
    const file = journal()
    writeStop(busOf(file), 1)
    const first = startNode(file, [WATCH, ONCE], busOf(file))
    await first.watching()
    first.child.kill('SIGKILL')
    await first.exited
    const merge = append(file, { event: 'merge', task: '930' })
    expect(await runOnceToEnd(file)).toMatchObject({ code: 0, stdout: `${ghost(merge)}\n` })
  }, 30_000)

  it('a --once stopped after its line is written and before COMMIT leaves the cursor where it was, and the next --once delivers the event again', async () => {
    const file = journal()
    writeStop(busOf(file), 1)
    seed(file, { offset: 0, busId: 1 })
    const before = storedCursor(file)
    const merge = append(file, { event: 'merge', task: '930' })
    const pausedBeforeCommit = 'paused before COMMIT'
    const script = [
      `const { productionDeps } = await import(${JSON.stringify(pathToFileURL(WATCH).href)})`,
      `const { runOnce } = await import(${JSON.stringify(pathToFileURL(WATCH_LIBRARY).href)})`,
      `const { claudeClient } = await import(${JSON.stringify(pathToFileURL(CLAUDE_CLIENT).href)})`,
      'const handoff = process.env.CONSTRUCT_HANDOFF_DIR',
      `const deps = { ...productionDeps(handoff, process.env.CONSTRUCT_BUS_DB, claudeClient), beforeCommit: () => { process.stderr.write(${JSON.stringify(`${pausedBeforeCommit}\n`)}); return new Promise(() => {}) } }`,
      'await runOnce(handoff, deps, Date.now)',
    ].join('\n')
    const paused = startNode(file, ['--input-type=module', '--eval', script], busOf(file))
    await waitFor(() => paused.stderr().includes(pausedBeforeCommit), () => `"${pausedBeforeCommit}" on stderr (stderr so far: ${JSON.stringify(paused.stderr())})`, DEADLINE_MS)
    expect(paused.stdout()).toBe(`${ghost(merge)}\n`)
    paused.child.kill('SIGKILL')
    await paused.exited
    expect(storedCursor(file)).toEqual(before)
    expect(await runOnceToEnd(file)).toMatchObject({ code: 0, stdout: `${ghost(merge)}\n` })
    expect(storedCursor(file)).toEqual({ journal_offset: 0, bus_id: 2 })
  }, 30_000)

  it('a --once whose stdout reader is gone exits non-zero and leaves the cursor where it was', async () => {
    const file = journal()
    writeStop(busOf(file), 1)
    seed(file, { offset: 0, busId: 1 })
    const before = storedCursor(file)
    const watch = startWatch(file, [ONCE], busOf(file))
    try {
      await watch.watching()
      watch.child.stdout!.destroy()
      const merge = append(file, { event: 'merge', task: '930' })
      expect(await watch.exited).toBe(1)
      expect(watch.stderr()).toContain('could not be written to stdout')
      expect(storedCursor(file)).toEqual(before)
      expect(await runOnceToEnd(file)).toMatchObject({ code: 0, stdout: `${ghost(merge)}\n` })
    }
    finally {
      watch.child.kill()
    }
  }, 30_000)

  it('a damaged cursor file makes --once exit non-zero with its path and leaves the file as it was', async () => {
    const file = journal()
    const damaged = 'not a database '.repeat(100)
    writeFileSync(storeOf(file), damaged)
    const run = await runOnceToEnd(file)
    expect(run.code).toBe(1)
    expect(run.stderr).toContain(`${storeOf(file)} cannot be opened as the --once cursor`)
    expect(readFileSync(storeOf(file), 'utf8')).toBe(damaged)
  }, 20_000)

  it('an existing miko-watch.json moves into the SQLite cursor without losing its position and is removed after the commit', async () => {
    const file = journal()
    writeStop(busOf(file), 1)
    const legacy = path.join(path.dirname(file), LEGACY_CURSOR)
    writeFileSync(legacy, JSON.stringify({ offset: 0, busId: 1 }))
    const merge = append(file, { event: 'merge', task: 'written-before-the-move' })
    const run = await runOnceToEnd(file)
    expect(run).toMatchObject({ code: 0, stdout: `${ghost(merge)}\n` })
    expect(run.stderr).toContain(`the cursor moved into ${storeOf(file)}`)
    expect(existsSync(legacy)).toBe(false)
  }, 20_000)

  it('a cursor the previous build left at a journal offset delivers from the bus alone, and a line still in ghosts.jsonl wakes nothing', async () => {
    const file = journal()
    writeStop(busOf(file), 1)
    const stale = `${JSON.stringify({ event: 'merge', task: 'only-in-the-old-journal' })}\n`
    writeFileSync(path.join(path.dirname(file), 'ghosts.jsonl'), stale)
    seed(file, { offset: Buffer.byteLength(stale) + 4096, busId: 1 })
    const merge = append(file, { event: 'merge', task: '930' })
    expect(await runOnceToEnd(file)).toMatchObject({ code: 0, stdout: `${ghost(merge)}\n` })
  }, 20_000)

  it('an invalid miko-watch.json makes --once exit non-zero with its path and moves nothing', async () => {
    const file = journal()
    writeStop(busOf(file), 1)
    const legacy = path.join(path.dirname(file), LEGACY_CURSOR)
    writeFileSync(legacy, '{"offset":')
    const run = await runOnceToEnd(file)
    expect(run.code).toBe(1)
    expect(run.stderr).toContain(`the old cursor ${legacy} is not`)
    expect(existsSync(legacy)).toBe(true)
  }, 20_000)

  it('waking events that one pass sees together — journal and bus, then two in the bus — are delivered by successive runs one by one', async () => {
    const file = journal()
    const bus = busOf(file)
    writeStop(bus, 1)
    seed(file, { offset: 0, busId: 1 })
    const merge = append(file, { event: 'merge', task: '930' })
    const review = writeBusEvent(bus, REVIEW_RECORDED, 'worker:review:s1', 'review.recorded:pass-1', JSON.stringify({ verdict: 'changes', n: 1 }))
    expect(await runOnceToEnd(file)).toMatchObject({ code: 0, stdout: `${ghost(merge)}\n` })
    expect(await runOnceToEnd(file)).toMatchObject({ code: 0, stdout: `bus ${REVIEW_RECORDED} card - pr - ${review}\n` })
    const first = writeBusEvent(bus, MERGE_DONE, 'worker:merge:s1', 'merge.done:pass-2', JSON.stringify({ commit: 'c0ffee' }))
    const second = writeBusEvent(bus, CARD_CLOSED, 'reducer', 'card.closed:pass-2', JSON.stringify({ verification: 'run' }))
    expect(await runOnceToEnd(file)).toMatchObject({ code: 0, stdout: `bus ${MERGE_DONE} card - pr - ${first}\n` })
    expect(await runOnceToEnd(file)).toMatchObject({ code: 0, stdout: `bus ${CARD_CLOSED} card - pr - ${second}\n` })
  }, 60_000)

  it('a bus line carries the card_id and pr of its event', async () => {
    const file = journal()
    const bus = busOf(file)
    writeStop(bus, 1)
    seed(file, { offset: 0, busId: 1 })
    const review = writeBusEvent(bus, REVIEW_RECORDED, 'worker:review:s1', 'review.recorded:card', JSON.stringify({ verdict: 'pass' }), 818, null, 943)
    expect(await runOnceToEnd(file)).toMatchObject({ code: 0, stdout: `bus ${REVIEW_RECORDED} card 943 pr 818 ${review}\n` })
  }, 20_000)

  it('with --card the once run skips the events of other cards and wakes on its own', async () => {
    const file = journal()
    const bus = busOf(file)
    writeStop(bus, 1)
    const start = 0
    seed(file, { offset: start, busId: 1 })
    append(file, { event: 'merge', task: '942' })
    writeBusEvent(bus, CARD_CLOSED, 'reducer', 'card.closed:942', JSON.stringify({ verification: 'run' }), 817, null, 942)
    writeBusEvent(bus, REVIEW_RECORDED, 'worker:review:s1', 'review.recorded:no-card', JSON.stringify({ verdict: 'pass' }), 816)
    const skipped = { offset: 0, busId: 3 }
    const busOnly = (id: number, cardId: number): BusEvent => ({ id, type: CARD_CLOSED, cardId, pr: 817, head: null, payload: '{}' })
    expect(selectOnce({ offset: start, busId: 1 }, { ...fileDeps(file, [busOnly(2, 942), busOnly(3, 942)]), lastBusId: () => 3 }, 943)).toEqual({ line: null, cursor: skipped })
    const own = writeBusEvent(bus, MERGE_DONE, 'worker:merge:s1', 'merge.done:943', JSON.stringify({ commit: 'c0ffee' }), 818, null, 943)
    const watch = startWatch(file, [ONCE, '--card', '943'], bus)
    try {
      expect(await watch.exited).toBe(0)
      expect(watch.stdout()).toBe(`bus ${MERGE_DONE} card 943 pr 818 ${own}\n`)
    }
    finally {
      watch.child.kill()
    }
    expect(storedCursor(file)).toEqual({ journal_offset: skipped.offset, bus_id: 5 })
  }, 20_000)

  it('miko:watch --once --card N wakes on review.rounds_spent of its own pull request and its line names the round limit and the owner decision it needs', async () => {
    const file = journal()
    const bus = busOf(file)
    writeStop(bus, 1)
    seed(file, { offset: 0, busId: 1 })
    const payload = writeBusEvent(bus, REVIEW_ROUNDS_SPENT, 'worker:review:s1', 'review.rounds_spent:818', JSON.stringify({ state: 'round_limit_reached', pr: 818, rounds: 3 }), 818, null, 943)
    const result = await runOnceToEnd(file, ['--card', '943'])
    expect(result.code).toBe(0)
    expect(result.stdout).toContain(`bus ${REVIEW_ROUNDS_SPENT} card 943 pr 818`)
    expect(result.stdout).toContain('round limit')
    expect(result.stdout).toContain('allow-merge')
    expect(result.stdout).toContain(payload)
  }, 20_000)

  it('miko:watch --once --card N does not wake on review.rounds_spent of another card', () => {
    const file = journal()
    const offset = 0
    const events: BusEvent[] = [{ id: 2, type: REVIEW_ROUNDS_SPENT, cardId: 942, pr: 817, head: null, payload: '{}' }]
    expect(selectOnce({ offset, busId: 1 }, { ...fileDeps(file, events), lastBusId: () => 2 }, 943)).toEqual({ line: null, cursor: { offset, busId: 2 } })
  })

  it('with --card the once run prints a ghost line of its own card and skips one of another', () => {
    const file = journal()
    append(file, { event: 'merge', task: '942' })
    const own = append(file, { event: 'merge', task: '943' })
    expect(selectOnce({ offset: 0, busId: 0 }, busDeps(file), 943)).toEqual({ line: ghost(own), cursor: { offset: 0, busId: 2 } })
  })

  it('with --card the skips of other cards are kept when the pass stops at an event past its end', () => {
    const file = journal()
    const offset = 0
    const events: BusEvent[] = [
      { id: 2, type: CARD_CLOSED, cardId: 942, pr: 817, head: null, payload: '{}' },
      { id: 4, type: MERGE_DONE, cardId: 943, pr: 818, head: null, payload: '{}' },
    ]
    expect(selectOnce({ offset, busId: 1 }, { ...fileDeps(file, events), lastBusId: () => 3 }, 943)).toEqual({ line: null, cursor: { offset, busId: 2 } })
  })

  it('the skip line names the bus id the cursor was committed through', () => {
    expect(skippedLine(2)).toBe('skipped through bus id 2')
  })

  it('a --card once run killed while it waits leaves the cursor past the events of other cards it skipped', async () => {
    const file = journal()
    const bus = busOf(file)
    writeStop(bus, 1)
    seed(file, { offset: 0, busId: 1 })
    append(file, { event: 'merge', task: '942' })
    writeBusEvent(bus, CARD_CLOSED, 'reducer', 'card.closed:942', JSON.stringify({ verification: 'run' }), 817, null, 942)
    const waiting = startNode(file, [WATCH, ONCE, '--card', '943'], bus)
    await waiting.watching()
    await waitFor(() => waiting.stderr().includes(skippedLine(3)), () => `"${skippedLine(3)}" on stderr (stderr so far: ${JSON.stringify(waiting.stderr())})`, DEADLINE_MS)
    waiting.child.kill('SIGKILL')
    await waiting.exited
    expect(waiting.stdout()).toBe('')
    expect(storedCursor(file)).toEqual({ journal_offset: 0, bus_id: 3 })
  }, 30_000)

  it('two --once started together: exactly one takes the file and waits, the other refuses', async () => {
    const file = journal()
    writeStop(busOf(file), 1)
    const watches = [startWatch(file, [ONCE], busOf(file)), startWatch(file, [ONCE], busOf(file))]
    try {
      const refused = await Promise.race(watches.map(async (watch, index) => ({ index, code: await watch.exited })))
      expect(refused.code).toBe(1)
      expect(watches[refused.index]!.stderr()).toContain(`${ANOTHER_CONSUMER} on ${storeOf(file)}`)
      const winner = watches[1 - refused.index]!
      await winner.watching()
      const merge = append(file, { event: 'merge', task: '930' })
      expect(await winner.exited).toBe(0)
      expect(winner.stdout()).toBe(`${ghost(merge)}\n`)
    }
    finally {
      for (const watch of watches)
        watch.child.kill()
    }
  }, 30_000)

  it('a pass reads to the end it fixed: an event after it waits for the next pass, and the cursor moves only to the delivered event', () => {
    const file = journal()
    const merge = JSON.stringify({ event: 'merge', task: '930' })
    const late = JSON.stringify({ event: 'fall', task: '931' })
    const events: BusEvent[] = [
      { id: 1, type: GHOST_LINE, cardId: null, pr: null, head: null, payload: merge },
      { id: 2, type: MERGE_DONE, cardId: null, pr: 805, head: 'h', payload: '{"commit":"c0ffee"}' },
      { id: 3, type: PR_OBSERVED, cardId: null, pr: 805, head: 'h', payload: '{"ci":"green"}' },
      { id: 5, type: REVIEW_RECORDED, cardId: null, pr: 805, head: 'h', payload: '{"verdict":"pass"}' },
      { id: 6, type: GHOST_LINE, cardId: null, pr: null, head: null, payload: late },
    ]
    let busEnd = 3
    const deps = { ...fileDeps(file, events), lastBusId: () => busEnd }
    expect(selectOnce({ offset: 0, busId: 0 }, deps)).toEqual({ line: ghost(merge), cursor: { offset: 0, busId: 1 } })
    expect(selectOnce({ offset: 0, busId: 1 }, deps)).toEqual({ line: `bus ${MERGE_DONE} card - pr 805 {"commit":"c0ffee"}`, cursor: { offset: 0, busId: 2 } })
    expect(selectOnce({ offset: 0, busId: 2 }, deps)).toBeUndefined()
    busEnd = 5
    expect(selectOnce({ offset: 0, busId: 2 }, deps)).toEqual({ line: `bus ${REVIEW_RECORDED} card - pr 805 {"verdict":"pass"}`, cursor: { offset: 0, busId: 5 } })
    expect(selectOnce({ offset: 0, busId: 5 }, deps)).toBeUndefined()
    busEnd = 6
    expect(selectOnce({ offset: 0, busId: 5 }, deps)).toEqual({ line: ghost(late), cursor: { offset: 0, busId: 6 } })
  })

  it('a --once restarted after a red pr.observed does not wake on a repeat of that red', () => {
    const file = journal()
    const red = (id: number, head: string): BusEvent => ({ id, type: PR_OBSERVED, cardId: null, pr: 805, head, payload: JSON.stringify({ head, ci: 'red' }) })
    const events: BusEvent[] = [red(1, 'a'), red(2, 'a'), red(3, 'b')]
    const deps = { ...fileDeps(file, events), lastBusId: () => 3 }
    expect(selectOnce({ offset: 0, busId: 1 }, deps)).toEqual({ line: `bus ${PR_OBSERVED} card - pr 805 ${red(3, 'b').payload}`, cursor: { offset: 0, busId: 3 } })
  })
})

describe('pnpm miko:watch wakes the window where the bus is stuck, not only on a verdict and CI', () => {
  const denial = (id: number, reason: string, head = 'h1'): BusEvent => ({ id, type: POLICY_DENIED, cardId: 1064, pr: 921, head, payload: JSON.stringify({ command: 'record_verdict', kind: 'technical', reason, detail: 'sandbox.enabled is not true' }) })

  it('wakes on a second policy.denied in a row for one task with the reason and the settings file', () => {
    const file = journal()
    const events: BusEvent[] = []
    const deps = fileDeps(file, events)
    const state = watchState(deps)
    events.push(denial(1, 'no_isolation'))
    expect(tick(state, deps, Date.now())).toEqual([])
    events.push(denial(2, 'no_isolation'))
    const lines = tick(state, deps, Date.now())
    expect(lines).toEqual([`bus ${POLICY_DENIED} card 1064 pr 921 second in a row for one task: reason no_isolation; settings ${USER_SETTINGS} ${denial(2, 'no_isolation').payload}`])
    events.push(denial(3, 'no_isolation'), denial(4, 'other'), denial(5, 'no_isolation', 'h2'))
    expect(tick(state, deps, Date.now())).toEqual([])
    const settings = { ...denial(6, 'no_isolation', 'h2'), payload: JSON.stringify({ command: 'record_verdict', reason: 'no_isolation', settings: '.claude/settings.local.json' }) }
    events.push(settings)
    expect(tick(state, deps, Date.now())).toEqual([`bus ${POLICY_DENIED} card 1064 pr 921 second in a row for one task: reason no_isolation; settings .claude/settings.local.json ${settings.payload}`])
    const offset = 0
    const once = { ...fileDeps(file, events.slice(0, 3)), lastBusId: () => 3 }
    expect(selectOnce({ offset, busId: 1 }, once, 1064)).toEqual({ line: lines[0], cursor: { offset, busId: 2 } })
    expect(selectOnce({ offset, busId: 2 }, once, 1064)).toBeUndefined()
  })

  describe('a refusal only the owner can lift', () => {
    const refusal = (id: number, head = 'h1'): BusEvent => ({ id, type: POLICY_DENIED, cardId: 1669, pr: 1418, head, payload: JSON.stringify({ command: 'merge', kind: 'authority', rule: 'no_shard_merge', detail: 'stays the owner\'s', refused: true }) })
    const line = (event: BusEvent): string => `bus ${POLICY_DENIED} card 1669 pr 1418 refused by authority: rule no_shard_merge; only the owner lifts it ${event.payload}`

    it('one authority denial wakes the window and one technical denial does not', () => {
      const events: BusEvent[] = []
      const deps = fileDeps(journal(), events)
      const state = watchState(deps)
      events.push(denial(1, 'no_isolation'))
      expect(tick(state, deps, Date.now())).toEqual([])
      events.push(refusal(2))
      expect(tick(state, deps, Date.now())).toEqual([line(refusal(2))])
    })

    it('a technical denial with refused true and an authority denial without it wait for the second in a row', () => {
      const payload = (fields: object): string => JSON.stringify({ command: 'merge', ...fields })
      const events: BusEvent[] = [
        { id: 1, type: POLICY_DENIED, cardId: 1, pr: 1, head: 'h1', payload: payload({ kind: 'technical', reason: 'github_error', refused: true }) },
        { id: 2, type: POLICY_DENIED, cardId: 2, pr: 2, head: 'h1', payload: payload({ kind: 'authority', rule: 'reserved' }) },
      ]
      const deps = fileDeps(journal(), events)
      expect(tick(watchState(deps), deps, Date.now())).toEqual([])
    })

    it('the same refusal again wakes nothing, and a refusal of a new head wakes again', () => {
      const events: BusEvent[] = []
      const deps = fileDeps(journal(), events)
      const state = watchState(deps)
      events.push(refusal(1))
      expect(tick(state, deps, Date.now())).toEqual([line(refusal(1))])
      events.push(refusal(2))
      expect(tick(state, deps, Date.now())).toEqual([])
      events.push(refusal(3, 'h2'))
      expect(tick(state, deps, Date.now())).toEqual([line(refusal(3, 'h2'))])
    })

    it('a --once wakes on the first refusal, and one restarted past it does not wake on the repeat', () => {
      const offset = 0
      const events = [refusal(1), refusal(2)]
      const deps = { ...fileDeps(journal(), events), lastBusId: () => 2 }
      expect(selectOnce({ offset, busId: 0 }, deps, 1669)).toEqual({ line: line(refusal(1)), cursor: { offset, busId: 1 } })
      expect(selectOnce({ offset, busId: 1 }, deps, 1669)).toBeUndefined()
    })
  })

  it('a card.waiting for a ladder approval wakes the window', () => {
    const file = journal()
    const offset = 0
    const waiting: BusEvent = { id: 2, type: CARD_WAITING, cardId: 9301, pr: null, head: null, payload: JSON.stringify({ reason: LADDER_APPROVAL, step: 'brief', session: 's', detail: 'its next step waits for the approval of its brief' }) }
    const deps = { ...fileDeps(file, [waiting]), lastBusId: () => 2 }
    expect(selectOnce({ offset, busId: 1 }, deps, 9301)).toEqual({ line: `bus ${CARD_WAITING} card 9301 pr - ${waiting.payload}`, cursor: { offset, busId: 2 } })
    const state = watchState({ ...fileDeps(file), lastBusId: () => 1 })
    expect(tick(state, { ...fileDeps(file, [waiting]), lastBusId: () => 2 }, Date.now())).toEqual([`bus ${CARD_WAITING} card 9301 pr - ${waiting.payload}`])
  })

  it('a worker down past its backoff wakes the window', () => {
    const file = journal()
    const offset = 0
    const bus = path.join(path.dirname(file), 'bus.db')
    const db = openBus(bus)
    recordWorkerDown(SUPERVISOR_BUS, db, '2026-10-20T19:48:00.000Z', { worker: 'bus:review --on --live', failures: 5, cause: '[bus:bg] spawn failed', nextAttemptAt: Date.parse('2026-10-20T19:49:20.000Z') })
    const row = db.prepare('SELECT id, type, card_id, pr, head, payload FROM events WHERE type = ?').get(WORKER_DOWN) as { id: number, type: string, payload: string }
    db.close()
    const down: BusEvent = { id: Number(row.id), type: row.type, cardId: null, pr: null, head: null, payload: row.payload }
    const line = `bus ${WORKER_DOWN} card - pr - ${down.payload}`
    expect(down.payload).toContain('"next_attempt_at":"2026-10-20T19:49:20.000Z"')

    const deps = { ...fileDeps(file, [down]), lastBusId: () => down.id }
    expect(selectOnce({ offset, busId: down.id - 1 }, deps)).toEqual({ line, cursor: { offset, busId: down.id } })
    const state = watchState({ ...fileDeps(file), lastBusId: () => down.id - 1 })
    expect(tick(state, deps, Date.now())).toEqual([line])
  })

  it('wakes on card.stopped after a session death', () => {
    const file = journal()
    const offset = 0
    const stopped: BusEvent = { id: 2, type: CARD_STOPPED, cardId: 1074, pr: null, head: null, payload: JSON.stringify({ reason: 'fault', detail: 'the session died a third time' }) }
    const deps = { ...fileDeps(file, [stopped]), lastBusId: () => 2 }
    expect(selectOnce({ offset, busId: 1 }, deps, 1074)).toEqual({ line: `bus ${CARD_STOPPED} card 1074 pr - ${stopped.payload}`, cursor: { offset, busId: 2 } })
  })

  it('wakes on a card with no new event for more than 20 minutes while the bus is alive', async () => {
    const now = Date.parse('2026-10-19T12:00:00.000Z')
    const at = (ms: number): string => new Date(now - ms).toISOString()
    const card = (cardId: number, ms: number): CardActivity => ({ cardId, lastEventId: cardId, lastType: 'card.started', lastTs: at(ms) })
    expect(stalledOf([card(1, STALL_MS + 1), card(2, STALL_MS)], at(0), now)).toEqual([card(1, STALL_MS + 1)])
    expect(stalledOf([card(1, STALL_MS + 1)], at(BUS_ALIVE_MS + 1), now)).toEqual([])
    expect(stalledOf([card(1, STALL_MS + 1)], undefined, now)).toEqual([])

    const file = journal()
    const stalls: CardActivity[] = [card(951, 7 * 24 * 60 * 60_000)]
    const deps = { ...fileDeps(file), stalls: () => [...stalls] }
    const state = watchState(deps)
    expect(tick(state, deps, now)).toEqual([])
    stalls.push(card(1071, STALL_MS + 60_000))
    expect(tick(state, deps, now)).toEqual([`stall card 1071: no new event for 21 minutes since card.started at ${at(STALL_MS + 60_000)}, while the bus is alive`])
    expect(tick(state, deps, now)).toEqual([])

    let cursor = { offset: 0, busId: 0 }
    const store = {
      cursor: () => cursor,
      write: (next: typeof cursor) => {
        cursor = next
      },
      commit: () => {},
    } as unknown as OnceStore
    const emitted: string[] = []
    let calls = 0
    const old = card(951, 7 * 24 * 60 * 60_000)
    const once = {
      ...fileDeps(file),
      emit: async (line: string) => {
        emitted.push(line)
      },
      stalls: () => calls++ < 2 ? [old] : [old, card(1086, STALL_MS + 60_000)],
    }
    await deliverOnce(store, once, () => now, 1086)
    expect(emitted).toEqual([`stall card 1086: no new event for 21 minutes since card.started at ${at(STALL_MS + 60_000)}, while the bus is alive`])
    expect(cursor).toEqual({ offset: 0, busId: 0 })
  }, 10_000)

  it('the streaming watch counts a policy.denied from before its start toward a second in a row, as --once does', () => {
    const file = journal()
    const events: BusEvent[] = [denial(1, 'no_isolation')]
    const deps = { ...fileDeps(file, events), lastBusId: () => 1 }
    const state = watchState(deps)
    events.push(denial(2, 'no_isolation'))
    const lines = tick(state, deps, Date.now())
    expect(lines).toEqual([`bus ${POLICY_DENIED} card 1064 pr 921 second in a row for one task: reason no_isolation; settings ${USER_SETTINGS} ${denial(2, 'no_isolation').payload}`])
    const offset = 0
    const once = { ...deps, lastBusId: () => 2 }
    expect(selectOnce({ offset, busId: 1 }, once)).toEqual({ line: lines[0], cursor: { offset, busId: 2 } })
  })

  it('two cards that stall in the same poll both wake a --once with no --card', async () => {
    const now = Date.parse('2026-10-19T12:00:00.000Z')
    const at = (ms: number): string => new Date(now - ms).toISOString()
    const card = (cardId: number): CardActivity => ({ cardId, lastEventId: cardId, lastType: 'card.started', lastTs: at(STALL_MS + 60_000) })
    const file = journal()
    let cursor = { offset: 0, busId: 0 }
    const store = {
      cursor: () => cursor,
      write: (next: typeof cursor) => {
        cursor = next
      },
      commit: () => {},
    } as unknown as OnceStore
    const emitted: string[] = []
    let calls = 0
    const once = {
      ...fileDeps(file),
      emit: async (line: string) => {
        emitted.push(line)
      },
      stalls: () => calls++ < 1 ? [] : [card(1071), card(1086)],
    }
    await deliverOnce(store, once, () => now)
    expect(emitted).toEqual([[1071, 1086].map(id => `stall card ${id}: no new event for 21 minutes since card.started at ${at(STALL_MS + 60_000)}, while the bus is alive`).join('\n')])
  })

  it('a stall that holds wakes once: two --once runs over the same stall, the second does not wake, and a new event of the card wakes again', async () => {
    const now = Date.parse('2026-10-21T12:00:00.000Z')
    const at = (ms: number): string => new Date(now - ms).toISOString()
    const stall = (lastEventId: number): CardActivity => ({ cardId: 1071, lastEventId, lastType: 'card.started', lastTs: at(STALL_MS + 60_000) })
    const file = journal()
    let cursor = { offset: 0, busId: 0 }
    const store = {
      cursor: () => cursor,
      write: (next: typeof cursor) => {
        cursor = next
      },
      commit: () => {},
    } as unknown as OnceStore
    const emitted: string[] = []
    let holding = stall(40)
    let beats = 0
    const deps = {
      ...busDeps(file),
      emit: async (line: string) => {
        emitted.push(line)
      },
      stalls: () => [holding],
      beat: () => {
        if (++beats % 2 === 0)
          append(file, { event: 'fall', task: `fence-${beats}` })
      },
    }
    const line = `stall card 1071: no new event for 21 minutes since card.started at ${at(STALL_MS + 60_000)}, while the bus is alive`

    await deliverOnce(store, deps, () => now)
    expect(emitted).toEqual([line])
    beats = 0
    await deliverOnce(store, deps, () => now)
    expect(emitted.slice(1)).toEqual([ghost(JSON.stringify({ event: 'fall', task: 'fence-2' }))])

    holding = stall(41)
    await deliverOnce(store, deps, () => now)
    expect(emitted.slice(2)).toEqual([line])
  }, 10_000)

  it('the stalls a --once woke on live beside the cursor, so a later process does not wake on them again', () => {
    const handoff = mkdtempSync(path.join(tmpdir(), 'miko-watch-woken-'))
    roots.push(handoff)
    const deps = productionDeps(handoff, path.join(handoff, 'bus.db'), claudeClient)
    const card = (cardId: number, lastEventId: number): CardActivity => ({ cardId, lastEventId, lastType: 'card.started', lastTs: '2026-10-21T11:00:00.000Z' })
    expect(deps.wokenStalls()).toEqual(new Map())
    deps.rememberStalls([card(1071, 40), card(1086, 7)])
    deps.rememberStalls([card(1071, 12)])
    expect(productionDeps(handoff, path.join(handoff, 'bus.db'), claudeClient).wokenStalls()).toEqual(new Map([[1071, 40], [1086, 7]]))
    expect(readFileSync(path.join(handoff, WOKEN_STALLS), 'utf8')).toBe('{"1071":40,"1086":7}\n')
    for (const text of ['[]', '{"x":1}', '{"1071":0}', '{"1071":"40"}', 'not json'])
      expect(parseWokenStalls(text), text).toBeUndefined()
    writeFileSync(path.join(handoff, WOKEN_STALLS), '{"1071":"40"}')
    expect(() => deps.wokenStalls()).toThrow(`${WOKEN_STALLS} is not {"<card>": <last event id it woke on>}`)
  })

  it('a silence the supervisor judged wakes a --once of that card once, through the cursor', () => {
    const file = journal()
    const bus = path.join(path.dirname(file), 'bus.db')
    const db = openBus(bus)
    try {
      for (const ts of ['2026-10-21T12:00:00.000Z', '2026-10-21T12:00:30.000Z'])
        recordJudged(WINDOW_SESSION_BUS, db, ts, { process: 'card:1071', lastBeat: '2026-10-21T11:30:00.000Z', silentMs: 30 * 60_000 })
    }
    finally {
      db.close()
    }
    const deps = productionDeps(path.dirname(file), bus, claudeClient)
    const judged = deps.busEventsAfter(0)
    expect(judged.map(event => [event.type, cardOfEvent(event)])).toEqual([[PROCESS_JUDGED, 1071]])
    const offset = 0
    const delivered = selectOnce({ offset, busId: 0 }, deps, 1071)
    expect(delivered).toEqual({ line: `bus ${PROCESS_JUDGED} card - pr - ${judged[0]!.payload}`, cursor: { offset, busId: judged[0]!.id } })
    expect(selectOnce(delivered!.cursor, deps, 1071)).toBeUndefined()
    expect(selectOnce({ offset, busId: 0 }, deps, 1086)).toEqual({ line: null, cursor: { offset, busId: judged[0]!.id } })
  })

  it('the continuous watch wakes on a pull request that turns stuck after it started, not on one stuck before, and names a stopped card', () => {
    const open = (pr: number, cardId: number, ci: string, priority: string | null, cardState = 'in_review'): WindowPr => ({ pr, cardId, head: `h${pr}`, ci, cardState, priority })
    let windowPrs = [open(920, 1070, 'red', null), open(926, 1079, 'green', null), open(931, 1095, 'pending', 'p0')]
    const deps = { ...fileDeps(journal()), stuck: () => stuckOf(windowPrs) }
    const state = watchState(deps)
    expect(tick(state, deps, Date.now())).toEqual([])

    windowPrs = [open(920, 1070, 'red', null), open(926, 1079, 'red', null), open(931, 1095, 'pending', 'p0', 'stopped')]
    expect(tick(state, deps, Date.now())).toEqual([
      'stuck PR #931 card 1095: card stopped, priority p0; the window moves it before it takes a new card',
      'stuck PR #926 card 1079: red CI, priority -; the window moves it before it takes a new card',
    ])
    expect(tick(state, deps, Date.now())).toEqual([])
  })

  it('an open pull request of the window that turns red wakes a --once, the highest-priority stuck one first', async () => {
    const open = (pr: number, cardId: number, ci: string, priority: string | null, cardState = 'in_review'): WindowPr => ({ pr, cardId, head: `h${pr}`, ci, cardState, priority })
    const green = [open(926, 1079, 'green', null), open(929, 1074, 'green', 'p0'), open(931, 1095, 'pending', null, 'stopped')]
    const red = [open(926, 1079, 'red', null), open(929, 1074, 'red', 'p0'), open(931, 1095, 'pending', null, 'stopped')]
    expect(stuckOf(red).map(stuck => stuck.pr)).toEqual([929, 926, 931])
    const file = journal()
    let cursor = { offset: 0, busId: 0 }
    const store = {
      cursor: () => cursor,
      write: (next: typeof cursor) => {
        cursor = next
      },
      commit: () => {},
    } as unknown as OnceStore
    const emitted: string[] = []
    let calls = 0
    const once = {
      ...fileDeps(file),
      emit: async (line: string) => {
        emitted.push(line)
      },
      stuck: () => stuckOf(calls++ < 1 ? green : red),
    }
    await deliverOnce(store, once, Date.now)
    expect(emitted).toEqual([[
      'stuck PR #929 card 1074: red CI, priority p0; the window moves it before it takes a new card',
      'stuck PR #926 card 1079: red CI, priority -; the window moves it before it takes a new card',
    ].join('\n')])
  })
})

describe('miko:watch wakes the window once per unchanged signal, whatever its kind', () => {
  const NOW = Date.parse('2026-11-24T08:00:00.000Z')
  const beatAt = (minutesAgo: number): string => new Date(NOW - minutesAgo * 60_000).toISOString()
  const endedAt = (minutesAgo: number): BoardBeat => ({ ts: beatAt(minutesAgo), building: false })
  const OTHER_KIND: WatchSignal = { kind: 'any kind', subject: 'any subject', facts: 'fact 1', line: 'any kind: fact 1' }

  interface Reading { emitted: string[], run: () => Promise<void>, fenceLine: () => string | undefined }

  function onceWatch(reading: () => WatchSignal[]): Reading {
    const events: BusEvent[] = []
    let cursor = { offset: 0, busId: 0 }
    const store = {
      cursor: () => cursor,
      write: (next: typeof cursor) => {
        cursor = next
      },
      commit: () => {},
    } as unknown as OnceStore
    const emitted: string[] = []
    let beats = 0
    let fence: BusEvent | undefined
    const deps: WatchDeps = {
      ...fileDeps(journal(), events),
      lastBusId: () => events.at(-1)?.id ?? 0,
      signals: () => reading(),
      emit: async (line) => {
        emitted.push(line)
      },
      beat: () => {
        if (++beats === 3) {
          fence = { id: events.length + 1, type: MERGE_DONE, cardId: null, pr: 1, head: null, payload: JSON.stringify({ fence: events.length + 1 }) }
          events.push(fence)
        }
      },
    }
    return {
      emitted,
      run: async () => {
        beats = 0
        await deliverOnce(store, deps, () => NOW)
      },
      fenceLine: () => fence === undefined ? undefined : `bus ${MERGE_DONE} card - pr 1 ${fence.payload}`,
    }
  }

  it('a second unchanged signal of the same kind and subject does not wake the window', async () => {
    for (const signal of [boardStaleOf(WINDOW_SESSION_BUS, endedAt(5), NOW)[0]!, OTHER_KIND]) {
      const watch = onceWatch(() => [signal])
      await watch.run()
      expect(watch.emitted).toEqual([signal.line])
      await watch.run()
      expect(watch.emitted.slice(1), signal.kind).toEqual([watch.fenceLine()])
    }
  }, 10_000)

  it('a signal with a new fact wakes the window again', async () => {
    let reading = [boardStaleOf(WINDOW_SESSION_BUS, endedAt(5), NOW)[0]!, OTHER_KIND]
    const watch = onceWatch(() => reading)
    await watch.run()
    expect(watch.emitted).toEqual([reading.map(signal => signal.line).join('\n')])
    reading = [boardStaleOf(WINDOW_SESSION_BUS, endedAt(2), NOW)[0]!, { ...OTHER_KIND, facts: 'fact 2', line: 'any kind: fact 2' }]
    await watch.run()
    expect(watch.emitted.slice(1)).toEqual([reading.map(signal => signal.line).join('\n')])
    expect(reading[0]!.kind).toBe(BOARD_STALE)
  }, 10_000)

  it('a signal of the same kind about another subject is not the same signal', () => {
    const deps = fileDeps(journal())
    const state = watchState(deps)
    const other = { ...OTHER_KIND, subject: 'another subject', line: 'any kind: another subject' }
    expect(tick(state, { ...deps, signals: () => [OTHER_KIND] }, NOW)).toEqual([OTHER_KIND.line])
    expect(tick(state, { ...deps, signals: () => [OTHER_KIND, other] }, NOW)).toEqual([other.line])
    expect(tick(state, { ...deps, signals: () => [OTHER_KIND, other] }, NOW)).toEqual([])
  })

  it('the signals a --once woke on live beside the cursor, so a later process does not wake on them again', () => {
    const handoff = mkdtempSync(path.join(tmpdir(), 'miko-watch-signals-'))
    roots.push(handoff)
    const deps = productionDeps(handoff, path.join(handoff, 'bus.db'), claudeClient)
    expect(deps.wokenSignals()).toEqual(new Map())
    deps.rememberSignals([boardStaleOf(WINDOW_SESSION_BUS, endedAt(5), NOW)[0]!, OTHER_KIND])
    deps.rememberSignals([{ ...OTHER_KIND, facts: 'fact 2' }])
    expect(productionDeps(handoff, path.join(handoff, 'bus.db'), claudeClient).wokenSignals()).toEqual(new Map([[`${BOARD_STALE} · board timer`, beatAt(5)], ['any kind · any subject', 'fact 2']]))
    expect(existsSync(path.join(handoff, WOKEN_SIGNALS))).toBe(true)
  })
})

describe('miko:watch reads observed heads and the last event of each pull request through the events contract', () => {
  const HEAD_1 = '1'.repeat(40)
  const HEAD_2 = '2'.repeat(40)

  function written(bus: string, type: string, key: string, pr: number, head: string | null = null, cardId: number | null = null): number {
    writeBusEvent(bus, type, QUEUE_ACTOR, key, '{}', pr, head, cardId)
    const db = openBus(bus)
    try {
      return Number((db.prepare('SELECT max(id) AS id FROM events').get() as { id: number }).id)
    }
    finally {
      db.close()
    }
  }

  it('names the heads of a pull request in the order they were last observed', () => {
    const bus = journal()
    written(bus, PR_OBSERVED, 'observed:1', 7, HEAD_1)
    written(bus, PR_OBSERVED, 'observed:2', 7, HEAD_2)
    const last = written(bus, PR_OBSERVED, 'observed:3', 7, HEAD_1)
    expect(productionDeps(path.dirname(bus), bus, claudeClient).observedHeads(7, last + 1)).toEqual([HEAD_2, HEAD_1])
  })

  it('keeps the last observation and the last witness of every pull request of one card', () => {
    const bus = journal()
    const ids = [PR_OBSERVED, WITNESS_RECORDED].flatMap(type => [written(bus, type, `${type}:7`, 7, null, 9), written(bus, type, `${type}:8`, 8, null, 9)])
    const deps = productionDeps(path.dirname(bus), bus, claudeClient)
    expect(deps.observedUpTo(ids.at(-1)!).map(event => event.id)).toEqual(ids.slice(0, 2))
    expect(deps.witnessedUpTo(ids.at(-1)!).map(event => event.id)).toEqual(ids.slice(2))
  })
})
