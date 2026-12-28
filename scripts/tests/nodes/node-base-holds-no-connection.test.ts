import type { Lease, NodeStep, QueuedTask } from '../bus/bus-fake.js'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { NODE_DETECTED, NODE_EQUIVALENCE } from '../../core/events/events.js'
import { TICK_MS } from '../../core/session/cadence.js'
import { SILENT_MS } from '../../supervisor/liveness-sites.js'
import { keyOf, NodeOnFakeRepository, nodeRepositoryInMemory, nodeSupplyOnFakeStore } from '../bus/bus-fake.js'

const BASE = readFileSync(path.join(import.meta.dirname, '../../core/node.ts'), 'utf8')
const BUS_VERSION = 1
const NOW = new Date('2026-12-25T10:00:00.000Z')
const TASK: QueuedTask = { queue: 'merge', cardId: 7, pr: 40, head: 'a'.repeat(40) }
const CONNECTION = /DatabaseSync|\bopenBus\b|\bthis\.db\b|^\s*(?:private |protected |readonly )*db\??:/m

function declaration(opening: string): string {
  const from = BASE.indexOf(opening)
  expect(from, opening).toBeGreaterThanOrEqual(0)
  return BASE.slice(from, BASE.indexOf('\n}\n', from))
}

class TurningNode extends NodeOnFakeRepository {
  readonly handled: string[] = []

  constructor(repository: ConstructorParameters<typeof NodeOnFakeRepository>[1]['repository']) {
    super('merge', { repository, clock: () => NOW, session: 'memory', mode: 'live', env: {}, silentMs: SILENT_MS, supply: nodeSupplyOnFakeStore({ appendedOnCard: () => true }) })
  }

  protected candidates(): QueuedTask[] {
    return [TASK]
  }

  protected handle(lease: Lease): NodeStep {
    this.handled.push(lease.taskKey)
    return { kind: 'completed', taskKey: lease.taskKey }
  }
}

beforeEach(() => {
  vi.spyOn(console, 'log').mockImplementation(() => {})
})

afterEach(() => {
  vi.restoreAllMocks()
})

describe('the base class of a node is given a repository instead of a database connection', () => {
  it('the parts of the base class of a node name no database connection', () => {
    expect(declaration('export interface NodeParts {')).toMatch(/^ {2}repository: NodeRepository$/m)
    expect(declaration('export interface NodeParts {')).not.toMatch(CONNECTION)
    expect(declaration('export abstract class Node<')).not.toMatch(CONNECTION)
  })

  it('a node takes a turn over a repository that has no database behind it', async () => {
    const { repository, appended, beats, started } = nodeRepositoryInMemory(BUS_VERSION)
    const node = new TurningNode(repository)
    const controller = new AbortController()
    const pauses: number[] = []
    await node.run({ signal: controller.signal, pause: async (ms) => {
      pauses.push(ms)
      controller.abort()
    } })
    expect(node.handled).toEqual([keyOf(TASK)])
    expect(started).toEqual([node.actor])
    expect(beats).toHaveLength(1)
    expect(appended).toEqual([expect.objectContaining({ type: NODE_DETECTED, cardId: 7, pr: 40, payload: { key: keyOf(TASK), via: 'tick', event_id: 0, outcome: 'queued' } })])
    expect(appended.some(event => event.type === NODE_EQUIVALENCE)).toBe(false)
    expect(pauses).toContain(TICK_MS)
    expect(node.getState()).toMatchObject({ cursor: 0, leased: [keyOf(TASK)], lastStep: { kind: 'completed' } })
  })
})
