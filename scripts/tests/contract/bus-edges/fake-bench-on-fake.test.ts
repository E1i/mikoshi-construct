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
const BUS_FAKE = 'scripts/tests/bus/bus-fake.ts'
const MERGE_BENCH = 'scripts/tests/bus/merge-bench.ts'
const MERGE_DETECTION = 'scripts/tests/bus/merge-detection.ts'
const MOVED_HELPERS = [
  MERGE_BENCH,
  MERGE_DETECTION,
  'scripts/tests/bus/review-detection.ts',
  'scripts/tests/bus/update-detection.ts',
  'scripts/tests/bus/close-detection.ts',
  'scripts/tests/bus/witness-detection.ts',
  'scripts/tests/bus/launch-detection.ts',
  'scripts/tests/bus/answer-detection.ts',
]
const MERGE_AND_BENCH_TESTS = [
  'scripts/tests/bus/a-drop-is-not-a-lifted-stop.test.ts',
  'scripts/tests/bus/autonomy-stops.test.ts',
  'scripts/tests/bus/merge-live.test.ts',
  'scripts/tests/bus/merge-spares-live-answer.test.ts',
  'scripts/tests/bus/merged-card-gets-no-launch.test.ts',
  'scripts/tests/bus/no-silent-waits-requests.test.ts',
  'scripts/tests/bus/node-fill.test.ts',
  'scripts/tests/bus/node-versions.test.ts',
  'scripts/tests/bus/node.test.ts',
  'scripts/tests/bus/owner-wait-close-word.test.ts',
  'scripts/tests/bus/ratchet-merge-policy.test.ts',
  'scripts/tests/bus/release-requeues-held-answer.test.ts',
  'scripts/tests/bus/takeover-window-card.test.ts',
  'scripts/tests/bus/tasks-of-merged-cards.test.ts',
  'scripts/tests/bus/version-lock-green-only.test.ts',
  'scripts/tests/ci/card-automaton.test.ts',
  'scripts/tests/contract/events-catalogue.test.ts',
  'scripts/tests/core/layer-map-one-answer.test.ts',
  'scripts/tests/decisions/decisions-per-bus.test.ts',
  'scripts/tests/decisions/no-decisions-import.test.ts',
  'scripts/tests/nodes/law-sites.test.ts',
  'scripts/tests/owner/construct-answer.test.ts',
  'scripts/tests/owner/downgrade-answer-lifts.test.ts',
  'scripts/tests/owner/one-owner-entry.test.ts',
  'scripts/tests/owner/session-view.test.ts',
  'scripts/tests/ports/release-run.test.ts',
  'scripts/tests/supervisor/bus-tick-projections.test.ts',
  'scripts/tests/supervisor/gate-run-spool.test.ts',
  'scripts/tests/supervisor/oneword.test.ts',
  'scripts/tests/window/owner-merge-refusal.test.ts',
  'scripts/tests/window/tree-cut-session-ends.test.ts',
  'tests/board/bus.test.ts',
]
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

function busEdgesThrough(edges: readonly ImportEdge[], tests: readonly string[], helpers: readonly string[]): string[] {
  const reached = new Set(tests)
  const frontier = [...tests]
  const found: string[] = []
  for (let file = frontier.pop(); file !== undefined; file = frontier.pop()) {
    for (const { from, to } of edges.filter(edge => edge.from === file)) {
      if (ownerOf(MODULE_GRAPH, to).includes(BUS))
        found.push(`${from} -> ${to}`)
      if (helpers.includes(to) && !reached.has(to)) {
        reached.add(to)
        frontier.push(to)
      }
    }
  }
  return found.sort()
}

function sampleTree(samples: Readonly<Record<string, string>>): string {
  const root = mkdtempSync(path.join(tmpdir(), 'fake-bench-on-fake-'))
  roots.push(root)
  for (const [file, text] of Object.entries(samples)) {
    mkdirSync(path.dirname(path.join(root, file)), { recursive: true })
    writeFileSync(path.join(root, file), text)
  }
  return root
}

describe('the merge bench and the tests that need only it run on the bus fake', () => {
  it('the bench, its detection helpers and the merge-and-bench tests reach no bus-owned file', () => {
    const edges = edgesOf(ROOT, TREES_WITH_TESTS, [...MERGE_AND_BENCH_TESTS, ...MOVED_HELPERS])
    expect(new Set(MERGE_AND_BENCH_TESTS).size).toBe(32)
    expect(new Set(edges.map(edge => edge.from))).toEqual(new Set([...MERGE_AND_BENCH_TESTS, ...MOVED_HELPERS]))
    expect(edges.filter(edge => edge.to === BUS_FAKE && MOVED_HELPERS.includes(edge.from)).map(edge => edge.from).sort()).toEqual([...MOVED_HELPERS].sort())
    expect((MODULE_OWNS.bus ?? []).filter(file => !ownerOf(MODULE_GRAPH, file).includes(BUS))).toEqual([])
    expect(busEdgesThrough(edges, [...MERGE_AND_BENCH_TESTS, ...MOVED_HELPERS], MOVED_HELPERS)).toEqual([])
  }, MEASURE_TIMEOUT)

  it('the bench ticks with no file of the bus:run supervisor', () => {
    const edges = edgesOf(ROOT, TREES_WITH_TESTS, MOVED_HELPERS)
    expect(edges.filter(edge => ['scripts/supervisor/run.ts', 'scripts/supervisor/bg.ts'].includes(edge.to))).toEqual([])
  }, MEASURE_TIMEOUT)

  it('the reader names a bus import of a test and of a moved helper, and passes a chain through product code or another helper', () => {
    const samples = {
      'scripts/core/db.ts': 'export const openBus = 1\n',
      'scripts/core/lease.ts': 'export interface Lease { taskKey: string }\n',
      'scripts/supervisor/product.ts': `import { openBus } from '../core/db.js'\nexport const product = openBus\n`,
      'scripts/tests/bus/other-helper.ts': `import { openBus } from '../../core/db.js'\nexport const other = openBus\n`,
      [MERGE_DETECTION]: `import type { Lease } from '../../core/lease.js'\nexport type Detected = Lease\n`,
      [MERGE_BENCH]: `import type { Detected } from './merge-detection.js'\nexport type Bench = Detected\n`,
      'scripts/tests/bus/direct.test.ts': `import { openBus } from '../../core/db.js'\nvoid openBus\n`,
      'scripts/tests/bus/through-bench.test.ts': `import type { Bench } from './merge-bench.js'\nexport type Read = Bench\n`,
      'scripts/tests/bus/accepted.test.ts': `import { product } from '../../supervisor/product.js'\nimport { other } from './other-helper.js'\nvoid [product, other]\n`,
    }
    const edges = edgesOf(sampleTree(samples), ['scripts'], Object.keys(samples))
    const reachedBy = (test: string): string[] => busEdgesThrough(edges, [`scripts/tests/bus/${test}.test.ts`], MOVED_HELPERS)
    expect(reachedBy('direct')).toEqual(['scripts/tests/bus/direct.test.ts -> scripts/core/db.ts'])
    expect(reachedBy('through-bench')).toEqual([`${MERGE_DETECTION} -> scripts/core/lease.ts`])
    expect(reachedBy('accepted')).toEqual([])
  })
})
