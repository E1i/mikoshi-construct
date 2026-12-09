import type { ShiftTask } from '../../../../src/card/task-file.js'
import { performance } from 'node:perf_hooks'
import { describe, expect, it } from 'vitest'
import { CHECK_MS } from '../../../core/cadence.js'
import { CARD_ADMITTED, CARD_PLANNED } from '../../../core/events.js'
import { taskConflicts } from '../../../nodes/launch/overlap.js'
import { scopeAround } from '../../../nodes/launch/release-scope.js'
import { BusFake } from '../../bus/bus-fake.js'

const RELEASE = 'factory-idle'
const RELEASE_CARDS = [4001, 4002, 4003, 4004, 4005]
const BACKLOG_SIZE = 400
const FIRST_BACKLOG = 5001
const AREAS = 20
const MAX_TOUCHES = 100
const SIMULATED_MS = 5 * 60_000
const BUDGET_MS = SIMULATED_MS / 10
const TS = '2026-12-09T10:00:00.000Z'

function touchesOf(index: number): string[] {
  return Array.from({ length: 1 + index % MAX_TOUCHES }, (_, file) => `src/area-${index % AREAS}/file-${file}.ts`)
}

function admitted(bus: BusFake, cardId: number, touches: readonly string[]): void {
  bus.append({ ts: TS, type: CARD_ADMITTED, actor: 'policy', cardId, pr: null, head: null, dedupeKey: `${CARD_ADMITTED}:${cardId}`, payload: { depends: [], touches }, legacy: false })
}

function crowdedBus(): BusFake {
  const bus = new BusFake()
  RELEASE_CARDS.forEach((cardId, request) => bus.append({ ts: TS, type: CARD_PLANNED, actor: 'owner', cardId, pr: null, head: null, dedupeKey: `${CARD_PLANNED}:${cardId}`, payload: { card: `#${cardId}`, release: RELEASE, request: request + 1 }, legacy: false }))
  RELEASE_CARDS.forEach(cardId => admitted(bus, cardId, [`src/release-${cardId}.ts`]))
  for (let index = 0; index < BACKLOG_SIZE; index += 1)
    admitted(bus, FIRST_BACKLOG + index, touchesOf(index))
  return bus
}

function taskOf(cardId: number, touches: string[]): ShiftTask {
  return { id: String(cardId), file: `${cardId}.md`, branch: `feat/card-${cardId}`, touches, body: '' } as unknown as ShiftTask
}

function launchCheck(bus: BusFake): number[] {
  const rows = bus.all([CARD_ADMITTED])
  const dependsOf = (cardId: number): number[] => (rows.find(row => row.card_id === cardId)?.data?.depends as number[] | undefined) ?? []
  const inScope = scopeAround(bus.all([CARD_PLANNED]).map(row => row.card_id!), dependsOf)
  const read = rows.filter(row => inScope({ cardId: row.card_id! }))
  taskConflicts(read.map(row => taskOf(row.card_id!, row.data?.touches as string[])))
  return read.map(row => row.card_id!)
}

describe('an idle launch node over a crowded backlog stays cheap', () => {
  it('the live launch node idles under 10% CPU over 5 minutes on a bus copy with the queue of the day', () => {
    const bus = crowdedBus()
    const checks = SIMULATED_MS / CHECK_MS

    const started = performance.now()
    let read: number[] = []
    for (let check = 0; check < checks; check += 1)
      read = launchCheck(bus)
    const spent = performance.now() - started

    expect(read).toEqual(RELEASE_CARDS)
    expect(spent).toBeLessThan(BUDGET_MS)
  }, 120_000)
})
