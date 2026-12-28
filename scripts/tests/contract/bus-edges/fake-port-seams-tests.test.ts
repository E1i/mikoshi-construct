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
const MOVED_HELPERS = ['scripts/tests/bus/bus-fake.ts', 'scripts/tests/bus/bus-fake-dirs.ts']
const PORT_SEAM_TESTS = {
  'scripts/tests/bus': [
    'scripts/tests/bus/autonomy-rounds-queue.test.ts',
    'scripts/tests/bus/card-measure.test.ts',
    'scripts/tests/bus/card-sessions.test.ts',
    'scripts/tests/bus/divergence-alarm.test.ts',
    'scripts/tests/bus/intake.test.ts',
    'scripts/tests/bus/journal-outside.test.ts',
    'scripts/tests/bus/launch-starter.test.ts',
    'scripts/tests/bus/mutate.test.ts',
    'scripts/tests/bus/pr-status.test.ts',
    'scripts/tests/bus/round-limit-short-sha.test.ts',
    'scripts/tests/bus/shardlabel.test.ts',
    'scripts/tests/bus/trees-per-bus.test.ts',
  ],
  'scripts/tests/ci': [
    'scripts/tests/ci/card-runs-session.test.ts',
    'scripts/tests/ci/check-matrix.test.ts',
    'scripts/tests/ci/gate-runs.test.ts',
    'scripts/tests/ci/prepush-narrow.test.ts',
  ],
  'scripts/tests/client': [
    'scripts/tests/client/contract.test.ts',
    'scripts/tests/client/spawn.test.ts',
    'scripts/tests/client/startcost.test.ts',
  ],
  'scripts/tests/contract': [
    'scripts/tests/contract/bus-cut/executor-bus-reads-to-queue.test.ts',
    'scripts/tests/contract/layer-cuts/decisions-window-runner.test.ts',
  ],
  'scripts/tests/conveyor and core': [
    'scripts/tests/conveyor/measures.test.ts',
    'scripts/tests/core/journals-readers.test.ts',
  ],
  'scripts/tests/ghosts': [
    'scripts/tests/ghosts/approval.test.ts',
    'scripts/tests/ghosts/approve.test.ts',
    'scripts/tests/ghosts/entry-versions.test.ts',
    'scripts/tests/ghosts/hash.test.ts',
    'scripts/tests/ghosts/journal.test.ts',
    'scripts/tests/ghosts/ladder-run-event.test.ts',
    'scripts/tests/ghosts/morse.test.ts',
    'scripts/tests/ghosts/no-journal-writes.test.ts',
    'scripts/tests/ghosts/review-carry.test.ts',
    'scripts/tests/ghosts/task-close.test.ts',
    'scripts/tests/ghosts/task-merged.test.ts',
    'scripts/tests/ghosts/task-start-entry.test.ts',
    'scripts/tests/ghosts/task-start-printed.test.ts',
    'scripts/tests/ghosts/task-start.test.ts',
    'scripts/tests/ghosts/tasks.test.ts',
    'scripts/tests/ghosts/verdict.test.ts',
  ],
  'scripts/tests/intake': [
    'scripts/tests/intake/creates-owner.test.ts',
    'scripts/tests/intake/refusal-admits-nothing.test.ts',
  ],
  'scripts/tests/miko': [
    'scripts/tests/miko/eddies-measure.test.ts',
    'scripts/tests/miko/exit-waits-for-agents.test.ts',
    'scripts/tests/miko/miko-repo.test.ts',
    'scripts/tests/miko/sandbox-law.test.ts',
    'scripts/tests/miko/stop-hook.test.ts',
    'scripts/tests/miko/watch.test.ts',
    'scripts/tests/miko/window-is-launched.test.ts',
    'scripts/tests/miko/window-subagents.test.ts',
    'scripts/tests/miko/windowloop.test.ts',
  ],
  'scripts/tests/ports, release, shift and window': [
    'scripts/tests/ports/task-start-window.test.ts',
    'scripts/tests/release/evidence.test.ts',
    'scripts/tests/shift/setting-sources.test.ts',
    'scripts/tests/shift/tree-pr-cli.test.ts',
    'scripts/tests/shift/tree-pr-matrix-line.test.ts',
    'scripts/tests/window/turn-watch-needs-a-running-watch.test.ts',
  ],
  'scripts/tests/supervisor': [
    'scripts/tests/supervisor/expected-time.test.ts',
    'scripts/tests/supervisor/launch-round-ends-at-the-last-sign.test.ts',
    'scripts/tests/supervisor/over-time-adds-the-gate-seconds.test.ts',
    'scripts/tests/supervisor/recorded-worker.test.ts',
    'scripts/tests/supervisor/round-expected-unit.test.ts',
    'scripts/tests/supervisor/shardscope.test.ts',
    'scripts/tests/supervisor/vitals-sampled-once.test.ts',
  ],
  'tests': [
    'tests/board/gate-runs.test.ts',
    'tests/board/heal.test.ts',
    'tests/card/size-from-history.test.ts',
    'tests/card/slice-parent.test.ts',
    'tests/doctor-factory.test.ts',
    'tests/doctorstart.test.ts',
    'tests/factory-off-owner-machine.test.ts',
    'tests/factory-start.test.ts',
    'tests/intake-dry-run-bus.test.ts',
    'tests/intake-only-door.test.ts',
    'tests/intake-parking-numbers.test.ts',
    'tests/role-environment.test.ts',
    'tests/run-record.test.ts',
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
  const root = mkdtempSync(path.join(tmpdir(), 'fake-port-seams-tests-'))
  roots.push(root)
  for (const [file, text] of Object.entries(samples)) {
    mkdirSync(path.dirname(path.join(root, file)), { recursive: true })
    writeFileSync(path.join(root, file), text)
  }
  return root
}

describe('the tests whose subject takes a port pass the bus fake through it', () => {
  it('the port-seam tests reach no bus-owned file', () => {
    const tests = Object.values(PORT_SEAM_TESTS).flat()
    const importers = [...tests, ...MOVED_HELPERS]
    const edges = edgesOf(ROOT, TREES_WITH_TESTS, importers)
    expect(Object.values(PORT_SEAM_TESTS).map(group => group.length)).toEqual([12, 4, 3, 2, 2, 16, 2, 9, 6, 7, 13])
    expect(new Set(tests).size).toBe(76)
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
