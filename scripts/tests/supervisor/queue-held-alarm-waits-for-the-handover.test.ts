import type { ProcessRow } from '../../ports/process-table.js'
import type { RunningProcess } from '../../supervisor/bg.js'
import type { QueueStarter } from '../bus/bus-fake.js'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, describe, expect, it } from 'vitest'
import { BOARD_ALARM } from '../../core/events/events.js'
import { Rejection } from '../../core/events/stored-event.js'
import { InMemoryProcessTable } from '../../ports/process-table.js'
import { DRAIN_LIMIT_MS } from '../../supervisor/generation-handover.js'
import { livesIn } from '../../supervisor/process-groups.js'
import { GenerationHandover, recordRestarted } from '../bus/bound-supervisor.js'
import { busOnFakeStore, HANDOVER_DEADLINE_MS, leaseHoldersOnFakeStore, QUEUE_HELD, slicesOnFakeStore } from '../bus/bus-fake.js'

const { openBus, recordWorkerIdentity, refusedForAHeldQueue } = busOnFakeStore(DatabaseSync, Rejection)
const LEASE_HOLDER_BUS = leaseHoldersOnFakeStore(DatabaseSync, Rejection)
const slicesOf = slicesOnFakeStore(Rejection)

const OLD_GENERATION = '4e73c46f'.padEnd(40, '0')
const NEW_GENERATION = '2f6c1f38'.padEnd(40, '0')
const STRAY_GENERATION = 'd'.repeat(40)
const HOLDER = 'worker:merge:old'
const HOLDER_PID = 1365
const SUPERVISOR_PID = 74200
const STARTER_PID = 74228
const HOLDER_STARTED = '2026-11-29T15:00:00.000Z'
const HANDED_AT = Date.parse('2026-11-29T15:46:00.000Z')
const MINUTE = 60_000
const roots: string[] = []
const dbs: DatabaseSync[] = []

afterEach(() => {
  for (const db of dbs.splice(0))
    db.close()
  for (const root of roots.splice(0))
    rmSync(root, { recursive: true, force: true })
})

const iso = (ms: number): string => new Date(ms).toISOString()

class Machine {
  readonly db: DatabaseSync
  private readonly rows = new Map<number, ProcessRow>()

  constructor() {
    const root = mkdtempSync(path.join(tmpdir(), 'queue-held-waits-'))
    roots.push(root)
    this.db = openBus(path.join(root, 'bus.db'))
    dbs.push(this.db)
  }

  started(worker: string, pid: number, generation: string, at: string): void {
    this.rows.set(pid, { pid, ppid: 1, pgid: pid, started: at, command: 'node' })
    recordWorkerIdentity(this.db, at, { worker, pid, started: at, instance: worker, generation, pgid: pid, lstart: at })
  }

  readonly identityOf = (pid: number): { lstart: string } | null => {
    const row = this.rows.get(pid)
    return row === undefined ? null : { lstart: row.started }
  }

  handover(atMs: number, handed: string): { step: GenerationHandover, stopped: number[] } {
    const stopped: number[] = []
    const stop = async (running: RunningProcess): Promise<void> => {
      stopped.push(running.pid)
      this.rows.delete(running.pid)
    }
    const lives = (): ReturnType<ReturnType<typeof livesIn>> => livesIn(new InMemoryProcessTable({ rows: [...this.rows.values()] }))()
    return { step: new GenerationHandover(LEASE_HOLDER_BUS, this.db, lives, () => atMs, stop, () => handed), stopped }
  }

  alarms(): number {
    return slicesOf(this.db).slice(BOARD_ALARM, ['reason']).filter(each => each.fields.reason === QUEUE_HELD).length
  }
}

const starter = (attempt: number, generation = NEW_GENERATION): QueueStarter => ({ worker: `worker:merge:new-${attempt}`, pid: STARTER_PID + attempt, generation })

function afterAMerge(): Machine {
  const machine = new Machine()
  machine.started(HOLDER, HOLDER_PID, OLD_GENERATION, HOLDER_STARTED)
  machine.started('worker:supervisor:new', SUPERVISOR_PID, NEW_GENERATION, iso(HANDED_AT))
  recordRestarted(LEASE_HOLDER_BUS, machine.db, iso(HANDED_AT), NEW_GENERATION)
  return machine
}

describe('a queue_held alarm waits for the generation handover', () => {
  it('the deadline the alarm waits for is the deadline of the handover', () => {
    expect(HANDOVER_DEADLINE_MS).toBe(DRAIN_LIMIT_MS)
  })

  it('a starter refused by a live holder of an older generation raises no alarm before the deadline, and one after it', () => {
    const machine = afterAMerge()
    expect(refusedForAHeldQueue(machine.db, iso(HANDED_AT + MINUTE), 'merge', starter(1), machine.identityOf)).toContain(HOLDER)
    expect(refusedForAHeldQueue(machine.db, iso(HANDED_AT + HANDOVER_DEADLINE_MS - 1), 'merge', starter(2), machine.identityOf)).toContain(HOLDER)
    expect(machine.alarms()).toBe(0)

    expect(refusedForAHeldQueue(machine.db, iso(HANDED_AT + HANDOVER_DEADLINE_MS), 'merge', starter(3), machine.identityOf)).toContain(HOLDER)
    expect(machine.alarms()).toBe(1)
  })

  it('the handover stops the holder of the older generation with no alarm, and the next start goes through', async () => {
    const machine = afterAMerge()
    expect(refusedForAHeldQueue(machine.db, iso(HANDED_AT + MINUTE), 'merge', starter(1), machine.identityOf)).not.toBeNull()

    const { step, stopped } = machine.handover(HANDED_AT + 2 * MINUTE, NEW_GENERATION)
    await step.step()

    expect(stopped).toEqual([HOLDER_PID])
    expect(refusedForAHeldQueue(machine.db, iso(HANDED_AT + 3 * MINUTE), 'merge', starter(2), machine.identityOf)).toBeNull()
    expect(machine.alarms()).toBe(0)
  })

  it('a holder of the starter\'s own generation is refused without an alarm, past the deadline too', () => {
    const machine = new Machine()
    machine.started(HOLDER, HOLDER_PID, NEW_GENERATION, iso(HANDED_AT))
    expect(refusedForAHeldQueue(machine.db, iso(HANDED_AT + 2 * HANDOVER_DEADLINE_MS), 'merge', starter(1), machine.identityOf)).toContain('no handover comes')
    expect(machine.alarms()).toBe(0)
  })

  it('a start of a generation no process runs under alarms at once: no handover comes for it', () => {
    const machine = afterAMerge()
    expect(refusedForAHeldQueue(machine.db, iso(HANDED_AT + MINUTE), 'merge', starter(1, STRAY_GENERATION), machine.identityOf)).not.toBeNull()
    expect(machine.alarms()).toBe(1)
  })

  it('a handed generation no process runs under yet supersedes no holder by its generation alone', async () => {
    const machine = new Machine()
    machine.started(HOLDER, HOLDER_PID, OLD_GENERATION, HOLDER_STARTED)
    const { step, stopped } = machine.handover(HANDED_AT, NEW_GENERATION)
    await step.step()
    expect(stopped).toEqual([])
  })
})
