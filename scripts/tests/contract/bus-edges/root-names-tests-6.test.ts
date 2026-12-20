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
  'scripts/tests/bus/answer-standing-decision.test.ts',
  'scripts/tests/bus/checkcatalogauto.test.ts',
  'scripts/tests/bus/ci-cancelled-rerun.test.ts',
  'scripts/tests/bus/close-node.test.ts',
  'scripts/tests/bus/close-removes-tree.test.ts',
  'scripts/tests/bus/conveyor/k3-handover-predicate.test.ts',
  'scripts/tests/bus/conveyor/o1-record-paths.test.ts',
  'scripts/tests/bus/conveyor/o3-turn-drives-update-merge.test.ts',
  'scripts/tests/bus/conveyor/o4-decision-supersedes-tasks.test.ts',
  'scripts/tests/bus/dependency-merge-returns-the-card.test.ts',
  'scripts/tests/bus/dependency-merge-states.test.ts',
  'scripts/tests/bus/layersinfra.test.ts',
  'scripts/tests/bus/merge-after-update.test.ts',
  'scripts/tests/bus/meter.test.ts',
  'scripts/tests/bus/pr-branch-link.test.ts',
  'scripts/tests/bus/probedone.test.ts',
  'scripts/tests/bus/readmitted-card-closes.test.ts',
  'scripts/tests/bus/red-ci-pr-waits-for-nobody.test.ts',
  'scripts/tests/bus/released-takeover-card-answers.test.ts',
  'scripts/tests/bus/review-queue.test.ts',
  'scripts/tests/bus/stamp.test.ts',
  'scripts/tests/bus/stopped-card-not-closed-on-main.test.ts',
  'scripts/tests/bus/update-node.test.ts',
  'scripts/tests/bus/verdict-rules-version.test.ts',
  'scripts/tests/bus/witness-node.test.ts',
  'scripts/tests/bus/witness-serve.test.ts',
  'scripts/tests/core/factory-paths.test.ts',
  'scripts/tests/core/layer-map-one-answer.test.ts',
  'scripts/tests/ghosts/task-merged.test.ts',
  'scripts/tests/nodes/law-sites.test.ts',
  'scripts/tests/nodes/review-owner-decisions.test.ts',
  'scripts/tests/nodes/review-reads-decisions-in-force.test.ts',
  'scripts/tests/release/evidence.test.ts',
  'scripts/tests/shift/push-none.test.ts',
  'scripts/tests/supervisor/oneword.test.ts',
  'scripts/tests/supervisor/outside-touches-stop-lifts-on-amend.test.ts',
  'scripts/tests/supervisor/queue-held-alarm-waits-for-the-handover.test.ts',
  'scripts/tests/supervisor/restart-leaves-one-worker-per-node.test.ts',
  'scripts/tests/supervisor/retire-generation-bound.test.ts',
  'scripts/tests/supervisor/vitals-sampled-once.test.ts',
  'scripts/tests/witness/unfit-witness.test.ts',
  'tests/agents-md-names-the-code.test.ts',
  'tests/board/boardtruth.test.ts',
  'tests/doctor-factory.test.ts',
  'tests/doctorstart.test.ts',
  'tests/intake-admit.test.ts',
  'tests/intake-dry-run-bus.test.ts',
  'tests/role-environment.test.ts',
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
  const root = mkdtempSync(path.join(tmpdir(), 'root-names-tests-6-'))
  roots.push(root)
  for (const [file, text] of Object.entries(samples)) {
    mkdirSync(path.dirname(path.join(root, file)), { recursive: true })
    writeFileSync(path.join(root, file), text)
  }
  return root
}

describe('the tests of root names group 6 stand off the composition roots', () => {
  it('the tests of root names group 6 import no composition root and no bus-owned file', () => {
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
