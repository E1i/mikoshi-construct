import type { QueuedCard, StartedCard } from '../../../nodes/launch/launch-executor.js'
import type { SessionContinuer } from '../../../nodes/launch/launch-starter.js'
import type { ProcessTable } from '../../../nodes/restart/chain-process.js'
import type { MergeBench } from '../../bus/merge-bench.js'
import { performance } from 'node:perf_hooks'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { textSha } from '../../../../src/card/text-sha.js'
import { appendEvent } from '../../../core/db.js'
import { CARD_ADMITTED, CARD_PLANNED, PLAN_OPENED } from '../../../core/events.js'
import { readEventsStamp, writeEventsStamp } from '../../../core/every.js'
import { OWNER } from '../../../core/inbox.js'
import { reduce } from '../../../core/reducer.js'
import { busCardEvents } from '../../../intake/bus-intake.js'
import { LaunchNode } from '../../../nodes/launch/launch-worker.js'
import { DISK_FLOOR_BYTES } from '../../../ports/disk.js'
import { busProjections, nodeSupply } from '../../../supervisor/composition.js'
import { SILENT_MS } from '../../../supervisor/liveness-sites.js'
import { mergeBench } from '../../bus/merge-bench.js'

const RELEASE = 'factory-idle'
const RELEASE_CARDS = [4001, 4002, 4003, 4004, 4005]
const BACKLOG_SIZE = 400
const FIRST_BACKLOG = 5001
const AREAS = 20
const MAX_TOUCHES = 100
const SIMULATED_MS = 5 * 60_000
const BUDGET_MS = SIMULATED_MS / 10

const benches: MergeBench[] = []

afterEach(() => {
  for (const made of benches.splice(0))
    made.close()
  vi.restoreAllMocks()
})

function now(made: MergeBench): string {
  return made.clock.now().toISOString()
}

function owner(made: MergeBench, type: string, cardId: number | null, payload: Record<string, unknown>): void {
  appendEvent(made.db, { ts: now(made), type, actor: OWNER, cardId, pr: null, head: null, dedupeKey: `${type}:${JSON.stringify(payload)}`, payload, legacy: false })
}

function touchesOf(index: number): string {
  const count = 1 + index % MAX_TOUCHES
  return Array.from({ length: count }, (_, file) => `src/area-${index % AREAS}/file-${file}.ts`).join(', ')
}

function admitted(made: MergeBench, id: number, touches: string): void {
  const text = `card: #${id} card-${id} [implement/netwatch/S/cheap/auto] · depends — · blocks —\nbranch: feat/card-${id}\ntouches: ${touches}\ncontinue: stop\nwho: shift\n\nDo the thing.\n`
  busCardEvents(made.db, 's1')({ type: CARD_ADMITTED, cardId: id, ts: now(made), dedupeKey: `admit-${id}`, payload: { card: text.split('\n')[0]!.slice('card: '.length), depends: [], decision: 'auto', contour: 'cheap', text, textSha: textSha(text) } })
}

function crowdedBus(made: MergeBench): void {
  owner(made, PLAN_OPENED, null, { id: RELEASE, title: RELEASE, goal: 'ship the release', plan_file: '/plans/idle.md' })
  RELEASE_CARDS.forEach((cardId, request) => owner(made, CARD_PLANNED, cardId, { card: `#${cardId}`, release: RELEASE, request: request + 1 }))
  RELEASE_CARDS.forEach(cardId => admitted(made, cardId, `src/release-${cardId}.ts`))
  for (let index = 0; index < BACKLOG_SIZE; index += 1)
    admitted(made, FIRST_BACKLOG + index, touchesOf(index))
  reduce(made.db, 'pending', busProjections())
}

function lastEventId(made: MergeBench): number {
  return Number((made.db.prepare('SELECT max(id) AS id FROM events').get() as { id: number }).id)
}

function launchNode(made: MergeBench): LaunchNode {
  const starter: SessionContinuer & { start: (card: QueuedCard) => { kind: 'started', card: StartedCard }, stop: () => void } = {
    start: card => ({ kind: 'started', card: { session: `s-${card.cardId}`, worktree: `/trees/mc-${card.cardId}`, branch: `feat/card-${card.cardId}`, base: 'f'.repeat(40), pid: 4242, pgid: 4242, contour: 'cheap' } }),
    stop: () => {},
    continueFrom: (_card, from) => ({ kind: 'started', card: from }),
  }
  const exited: ProcessTable = { commandLine: () => null, signalGroup: () => {} }
  return new LaunchNode({ silentMs: SILENT_MS, db: made.db, starter, continuer: starter, clock: made.clock.now, session: 'node-1', mode: 'live', env: {}, processes: exited, resulted: () => true, handedOff: () => true, atContextLine: () => false, collected: () => null, reportOf: () => null, buildHandoff: () => {}, disk: () => ({ bavail: 1, bsize: DISK_FLOOR_BYTES }), isolation: () => ({ level: 'full', mechanism: 'claude-code-sandbox', gaps: [] }) })
}

describe('an idle launch node over a crowded backlog stays cheap', () => {
  it('the live launch node idles under 10% CPU over 5 minutes on a bus copy with the queue of the day', async () => {
    const made = mergeBench()
    benches.push(made)
    vi.spyOn(console, 'log').mockImplementation(() => {})
    crowdedBus(made)
    writeEventsStamp(made.busPath, lastEventId(made))
    const node = launchNode(made)
    const controller = new AbortController()
    const until = made.clock.now().getTime() + SIMULATED_MS
    const pause = async (ms: number): Promise<void> => {
      made.clock.advance(ms)
      if (made.clock.now().getTime() >= until)
        controller.abort()
    }

    const started = performance.now()
    await node.run({ pause, signal: controller.signal, supply: nodeSupply(), eventsMark: readEventsStamp(made.busPath) })
    const spent = performance.now() - started

    expect(spent).toBeLessThan(BUDGET_MS)
  }, 120_000)
})
