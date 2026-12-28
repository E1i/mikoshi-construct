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
  'scripts/tests/bus/answer-concept.test.ts',
  'scripts/tests/bus/answer-dependency-violation.test.ts',
  'scripts/tests/bus/answer-gate-command-forms.test.ts',
  'scripts/tests/bus/answer-held-waits.test.ts',
  'scripts/tests/bus/answer-pulls-main.test.ts',
  'scripts/tests/bus/answer-pushes-only-after-the-gate.test.ts',
  'scripts/tests/bus/board-bevel.test.ts',
  'scripts/tests/bus/board-bus-panel.test.ts',
  'scripts/tests/bus/board-dialog-scroll.test.ts',
  'scripts/tests/bus/board-fixer-name.test.ts',
  'scripts/tests/bus/board-one-session.test.ts',
  'scripts/tests/bus/board-runs-groups.test.ts',
  'scripts/tests/bus/board-runs-lanes.test.ts',
  'scripts/tests/bus/board-runs.test.ts',
  'scripts/tests/bus/board-session-card-fixes.test.ts',
  'scripts/tests/bus/board-session-card.test.ts',
  'scripts/tests/bus/board-subagent-line.test.ts',
  'scripts/tests/bus/card-automaton.test.ts',
  'scripts/tests/bus/card-measure.test.ts',
  'scripts/tests/bus/disk-guard.test.ts',
  'scripts/tests/bus/held-card-pr-holds-no-files.test.ts',
  'scripts/tests/bus/held-stop-generated-twin.test.ts',
  'scripts/tests/bus/known-violation-removal-follows.test.ts',
  'scripts/tests/bus/lane-assign-owner-merge.test.ts',
  'scripts/tests/bus/tasks-of-merged-cards.test.ts',
  'scripts/tests/bus/update-measures-growth-before-merging-main.test.ts',
  'scripts/tests/bus/waits-close.test.ts',
  'scripts/tests/bus/window-prs.test.ts',
  'scripts/tests/bus/witness-fields-backfill.test.ts',
  'scripts/tests/ci/card-runs-gates.test.ts',
  'scripts/tests/ci/card-runs-session.test.ts',
  'scripts/tests/ci/gate-runs.test.ts',
  'scripts/tests/ci/layer-has-tests.test.ts',
  'scripts/tests/ci/prepush-narrow.test.ts',
  'scripts/tests/ci/prepush-session-selection.test.ts',
  'scripts/tests/ci/session-gate-budget.test.ts',
  'scripts/tests/client/window-from-contract.test.ts',
  'scripts/tests/contract/lease-contour.test.ts',
  'scripts/tests/core/factory-paths-follow.test.ts',
  'scripts/tests/ghosts/hash.test.ts',
  'scripts/tests/ghosts/journal.test.ts',
  'scripts/tests/nodes/owner-only-question.test.ts',
  'scripts/tests/nodes/widen-from-the-tree-question-path.test.ts',
  'scripts/tests/nodes/widen-from-the-tree.test.ts',
  'scripts/tests/supervisor/stalled-sessions.test.ts',
  'tests/board/board-live.test.ts',
  'tests/board/factory-liveness.test.ts',
  'tests/card/closed.test.ts',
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
  const root = mkdtempSync(path.join(tmpdir(), 'root-names-tests-1-'))
  roots.push(root)
  for (const [file, text] of Object.entries(samples)) {
    mkdirSync(path.dirname(path.join(root, file)), { recursive: true })
    writeFileSync(path.join(root, file), text)
  }
  return root
}

describe('the tests of root names group 1 stand off the composition roots', () => {
  it('the tests of root names group 1 import no composition root and no bus-owned file', () => {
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
