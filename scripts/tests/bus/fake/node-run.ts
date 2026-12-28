import type { DatabaseSync } from 'node:sqlite'
import type { EventType } from '../../../core/events/events.js'
import type { EventsWakerPort } from '../../../core/repositories/bus-run-repository.js'
import type { Lease, QueuedTask } from './names.js'
import type { FakeNodeKind, FakeNodeTurns, NodeOnFakeStore } from './node-base.js'
import type { BusEvent, DetectionMode, RejectionClass } from './store.js'
import { keyOf } from './keys.js'
import { nodeProcess } from './lease.js'
import { NODE_DETECTED, PROCESS_HEARTBEAT, SESSION_HEARTBEAT, TASK_RENEWED } from './names.js'
import { FakeForeignVersion, FakeNodeRefused } from './node-base.js'
import { FAKE_SWITCH_FLAG, NODE_EQUIVALENCE } from './readings.js'
import { BusFakeStore, EITHER_JOURNAL } from './store.js'

const FAKE_STAMP_FILE = 'bus-events.stamp'
const UNWAKING_EVENTS: readonly string[] = [SESSION_HEARTBEAT, 'card.pulse', 'window.heartbeat', PROCESS_HEARTBEAT, 'netwatch.tick', 'netwatch.skipped', 'reducer.reduced', NODE_DETECTED, NODE_EQUIVALENCE, TASK_RENEWED] satisfies readonly EventType[]

export interface StampFiles {
  read: (file: string) => string | null
  write: (file: string, text: string) => void
}

export interface EventsStampOnFakeStore extends EventsWakerPort {
  readEventsStamp: (busPath: string) => () => string | null
}

export function eventsStampOnFakeStore(rejection: RejectionClass, { read, write }: StampFiles): EventsStampOnFakeStore {
  const stampOf = (busPath: string): string => `${busPath.slice(0, busPath.lastIndexOf('/') + 1)}${FAKE_STAMP_FILE}`
  return {
    readEventsStamp: busPath => () => read(stampOf(busPath))?.trim() || null,
    writeEventsStamp: (busPath, through) => write(stampOf(busPath), `${through}\n`),
    wakingEventsNotifier: (db, notify) => {
      let scanned: number | null = null
      return (through) => {
        const since = scanned
        scanned = through
        const woken = since === null || new BusFakeStore(db, rejection).events({ since, before: through + 1, legacy: EITHER_JOURNAL }).some(event => !UNWAKING_EVENTS.includes(event.type))
        if (woken)
          notify(through)
      }
    },
  }
}

export function nodeRepositoryInMemory(busVersion: number) {
  const appended: BusEvent[] = []
  const beats: string[] = []
  const started: string[] = []
  const queued: QueuedTask[] = []
  const leased = new Map<string, string>()
  const cursors = new Map<string, number>()
  const cursorAt = (kind: string): number | null => cursors.get(kind) ?? null
  const repository = {
    busVersion: () => busVersion,
    append: (event: BusEvent) => appended.push(event) > 0,
    inTransaction: <T>(work: () => T): T => work(),
    lastEventId: () => appended.length,
    matchingEvents: () => [],
    openCursor: (kind: string) => {
      cursors.set(kind, cursorAt(kind) ?? appended.length)
      return cursors.get(kind)!
    },
    cursorAt,
    moveCursor: (kind: string, eventId: number) => void cursors.set(kind, eventId),
    stillStands: () => true,
    queueTask: (_ts: string, task: QueuedTask) => {
      const known = leased.has(keyOf(task)) || queued.some(each => keyOf(each) === keyOf(task))
      if (!known)
        queued.push(task)
      return !known
    },
    recordStart: (_ts: string, { worker }: { worker: string }) => started.push(worker) > 0,
    beat: () => void beats.push('beat'),
    refusedForAHeldQueue: () => null,
    refusedCard: () => null,
    isRetiring: () => false,
    releaseUnstarted: () => {},
    leasedBy: (actor: string) => [...leased].filter(([, holder]) => holder === actor).map(([key]) => key),
    slotsHeldInHandover: () => 0,
    expireLeases: () => {},
    drainOpen: () => false,
    leaseNext: (_supply: unknown, _ts: string, _kind: string, actor: string): Lease | null => {
      const task = queued.shift()
      if (task === undefined)
        return null
      leased.set(keyOf(task), actor)
      return { taskKey: keyOf(task), queue: task.queue, cardId: task.cardId, pr: task.pr ?? null, head: task.head ?? null, leaseGen: 1, actor }
    },
    renew: () => {},
    wait: () => {},
    withdraw: () => {},
    recordChildStarted: () => true,
    recordChildEnded: () => true,
  }
  return { repository, appended, beats, started }
}

export async function runNodeOnFakeStore(open: (file: string) => DatabaseSync, stamp: EventsStampOnFakeStore, busPath: string, build: (db: DatabaseSync) => Pick<NodeOnFakeStore, 'run'>, turns: FakeNodeTurns): Promise<number> {
  const db = open(busPath)
  try {
    await build(db).run({ eventsMark: stamp.readEventsStamp(busPath), ...turns })
    return 0
  }
  finally {
    db.close()
  }
}
const FAKE_LIVE_FLAG = '--live'

export interface FakeNodeEntry {
  argv: readonly string[]
  kind: FakeNodeKind
  busPath: string
  build: (db: DatabaseSync, mode: DetectionMode) => Pick<NodeOnFakeStore, 'run'>
}

export async function runSwitchedNodeOnFakeStore(open: (file: string) => DatabaseSync, stamp: EventsStampOnFakeStore, { argv, kind, busPath, build }: FakeNodeEntry, turns: FakeNodeTurns): Promise<number> {
  const prefix = `[${nodeProcess(kind)}] `
  if (!argv.includes(FAKE_SWITCH_FLAG)) {
    console.log(`${prefix}switched off; start it with ${FAKE_SWITCH_FLAG}`)
    return 0
  }
  const mode = argv.includes(FAKE_LIVE_FLAG) ? 'live' : 'shadow'
  try {
    return await runNodeOnFakeStore(open, stamp, busPath, db => build(db, mode), turns)
  }
  catch (error) {
    if (!(error instanceof FakeNodeRefused))
      throw error
    console.error(`${prefix}${error instanceof FakeForeignVersion ? 'stopped on a foreign version' : 'refused to switch on'}: ${error.message}`)
    return 1
  }
}
