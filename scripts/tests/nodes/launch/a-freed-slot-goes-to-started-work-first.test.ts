import type { BusFacts } from '../../../../src/commands/board/bus.js'
import type { MachineClaimant, MachineRecord } from '../../../core/quality/machine-sessions.js'
import type { CardStart, CardStarter, QueuedCard, StartedCard } from '../../../nodes/launch/launch-executor.js'
import type { SessionContinuer } from '../../../nodes/launch/launch-starter.js'
import type { MergeBench } from '../../bus/merge-bench.js'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import process from 'node:process'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, describe, expect, it } from 'vitest'
import { parkingFileText } from '../../../../src/card/parking.js'
import { boardFacts } from '../../../../src/commands/board/bus.js'
import { SLOT_WAIT } from '../../../../src/ui/limit-lore.js'
import { ownerMoveCommand } from '../../../core/command-registry/owner-commands.js'
import { CARD_ADMITTED, CARD_CLOSED, CARD_CONTINUED, CARD_DROPPED, CARD_HELD, CARD_STARTED, CARD_STOPPED, CARD_VERIFIED, CARD_WAITING, COMMAND_EXECUTED } from '../../../core/events/events.js'
import { Rejection } from '../../../core/events/stored-event.js'
import { busNameOfDb, MACHINE_LIMIT_FILE, machineGate, machineHoldLine, MachineSessions } from '../../../core/quality/machine-sessions.js'
import { launchCandidates, plannedStalls } from '../../../nodes/launch/launch-candidates.js'
import { LaunchDuty } from '../../../nodes/launch/launch-worker.js'
import { USAGE_LIMIT, usageLimitDetail } from '../../../nodes/launch/report-collect.js'
import { DISK_FLOOR_BYTES } from '../../../ports/disk.js'
import { SILENT_MS } from '../../../supervisor/liveness-sites.js'
import { BOARD_BUS } from '../../bus/board-on-fake.js'
import { busOnFakeStore, LaunchNodeOnFakeStore, nodeSupplyOnFakeStore } from '../../bus/bus-fake.js'
import { cardTransitionsOnTheFake, eventsOf, LAUNCH_BUS, mergeBench, taskState } from '../../bus/merge-bench.js'

const LAUNCH_ON_THE_FAKE = { rejection: Rejection, bus: LAUNCH_BUS, duty: LaunchDuty }
const NODE_SUPPLY = nodeSupplyOnFakeStore(cardTransitionsOnTheFake())
const { appendEvent } = busOnFakeStore(DatabaseSync, Rejection)

const ANOTHER_BUS = '/home/.construct/owner--repo/bus.db'
const CORES = 16
const LANES = 3
const STARTED = 3062
const NEW = 3058
const OTHER = 3060
const ENDED_PID = process.pid + 4241
const CONTINUED_PID = process.pid + 4242
const BUSY_PID = process.pid + 4243
const GONE_PID = process.pid + 4244
const BUSY: MachineClaimant = { bus: ANOTHER_BUS, role: 'review', cardId: 1 }
const roots: string[] = []
const benches: MergeBench[] = []

afterEach(() => {
  for (const made of benches.splice(0))
    made.close()
  for (const root of roots.splice(0))
    rmSync(root, { recursive: true, force: true })
})

class Room implements CardStarter, SessionContinuer {
  readonly made = mergeBench()
  readonly live = new Set<number>([process.pid, CONTINUED_PID, BUSY_PID])
  readonly machine: MachineSessions
  readonly node: LaunchNodeOnFakeStore
  readonly started: number[] = []
  readonly continued: number[] = []
  heat: 'nominal' | 'heavy' = 'nominal'
  busyCores = 0

  constructor(private readonly slots: number) {
    benches.push(this.made)
    const root = mkdtempSync(path.join(tmpdir(), 'freed-slot-'))
    roots.push(root)
    mkdirSync(path.join(root, 'machine'))
    writeFileSync(path.join(root, 'machine', MACHINE_LIMIT_FILE), JSON.stringify({ sessions: slots }))
    this.machine = new MachineSessions(path.join(root, 'machine'), (record: MachineRecord) => this.live.has(record.pid), CORES, this.made.clock.now, { read: () => ({ busy: this.busyCores, cores: CORES }) })
    this.node = new LaunchNodeOnFakeStore(LAUNCH_ON_THE_FAKE, { silentMs: SILENT_MS, db: this.made.db, starter: this, continuer: this, clock: this.made.clock.now, session: 'node-1', mode: 'live', env: {}, processes: { commandLine: pid => pid === CONTINUED_PID && this.live.has(pid) ? `client s-${STARTED}-c` : null, signalGroup: () => {} }, thermal: { level: () => this.heat }, resulted: () => true, handedOff: () => true, warned: () => true, atContextLine: () => true, committed: () => true, publish: () => {}, disk: () => ({ bavail: 1, bsize: DISK_FLOOR_BYTES }), isolation: () => ({ level: 'full', mechanism: 'claude-code-sandbox', gaps: [] }), lanes: () => LANES, machine: this.machine })
  }

  start(card: QueuedCard): CardStart {
    this.started.push(card.cardId)
    return { kind: 'started', card: { session: `s-${card.cardId}`, worktree: `/trees/mc-${card.cardId}`, branch: `feat/card-${card.cardId}`, base: 'f'.repeat(40), pid: ENDED_PID, pgid: ENDED_PID } }
  }

  continueFrom(card: QueuedCard, from: StartedCard): CardStart {
    this.continued.push(card.cardId)
    return { kind: 'started', card: { ...from, session: `${from.session}-c`, pid: CONTINUED_PID, pgid: CONTINUED_PID } }
  }

  stop(_card: StartedCard): void {}

  records(type: string, cardId: number, payload: Record<string, unknown>, key = 'test'): void {
    appendEvent(this.made.db, { ts: this.made.clock.now().toISOString(), type, actor: 'policy', cardId, pr: null, head: null, dedupeKey: `${type}:${key}:${cardId}`, payload, legacy: false })
  }

  says(type: string, cardId: number, payload: Record<string, unknown>, key = 'test'): void {
    this.records(type, cardId, payload, key)
    this.made.tick()
  }

  admitted(cardId: number, lane: string): void {
    const text = parkingFileText({ card: `#${cardId} card-${cardId} [implement/netwatch/S/cheap/auto] · depends — · blocks —`, branch: `feat/card-${cardId}`, touches: [`scripts/bus/${cardId}.ts`], continue: 'auto', who: 'shift', body: 'Do the card.' })
    this.records(CARD_ADMITTED, cardId, { lane, decision: 'auto', contour: 'cheap', depends: [], admission: `admission-${cardId}`, text })
  }

  async round(): Promise<void> {
    const controller = new AbortController()
    await this.node.run({ pause: async () => controller.abort(), signal: controller.signal, supply: NODE_SUPPLY })
    this.made.tick()
  }

  async withAnEndedSession(): Promise<this> {
    this.admitted(STARTED, 'lane-1')
    this.made.tick()
    await this.round()
    expect(this.started).toEqual([STARTED])
    return this
  }

  async withAWaitingContinuation(): Promise<this> {
    await this.withAnEndedSession()
    this.occupy()
    this.node.stopOverdue()
    this.made.tick()
    expect(this.waiters()).toEqual([STARTED])
    return this
  }

  occupy(): void {
    for (let at = 0; at < this.slots; at += 1)
      expect(this.machine.claim({ ...BUSY, cardId: at + 1 }, BUSY_PID).kind).toBe('claimed')
  }

  freeOne(): void {
    this.machine.release(BUSY)
  }

  claims(claimant: MachineClaimant): string {
    return this.machine.claim(claimant).kind
  }

  waiters(): number[] {
    return this.machine.waiting(busNameOfDb(this.made.db)).map(waiter => waiter.cardId)
  }

  slotWaits(): Record<string, unknown>[] {
    return eventsOf(this.made.db, CARD_WAITING).filter(payload => payload.reason === SLOT_WAIT)
  }

  candidates(): number[] {
    return launchCandidates(LAUNCH_BUS.launches(this.made.db), () => false, () => this.made.clock.now().getTime(), () => {}, [], () => LANES, this.machine).map(candidate => candidate.cardId)
  }

  board(): BusFacts {
    return boardFacts(BOARD_BUS, this.made.db, this.made.clock.now())
  }
}

const newLaunch = (cardId: number, bus = ANOTHER_BUS): MachineClaimant => ({ bus, role: 'launch', cardId })

describe('a freed session slot', () => {
  it('with one free slot, a waiting continuation and a ready new card, the continuation takes the slot', async () => {
    const room = await new Room(1).withAnEndedSession()
    room.admitted(NEW, 'lane-2')
    expect(room.candidates()).toEqual([NEW])
    room.made.tick()
    const newLaunchState = (): string => taskState(room.made.db, `launch:${NEW}:admission-${NEW}`).state
    expect(newLaunchState()).toBe('queued')

    await room.round()
    expect(newLaunchState()).toBe('queued')

    expect(room.continued).toEqual([STARTED])
    expect(room.started).toEqual([STARTED])
    expect(eventsOf(room.made.db, CARD_STARTED)).toHaveLength(1)
    expect(room.machine.live()).toBe(1)
  })

  it('a waiting continuation keeps the freed slot from the new card on every bus until it takes it', async () => {
    const room = await new Room(1).withAWaitingContinuation()
    room.admitted(NEW, 'lane-2')
    room.freeOne()

    expect(room.machine.free()).toBe(0)
    expect(room.candidates()).toEqual([])
    const claim = room.machine.claim(newLaunch(OTHER))
    expect(claim).toEqual({ kind: 'refused', hold: { live: 0, limit: 1, ahead: [{ bus: busNameOfDb(room.made.db), role: 'launch', cardId: STARTED, continues: true }] } })
    expect(claim.kind === 'refused' ? machineHoldLine(claim.hold) : '').toBe(`machine session order: 0 of 1 live sessions across every bus on this machine, and the free places go first to the continuation of #${STARTED}; the start waits until a place is left`)
    expect(plannedStalls(LAUNCH_BUS.launches(room.made.db), room.made.clock.now().getTime(), () => false, [], () => LANES, room.machine).map(card => card.cardId)).toEqual([NEW])

    room.node.stopOverdue()
    expect(room.continued).toEqual([STARTED])
    expect(room.waiters()).toEqual([])
    expect(room.started).toEqual([STARTED])
  })

  it('a continuation refused a slot leaves one card.waiting and one wait record, however many ticks pass', async () => {
    const room = await new Room(1).withAWaitingContinuation()
    for (let tick = 0; tick < 3; tick += 1) {
      room.made.clock.advance(60_000)
      expect(room.node.stopOverdue()).toEqual([])
    }

    expect(room.waiters()).toEqual([STARTED])
    expect(room.slotWaits()).toEqual([{ reason: SLOT_WAIT, session: `s-${STARTED}`, detail: expect.stringContaining('waits for a session slot: machine session limit: 1 of 1') }])
    expect(eventsOf(room.made.db, CARD_STOPPED)).toEqual([])

    room.freeOne()
    room.node.stopOverdue()
    expect(eventsOf(room.made.db, CARD_CONTINUED)).toHaveLength(1)
    expect(room.waiters()).toEqual([])
    expect(room.slotWaits()).toHaveLength(1)
  })

  it('a waiting answer or review takes the slot before a new launch and after a waiting continuation', async () => {
    for (const role of ['answer', 'review'] as const) {
      const room = await new Room(1).withAWaitingContinuation()
      const round: MachineClaimant = { bus: ANOTHER_BUS, role, cardId: OTHER }
      room.machine.waits(round)
      room.freeOne()

      expect(room.claims(newLaunch(NEW))).toBe('refused')
      expect(room.claims(round)).toBe('refused')
      room.node.stopOverdue()
      expect(room.continued).toEqual([STARTED])

      room.live.delete(CONTINUED_PID)
      expect(room.claims(newLaunch(NEW))).toBe('refused')
      expect(room.claims(round)).toBe('claimed')
      room.machine.release(round)
      expect(room.claims(newLaunch(NEW))).toBe('claimed')
    }
  })

  it('an answer and a review are one rank, and a second free slot goes to the next in the order', async () => {
    const room = await new Room(2).withAWaitingContinuation()
    room.machine.waits({ bus: ANOTHER_BUS, role: 'review', cardId: OTHER })
    room.freeOne()
    room.machine.release({ ...BUSY, cardId: 2 })

    expect(room.claims(newLaunch(NEW))).toBe('refused')
    expect(room.claims({ bus: ANOTHER_BUS, role: 'answer', cardId: NEW })).toBe('claimed')
  })

  it('an answer that waits through its gate records its place, and a withdrawn one gives it back', async () => {
    const room = new Room(1)
    room.occupy()
    const seen: number[] = []
    const gate = machineGate(ANOTHER_BUS, 'answer', { machine: room.machine, say: () => {}, pause: async () => {
      seen.push(...room.machine.waiting(ANOTHER_BUS).map(waiter => waiter.cardId))
      room.freeOne()
      expect(room.claims(newLaunch(NEW))).toBe('refused')
    } })
    expect(await gate.start(OTHER, () => true)).toBe(true)
    expect(seen).toEqual([OTHER])
    expect(room.machine.waiting(ANOTHER_BUS)).toEqual([])
  })

  it('a waiter whose card stopped, is held or is closed keeps no slot from a new launch', async () => {
    const ends: Record<string, (room: Room) => void> = {
      'stopped': room => room.says(CARD_STOPPED, STARTED, { reason: 'fault', detail: 'a fault' }),
      'stopped by the owner': room => room.says(COMMAND_EXECUTED, STARTED, { command: ownerMoveCommand('stop', STARTED) }),
      'held': room => room.says(CARD_HELD, STARTED, { request: 1, reason: 'the owner reads it first' }),
      'reported as done': room => room.says(CARD_VERIFIED, STARTED, { verification: 'run', report: 'reports/3062.md' }),
      'closed': (room) => {
        room.says(CARD_VERIFIED, STARTED, { verification: 'run', report: 'reports/3062.md' })
        room.says(CARD_CLOSED, STARTED, { verification: 'run', report: 'reports/3062.md' })
      },
      'dropped': room => room.says(CARD_DROPPED, STARTED, { reason: 'not needed' }),
      'on a usage limit': room => room.says(CARD_WAITING, OTHER, { reason: USAGE_LIMIT, detail: usageLimitDetail(OTHER, 's-other', new Date(room.made.clock.now().getTime() + 3_600_000).toISOString(), room.made.clock.now()) }, USAGE_LIMIT),
      'too hot to start': (room) => {
        room.heat = 'heavy'
      },
    }
    for (const [name, end] of Object.entries(ends)) {
      const room = await new Room(1).withAWaitingContinuation()
      end(room)
      room.freeOne()
      expect(room.claims(newLaunch(NEW)), name).toBe('refused')
      room.node.stopOverdue()
      expect(room.waiters(), name).toEqual([])
      expect(room.continued, name).toEqual([])
      expect(room.claims(newLaunch(NEW)), name).toBe('claimed')
    }
  })

  it('an owner stop on a card whose continuation waits stops the card', async () => {
    const room = await new Room(1).withAWaitingContinuation()
    room.says(COMMAND_EXECUTED, STARTED, { command: ownerMoveCommand('stop', STARTED) })
    expect(room.node.stopOverdue()).toEqual([STARTED])
    expect(eventsOf(room.made.db, CARD_STOPPED)).toEqual([expect.objectContaining({ detail: expect.stringContaining('the owner stopped the card') })])
  })

  it('a dead waiter is not counted, and under overload a waiter keeps its place and no session starts', async () => {
    const dead = new Room(1)
    dead.machine.waits({ bus: ANOTHER_BUS, role: 'answer', cardId: OTHER }, GONE_PID)
    expect(dead.machine.free()).toBe(1)
    expect(dead.claims(newLaunch(NEW))).toBe('claimed')

    const loaded = await new Room(1).withAWaitingContinuation()
    loaded.says(CARD_HELD, STARTED, { request: 1, reason: 'the owner reads it first' })
    loaded.busyCores = CORES
    loaded.node.stopOverdue()
    expect(loaded.waiters()).toEqual([STARTED])
    expect(loaded.started).toEqual([STARTED])
    expect(loaded.continued).toEqual([])

    loaded.busyCores = 0
    loaded.node.stopOverdue()
    expect(loaded.waiters()).toEqual([])
  })

  it('a session recorded as started leaves no wait record of its own', () => {
    const room = new Room(2)
    const own: MachineClaimant = { ...newLaunch(NEW), continues: true }
    room.machine.waits(own)
    room.machine.started(own, { pid: CONTINUED_PID })
    expect(room.machine.waiting(ANOTHER_BUS)).toEqual([])
  })

  it('the board shows a card whose continuation waits as waiting for a slot, not in work', async () => {
    const room = await new Room(1).withAnEndedSession()
    const cardOnTheBoard = (): string | undefined => room.board().cards.find(card => card.id === STARTED)?.stage
    const reasonOnTheBoard = (): string | undefined => room.board().laneHeads?.find(head => head.card === STARTED)?.reason
    expect(cardOnTheBoard()).toBe('in work')
    expect(reasonOnTheBoard()).toBeUndefined()

    room.occupy()
    room.node.stopOverdue()
    room.made.tick()
    expect(cardOnTheBoard()).toBe('planned')
    expect(reasonOnTheBoard()).toContain('waits for a session slot')

    room.freeOne()
    room.node.stopOverdue()
    room.made.tick()
    expect(cardOnTheBoard()).toBe('in work')
    expect(reasonOnTheBoard()).toBeUndefined()
  })
})
