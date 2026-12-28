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
  'scripts/tests/bus/answer-publish.test.ts',
  'scripts/tests/bus/answer-queue.test.ts',
  'scripts/tests/bus/archived-card-is-no-launch-candidate.test.ts',
  'scripts/tests/bus/board-default-output.test.ts',
  'scripts/tests/bus/card-bodies.test.ts',
  'scripts/tests/bus/card-sessions.test.ts',
  'scripts/tests/bus/card.test.ts',
  'scripts/tests/bus/close-live.test.ts',
  'scripts/tests/bus/close-queue.test.ts',
  'scripts/tests/bus/conveyor/o2-groups-and-order.test.ts',
  'scripts/tests/bus/inbox.test.ts',
  'scripts/tests/bus/intake.test.ts',
  'scripts/tests/bus/merge-requeue.test.ts',
  'scripts/tests/bus/merged-card-end.test.ts',
  'scripts/tests/bus/mutate.test.ts',
  'scripts/tests/bus/netwatch.test.ts',
  'scripts/tests/bus/no-parking-reads.test.ts',
  'scripts/tests/bus/review-node.test.ts',
  'scripts/tests/bus/role.test.ts',
  'scripts/tests/bus/tree-origin.test.ts',
  'scripts/tests/ci/cpubudget.test.ts',
  'scripts/tests/cli/board-ignores-service-events.test.ts',
  'scripts/tests/cli/board-projects-only-for-a-viewer.test.ts',
  'scripts/tests/client/process.test.ts',
  'scripts/tests/contract/bus-cut/lease-liveness-injected.test.ts',
  'scripts/tests/contract/layer-cuts/workers-review-launch.test.ts',
  'scripts/tests/contract/ratchet-threshold-set.test.ts',
  'scripts/tests/core/card-decisions.test.ts',
  'scripts/tests/core/journals-readers.test.ts',
  'scripts/tests/core/merged-card-end.test.ts',
  'scripts/tests/core/run-node-reads-events-stamp.test.ts',
  'scripts/tests/decisions/decisions-per-bus.test.ts',
  'scripts/tests/ghosts/ladder-run-event.test.ts',
  'scripts/tests/miko/sandbox-law.test.ts',
  'scripts/tests/nodes/empty-round-wait-reads-current-state.test.ts',
  'scripts/tests/nodes/launch-root.test.ts',
  'scripts/tests/ports/process-table.test.ts',
  'scripts/tests/ports/release-run.test.ts',
  'scripts/tests/supervisor/bus-tick-projections.test.ts',
  'scripts/tests/supervisor/dead-ends.test.ts',
  'scripts/tests/supervisor/restart-spares-untouched-nodes.test.ts',
  'scripts/tests/supervisor/retire-previous-generation-workers.test.ts',
  'scripts/tests/supervisor/review-lease-names-its-session.test.ts',
  'scripts/tests/supervisor/same-generation-holder-is-no-handover.test.ts',
  'tests/card/size-from-history.test.ts',
  'tests/contract/factory.test.ts',
  'tests/intake-bus-only.test.ts',
  'tests/package-factory.test.ts',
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
  const root = mkdtempSync(path.join(tmpdir(), 'root-names-tests-8-'))
  roots.push(root)
  for (const [file, text] of Object.entries(samples)) {
    mkdirSync(path.dirname(path.join(root, file)), { recursive: true })
    writeFileSync(path.join(root, file), text)
  }
  return root
}

describe('the tests of root names group 8 stand off the composition roots', () => {
  it('the tests of root names group 8 import no composition root and no bus-owned file', () => {
    const importers = [...ROOT_NAMES_TESTS, ...MOVED_HELPERS]
    expect(new Set(ROOT_NAMES_TESTS).size).toBe(48)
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
