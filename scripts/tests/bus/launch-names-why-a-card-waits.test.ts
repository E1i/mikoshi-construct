import type { Lease } from '../../core/lease.js'
import type { CardStart, CardStarter, QueuedCard } from '../../nodes/launch/launch-executor.js'
import type { IsolationReader } from '../../ports/isolation.js'
import type { MergeBench } from './merge-bench.js'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { FALL_LIMIT } from '../../../src/commands/board/bus.js'
import { busFacts } from '../../../src/commands/board/index.js'
import { screenLines } from '../../../src/commands/board/screens.js'
import { LORE, PLAIN_LORE } from '../../../src/ui/lore.js'
import { writeBus } from '../../../tests/board/bus-fixture.js'
import { appendEvent } from '../../core/db.js'
import { CARD_ADMITTED, CARD_FELL, CARD_STARTED, COMMAND_EXECUTED, POLICY_DENIED } from '../../core/events.js'
import { leaseNext } from '../../core/lease.js'
import { MachineSessions } from '../../core/machine-sessions.js'
import { ownerMoveCommand } from '../../core/owner-commands.js'
import { all as pullRequests } from '../../core/pr-readings.js'
import { queueTaskWithin } from '../../core/queue.js'
import { laneOverlapRecorder } from '../../nodes/launch/lane-assign.js'
import { FALLS_BEFORE_CUT, launchCandidates } from '../../nodes/launch/launch-candidates.js'
import { LaunchExecutor } from '../../nodes/launch/launch-executor.js'
import { UNREAD_THERMAL } from '../../ports/host-thermal.js'
import { cardTransitions } from '../../supervisor/composition.js'
import { SILENT_MS } from '../../supervisor/liveness-sites.js'
import { eventsOf, mergeBench } from './merge-bench.js'

const CARD = 2326
const OTHER = 2327
const LANES = 4
const MACHINE_CORES = 16
const FELL_TWICE = 'fell twice: cut the task'
const sandboxed: IsolationReader = () => ({ level: 'full', mechanism: 'claude-code-sandbox', gaps: [] })
const benches: MergeBench[] = []
const roots: string[] = []

afterEach(() => {
  vi.restoreAllMocks()
  for (const bench of benches.splice(0))
    bench.close()
  for (const root of roots.splice(0))
    rmSync(root, { recursive: true, force: true })
})

class RecordingStarter implements CardStarter {
  starts: QueuedCard[] = []
  start(card: QueuedCard): CardStart {
    this.starts.push(card)
    return { kind: 'started', card: { session: 's', worktree: `/trees/mc-${card.cardId}`, branch: `feat/card-${card.cardId}`, base: 'f'.repeat(40), pid: 4242, pgid: 4242 } }
  }

  stop(): void {}
}

function bench(): MergeBench {
  const made = mergeBench()
  benches.push(made)
  return made
}

function at(made: MergeBench): string {
  return made.clock.now().toISOString()
}

function admit(made: MergeBench, cardId: number): void {
  appendEvent(made.db, { ts: at(made), type: CARD_ADMITTED, actor: 'policy', cardId, pr: null, head: null, dedupeKey: `${CARD_ADMITTED}:${cardId}`, payload: { lane: `lane-${cardId}`, decision: 'auto', contour: 'cheap', depends: [], admission: `admission-${cardId}` }, legacy: false })
}

function fall(made: MergeBench, cardId: number, times = FALLS_BEFORE_CUT): void {
  for (let each = 1; each <= times; each += 1)
    appendEvent(made.db, { ts: at(made), type: CARD_FELL, actor: 'policy', cardId, pr: null, head: null, dedupeKey: `${CARD_FELL}:${cardId}:${each}`, payload: { kind: 'fault' }, legacy: false })
}

function ownerLaunches(made: MergeBench, cardId: number): void {
  appendEvent(made.db, { ts: at(made), type: COMMAND_EXECUTED, actor: 'owner', cardId, pr: null, head: null, dedupeKey: `${COMMAND_EXECUTED}:launch:${cardId}`, payload: { command: ownerMoveCommand('launch', cardId), event_id: 1, ok: true }, legacy: false })
  queueTaskWithin(made.db, at(made), { queue: 'launch', cardId, generation: 'owner-1' })
}

function leased(made: MergeBench): Lease {
  return leaseNext(made.db, pullRequests(made.db), at(made), 'launch', 'worker:launch:w')!
}

function launched(made: MergeBench, lease: Lease): { outcome: ReturnType<LaunchExecutor['launch']>, starter: RecordingStarter } {
  const starter = new RecordingStarter()
  const executor = new LaunchExecutor({ cards: cardTransitions(), silentMs: SILENT_MS, db: made.db, starter, clock: made.clock.now, disk: () => ({ bavail: 1e9, bsize: 4096 }), isolation: sandboxed })
  return { outcome: executor.launch(lease), starter }
}

function skipLines(made: MergeBench): string[] {
  const log = vi.spyOn(console, 'log').mockImplementation(() => {})
  const root = mkdtempSync(path.join(tmpdir(), 'launch-names-'))
  roots.push(root)
  const machine = new MachineSessions(path.join(root, 'machine'), () => false, MACHINE_CORES)
  launchCandidates(made.db, () => false, () => made.clock.now().getTime(), laneOverlapRecorder(made.db, at(made), 'worker:launch:w'), [], () => LANES, machine, UNREAD_THERMAL)
  const lines = log.mock.calls.map(call => String(call[0]))
  log.mockRestore()
  return lines
}

describe('the launch names a card at its fall limit', () => {
  it('a launch denied at the fall limit names fell twice', () => {
    const made = bench()
    admit(made, CARD)
    made.tick()
    queueTaskWithin(made.db, at(made), { queue: 'launch', cardId: CARD, generation: 'gen-1' })
    const lease = leased(made)
    fall(made, CARD)
    made.tick()
    const { outcome, starter } = launched(made, lease)

    expect(outcome).toMatchObject({ kind: 'denied', denial: { reason: 'card_not_queued', detail: expect.stringContaining(FELL_TWICE) } })
    expect(outcome.kind === 'denied' && outcome.denial.detail).not.toContain('no longer queued')
    expect(starter.starts).toEqual([])
    expect(eventsOf(made.db, POLICY_DENIED)).toMatchObject([{ command: 'launch', detail: expect.stringContaining(FELL_TWICE) }])
  })

  it('the owner\'s launch of a card at its fall limit is denied with the same reason and starts nothing', () => {
    const made = bench()
    admit(made, CARD)
    fall(made, CARD)
    made.tick()
    ownerLaunches(made, CARD)
    const { outcome, starter } = launched(made, leased(made))

    expect(outcome).toMatchObject({ kind: 'denied', denial: { detail: expect.stringContaining(FELL_TWICE) } })
    expect(starter.starts).toEqual([])
    expect(eventsOf(made.db, CARD_STARTED)).toEqual([])
  })

  it('a queued card at its fall limit gets a skip line naming fell twice, and a card that fell once does not', () => {
    const made = bench()
    admit(made, CARD)
    admit(made, OTHER)
    fall(made, CARD)
    fall(made, OTHER, FALLS_BEFORE_CUT - 1)
    made.tick()
    const skips = skipLines(made)

    expect(skips.filter(line => line.includes(`#${CARD}:`))).toEqual([expect.stringContaining(FELL_TWICE)])
    expect(skips.filter(line => line.includes(`#${OTHER}:`) && line.includes(FELL_TWICE))).toEqual([])
  })
})

const BOARD_NOW = new Date('2026-12-07T10:00:00.000Z')
const BOARD_SINCE = '2026-12-07T09:00:00.000Z'
const FALL_LIMIT_LINE = `fell ${FALLS_BEFORE_CUT} times, the fall limit: cut the task into sub-cards`

function boardText(lore: typeof PLAIN_LORE): string {
  const root = mkdtempSync(path.join(tmpdir(), 'launch-names-board-'))
  roots.push(root)
  const seedCard = (id: number): { id: number, state: string, lane: null, line: string, since: string } => ({ id, state: 'queued', lane: null, line: `#${id} card-${id} [implement/construct/S/cheap/auto] · depends — · blocks —`, since: BOARD_SINCE })
  const fell = (id: number, each: number): { ts: string, type: string, card: number, payload: string, dedupe: string } => ({ ts: BOARD_SINCE, type: CARD_FELL, card: id, payload: JSON.stringify({ kind: 'fault' }), dedupe: `${CARD_FELL}:${id}:${each}` })
  const file = writeBus(path.join(root, 'bus.db'), {
    cards: [seedCard(CARD), seedCard(OTHER)],
    events: [...Array.from({ length: FALLS_BEFORE_CUT }, (_, each) => fell(CARD, each)), ...Array.from({ length: FALLS_BEFORE_CUT - 1 }, (_, each) => fell(OTHER, each))],
  })
  const db = new DatabaseSync(file, { readOnly: true })
  try {
    return screenLines(busFacts(db, BOARD_NOW), lore).join('\n')
  }
  finally {
    db.close()
  }
}

describe('the board names a card at its fall limit', () => {
  it('the board counts to the same fall limit the launch holds a card at', () => {
    expect(FALL_LIMIT).toBe(FALLS_BEFORE_CUT)
  })

  it('a queued card at its fall limit names the limit instead of no blocker, and a card that fell once does not', () => {
    const lines = boardText(PLAIN_LORE).split('\n')

    expect(lines.filter(line => line.includes(`#${CARD} card-${CARD}`))).toEqual([expect.stringContaining(FALL_LIMIT_LINE)])
    expect(lines.filter(line => line.includes(`#${CARD} card-${CARD}`) && line.includes('no blocker recorded'))).toEqual([])
    expect(lines.filter(line => line.includes(`#${OTHER} card-${OTHER}`) && line.includes('fall limit'))).toEqual([])
  })

  it('the lore board says the same', () => {
    expect(boardText(LORE)).toBe(boardText(PLAIN_LORE))
  })
})
