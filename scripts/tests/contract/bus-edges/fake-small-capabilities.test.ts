import type { ImportEdge } from '../../../contract/module-graph/imports.js'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { MODULE_OWNS } from '../../../contract/factory/module-owns.js'
import { MODULE_GRAPH, SOURCE_TREES } from '../../../contract/factory/modules.js'
import { buildImportGraph } from '../../../contract/module-graph/imports.js'
import { ownerOf, sourceFiles } from '../../../contract/module-graph/ownership.js'

const ROOT = path.resolve(import.meta.dirname, '../../../..')
const BUS = 'bus'
const MOVED_HELPERS = ['scripts/tests/bus/bus-fake.ts']
const SMALL_CAPABILITY_TESTS = {
  'worker identity and handover': [
    'scripts/tests/bus/conveyor/k3-handover-predicate.test.ts',
    'scripts/tests/bus/conveyor/k7-lease-follows-executor.test.ts',
    'scripts/tests/supervisor/generation-handover.test.ts',
    'scripts/tests/supervisor/no-code-change-is-no-handover.test.ts',
    'scripts/tests/supervisor/queue-held-alarm-waits-for-the-handover.test.ts',
    'scripts/tests/supervisor/restart-leaves-one-worker-per-node.test.ts',
    'scripts/tests/supervisor/same-generation-holder-is-no-handover.test.ts',
  ],
  'heartbeats': [
    'scripts/tests/bus/board-page.test.ts',
    'scripts/tests/miko/watch-wakes-on-stalls.test.ts',
    'scripts/tests/supervisor/host-vitals.test.ts',
    'scripts/tests/supervisor/retire-generation-bound.test.ts',
    'scripts/tests/supervisor/retire-previous-generation-workers.test.ts',
  ],
  'NetWatch poll': [
    'scripts/tests/bus/conveyor/o1-record-paths.test.ts',
    'scripts/tests/bus/meter.test.ts',
    'scripts/tests/bus/netwatch.test.ts',
    'scripts/tests/bus/pr-branch-link.test.ts',
    'scripts/tests/bus/review-bg.test.ts',
  ],
  'supervisor over the fake': [
    'scripts/tests/bus/conveyor/k1a-generation-handed.test.ts',
    'scripts/tests/bus/supervisor-liveness.test.ts',
    'scripts/tests/bus/supervisor.test.ts',
    'scripts/tests/bus/window-subagent-tick.test.ts',
  ],
  'BusRead and PrOrderTick': [
    'scripts/tests/bus/conveyor/o2-groups-and-order.test.ts',
    'scripts/tests/bus/conveyor/o3-turn-drives-update-merge.test.ts',
    'scripts/tests/bus/conveyor/r-events.test.ts',
    'scripts/tests/bus/conveyor/r-paths.test.ts',
  ],
  'process and child records': [
    'scripts/tests/bus/conveyor/k1-process-identity.test.ts',
    'scripts/tests/bus/conveyor/k1a-process-records.test.ts',
    'scripts/tests/bus/conveyor/k2-signal-sent.test.ts',
  ],
  'owner waits': [
    'scripts/tests/miko/watch-owner-answer.test.ts',
    'scripts/tests/supervisor/dead-ends.test.ts',
    'scripts/tests/supervisor/wait-lifts.test.ts',
  ],
  'node step over the events stamp': [
    'scripts/tests/core/idle-node-reads-nothing.test.ts',
    'scripts/tests/core/run-node-reads-events-stamp.test.ts',
  ],
  'misc': [
    'scripts/tests/bus/window-heartbeat.test.ts',
    'tests/board/drain.test.ts',
  ],
}
const TREES_WITH_TESTS = [...SOURCE_TREES, 'tests']
const MEASURE_TIMEOUT = 180_000
const roots: string[] = []

afterEach(() => {
  for (const root of roots.splice(0))
    rmSync(root, { recursive: true, force: true })
})

function edgesOf(root: string, trees: readonly string[], importers: readonly string[]): ImportEdge[] {
  return buildImportGraph(root, sourceFiles(root, trees), importers)
}

function busEdges(edges: readonly ImportEdge[]): string[] {
  return edges.filter(({ to }) => ownerOf(MODULE_GRAPH, to).includes(BUS)).map(({ from, to }) => `${from} -> ${to}`).sort()
}

function sampleTree(samples: Readonly<Record<string, string>>): string {
  const root = mkdtempSync(path.join(tmpdir(), 'fake-small-capabilities-'))
  roots.push(root)
  for (const [file, text] of Object.entries(samples)) {
    mkdirSync(path.dirname(path.join(root, file)), { recursive: true })
    writeFileSync(path.join(root, file), text)
  }
  return root
}

describe('the tests that need a small capability run on the bus fake', () => {
  it('the small-capability tests reach no bus-owned file', () => {
    const tests = Object.values(SMALL_CAPABILITY_TESTS).flat()
    const importers = [...tests, ...MOVED_HELPERS]
    const edges = edgesOf(ROOT, TREES_WITH_TESTS, importers)
    expect(Object.values(SMALL_CAPABILITY_TESTS).map(group => group.length)).toEqual([7, 5, 5, 4, 4, 3, 3, 2, 2])
    expect(new Set(tests).size).toBe(35)
    expect(new Set(edges.map(edge => edge.from))).toEqual(new Set(importers))
    expect((MODULE_OWNS.bus ?? []).filter(file => !ownerOf(MODULE_GRAPH, file).includes(BUS))).toEqual([])
    expect(busEdges(edges)).toEqual([])
  }, MEASURE_TIMEOUT)

  it('the reader names a value and a type import of a bus-owned file, and passes a chain through product code', () => {
    const samples = {
      'scripts/core/lease.ts': 'export const leaseNext = 1\n',
      'scripts/core/node.ts': `export type DetectionMode = 'shadow' | 'live'\n`,
      'scripts/supervisor/product.ts': `import { leaseNext } from '../core/lease.js'\nexport const product = leaseNext\n`,
      'scripts/tests/bus/value.test.ts': `import { leaseNext } from '../../core/lease.js'\nvoid leaseNext\n`,
      'scripts/tests/bus/type.test.ts': `import type { DetectionMode } from '../../core/node.js'\nexport type Read = DetectionMode\n`,
      'scripts/tests/bus/accepted.test.ts': `import { product } from '../../supervisor/product.js'\nvoid product\n`,
    }
    const tests = ['accepted', 'type', 'value'].map(name => `scripts/tests/bus/${name}.test.ts`)
    expect(busEdges(edgesOf(sampleTree(samples), ['scripts'], tests))).toEqual([
      'scripts/tests/bus/type.test.ts -> scripts/core/node.ts',
      'scripts/tests/bus/value.test.ts -> scripts/core/lease.ts',
    ])
  })
})
