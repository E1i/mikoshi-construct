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
  'scripts/tests/bus/a-drop-is-not-a-lifted-stop.test.ts',
  'scripts/tests/bus/amend-of-an-ended-card-never-launches.test.ts',
  'scripts/tests/bus/answer-after-amend-moves-the-card.test.ts',
  'scripts/tests/bus/answer-waits-for-a-decision.test.ts',
  'scripts/tests/bus/autonomy-stops.test.ts',
  'scripts/tests/bus/conveyor/r-events.test.ts',
  'scripts/tests/bus/fault-stop-dirty-tree-every-node.test.ts',
  'scripts/tests/bus/fault-stop-dirty-tree.test.ts',
  'scripts/tests/bus/lane-assign-release.test.ts',
  'scripts/tests/bus/lane-chain-dead-cards.test.ts',
  'scripts/tests/bus/lane-chain-only-real-overlap.test.ts',
  'scripts/tests/bus/lane-head-earlier-release.test.ts',
  'scripts/tests/bus/lane-order-follows-priority.test.ts',
  'scripts/tests/bus/lane-order-mutual-precedence.test.ts',
  'scripts/tests/bus/lanereflow.test.ts',
  'scripts/tests/bus/moved-card-launches-from-its-new-lane.test.ts',
  'scripts/tests/bus/owner-wait-close-word.test.ts',
  'scripts/tests/bus/release-requeues-answer.test.ts',
  'scripts/tests/bus/release-requeues-held-answer.test.ts',
  'scripts/tests/bus/start-order.test.ts',
  'scripts/tests/bus/startable-without-holder-starts.test.ts',
  'scripts/tests/bus/stop-lift.test.ts',
  'scripts/tests/bus/window.test.ts',
  'scripts/tests/ci/check-matrix.test.ts',
  'scripts/tests/core/pr-order.test.ts',
  'scripts/tests/intake/creates-owner.test.ts',
  'scripts/tests/intake/refusal-admits-nothing.test.ts',
  'scripts/tests/miko/compact-start.test.ts',
  'scripts/tests/miko/exit-waits-for-agents.test.ts',
  'scripts/tests/miko/stop-hook.test.ts',
  'scripts/tests/miko/turn-watch.test.ts',
  'scripts/tests/miko/watchcatchup.test.ts',
  'scripts/tests/miko/window-is-launched.test.ts',
  'scripts/tests/miko/window-subagents.test.ts',
  'scripts/tests/miko/windowawake.test.ts',
  'scripts/tests/miko/windowloop.test.ts',
  'scripts/tests/window/tree-cut-session-ends.test.ts',
  'scripts/tests/window/turn-watch-needs-a-running-watch.test.ts',
  'tests/board.test.ts',
  'tests/board/gate-runs.test.ts',
  'tests/board/heal.test.ts',
  'tests/board/live-session-time.test.ts',
  'tests/board/owner-wait-hint.test.ts',
  'tests/board/review-drip-tail.test.ts',
  'tests/board/session-no-pulse.test.ts',
  'tests/board/snapshot.test.ts',
  'tests/cost-cheap.test.ts',
  'tests/intakecut.test.ts',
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
  const root = mkdtempSync(path.join(tmpdir(), 'root-names-tests-2-'))
  roots.push(root)
  for (const [file, text] of Object.entries(samples)) {
    mkdirSync(path.dirname(path.join(root, file)), { recursive: true })
    writeFileSync(path.join(root, file), text)
  }
  return root
}

describe('the tests of root names group 2 stand off the composition roots', () => {
  it('the tests of root names group 2 import no composition root and no bus-owned file', () => {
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
