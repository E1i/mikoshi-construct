import type { ImportEdge } from '../../../contract/module-graph/imports.js'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { COMPOSITION_MODULE, MODULE_GRAPH, SOURCE_TREES } from '../../../contract/factory/modules.js'
import { buildImportGraph } from '../../../contract/module-graph/imports.js'
import { ownerOf, sourceFiles } from '../../../contract/module-graph/ownership.js'

const ROOT = path.resolve(import.meta.dirname, '../../../..')
const BUS = 'bus'
const ROOT_FILE = /-root\.ts$/
const MOVED_HELPERS = ['scripts/tests/bus/bus-fake.ts']
const ROOT_NAMES_TESTS = [
  'scripts/tests/bus/continuationhandoff.test.ts',
  'scripts/tests/bus/conveyor/k1-process-identity.test.ts',
  'scripts/tests/bus/conveyor/r-paths.test.ts',
  'scripts/tests/bus/derived-files-follow.test.ts',
  'scripts/tests/bus/drain-keeps-round.test.ts',
  'scripts/tests/bus/drain-old-sha.test.ts',
  'scripts/tests/bus/growth-asked-once-across-nodes.test.ts',
  'scripts/tests/bus/kill-on-silence.test.ts',
  'scripts/tests/bus/launch-queue.test.ts',
  'scripts/tests/bus/launch-starter.test.ts',
  'scripts/tests/bus/launch-withdraw.test.ts',
  'scripts/tests/bus/merge-queue.test.ts',
  'scripts/tests/bus/pr-status.test.ts',
  'scripts/tests/bus/queue.test.ts',
  'scripts/tests/bus/scheduler.test.ts',
  'scripts/tests/bus/shardlabel.test.ts',
  'scripts/tests/bus/trees-per-bus.test.ts',
  'scripts/tests/bus/weights-drift-admits.test.ts',
  'scripts/tests/ci/attach-required.test.ts',
  'scripts/tests/client/startcost.test.ts',
  'scripts/tests/contract/cards-fold-in-composition.test.ts',
  'scripts/tests/contract/owner-reads/node-close-review-restart.test.ts',
  'scripts/tests/core/node-refuses-a-held-queue.test.ts',
  'scripts/tests/nodes/close/artifact-lifetimes.test.ts',
  'scripts/tests/shift/report-tree.test.ts',
  'scripts/tests/supervisor/generation-handover.test.ts',
  'scripts/tests/supervisor/host-vitals.test.ts',
  'scripts/tests/supervisor/restart-keeps-answer-session.test.ts',
  'scripts/tests/supervisor/restart-signal-spares-answer-session.test.ts',
  'scripts/tests/supervisor/review-drain-slots.test.ts',
  'scripts/tests/supervisor/slice-parent-backfill-step.test.ts',
  'scripts/tests/supervisor/superseded-shard-expiry.test.ts',
  'tests/factory-off-owner-machine.test.ts',
  'tests/factory-start.test.ts',
]
const TREES_WITH_TESTS = [...SOURCE_TREES, 'tests']
const MEASURE_TIMEOUT = 180_000
const roots: string[] = []

afterEach(() => {
  for (const root of roots.splice(0))
    rmSync(root, { recursive: true, force: true })
})

function isForbidden(file: string): boolean {
  return ownerOf(MODULE_GRAPH, file).includes(BUS) || file === COMPOSITION_MODULE || ROOT_FILE.test(file)
}

function edgesOf(root: string, trees: readonly string[], importers: readonly string[]): ImportEdge[] {
  return buildImportGraph(root, sourceFiles(root, trees), importers)
}

function forbiddenEdges(edges: readonly ImportEdge[]): string[] {
  return [...new Set(edges.filter(edge => isForbidden(edge.to)).map(({ from, to }) => `${from} -> ${to}`))].sort()
}

function sampleTree(samples: Readonly<Record<string, string>>): string {
  const root = mkdtempSync(path.join(tmpdir(), 'root-names-tests-9-'))
  roots.push(root)
  for (const [file, text] of Object.entries(samples)) {
    mkdirSync(path.dirname(path.join(root, file)), { recursive: true })
    writeFileSync(path.join(root, file), text)
  }
  return root
}

describe('the tests of root names group 9 stand off the composition roots', () => {
  it('the tests of root names group 9 import no composition root and no bus-owned file', () => {
    const importers = [...ROOT_NAMES_TESTS, ...MOVED_HELPERS]
    expect(new Set(ROOT_NAMES_TESTS).size).toBe(34)
    expect(sourceFiles(ROOT, TREES_WITH_TESTS)).toEqual(expect.arrayContaining(importers))
    expect(forbiddenEdges(edgesOf(ROOT, TREES_WITH_TESTS, importers))).toEqual([])
  }, MEASURE_TIMEOUT)

  it('the reader names a bus-owned file, a root and the composition module, and passes a chain through product code', () => {
    const samples = {
      'scripts/core/lease.ts': 'export const leaseNext = 1\n',
      'scripts/nodes/x/x-root.ts': 'export const rooted = 1\n',
      [COMPOSITION_MODULE]: 'export const composed = 1\n',
      'scripts/nodes/x/through.ts': `import { leaseNext } from '../../core/lease.js'\nexport const through = leaseNext\n`,
      'scripts/tests/bus/chained.test.ts': `import { through } from '../../nodes/x/through.js'\nvoid through\n`,
      'scripts/tests/bus/composed.test.ts': `import { composed } from '../../supervisor/composition.js'\nvoid composed\n`,
      'scripts/tests/bus/leased.test.ts': `import { leaseNext } from '../../core/lease.js'\nvoid leaseNext\n`,
      'scripts/tests/bus/rooted.test.ts': `import { rooted } from '../../nodes/x/x-root.js'\nvoid rooted\n`,
    }
    expect(forbiddenEdges(edgesOf(sampleTree(samples), ['scripts'], Object.keys(samples).filter(file => file.endsWith('.test.ts'))))).toEqual([
      `scripts/tests/bus/composed.test.ts -> ${COMPOSITION_MODULE}`,
      'scripts/tests/bus/leased.test.ts -> scripts/core/lease.ts',
      'scripts/tests/bus/rooted.test.ts -> scripts/nodes/x/x-root.ts',
    ])
  })
})
