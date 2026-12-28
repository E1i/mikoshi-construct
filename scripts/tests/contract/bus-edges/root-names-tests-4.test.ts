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
  'scripts/tests/bus/answer-owner-hold.test.ts',
  'scripts/tests/bus/answer-republish.test.ts',
  'scripts/tests/bus/answerfault.test.ts',
  'scripts/tests/bus/autonomy-rounds-queue.test.ts',
  'scripts/tests/bus/empty-answer-rounds-never-count.test.ts',
  'scripts/tests/bus/generated-rebuilt-not-overlap.test.ts',
  'scripts/tests/bus/lanes-retired.test.ts',
  'scripts/tests/bus/launch-pr.test.ts',
  'scripts/tests/bus/node-fill.test.ts',
  'scripts/tests/bus/parking-reads.test.ts',
  'scripts/tests/bus/review-bar.test.ts',
  'scripts/tests/bus/review-drip-finding.test.ts',
  'scripts/tests/bus/review-planner-limit-degrades.test.ts',
  'scripts/tests/bus/review-pre-session-bounded.test.ts',
  'scripts/tests/bus/review-reads-scope-widened.test.ts',
  'scripts/tests/bus/roundlimit.test.ts',
  'scripts/tests/bus/update-at-the-merge-turn.test.ts',
  'scripts/tests/bus/update-conflict.test.ts',
  'scripts/tests/bus/update-only-at-the-merge-turn.test.ts',
  'scripts/tests/bus/worktree-reuse.test.ts',
  'scripts/tests/cli/board-data-carries-no-dialogs.test.ts',
  'scripts/tests/cli/board-dialog-from-file-url.test.ts',
  'scripts/tests/cli/board-dialog-on-demand.test.ts',
  'scripts/tests/cli/board-live-filter.test.ts',
  'scripts/tests/cli/board-projects-only-what-changed.test.ts',
  'scripts/tests/core/idle-node-reads-nothing.test.ts',
  'scripts/tests/ghosts/entry-versions.test.ts',
  'scripts/tests/ghosts/morse.test.ts',
  'scripts/tests/ghosts/no-journal-writes.test.ts',
  'scripts/tests/ghosts/task-close.test.ts',
  'scripts/tests/intake/card-body-events.test.ts',
  'scripts/tests/nodes/close/dropped-card-frees-everything.test.ts',
  'scripts/tests/nodes/launch/launch-sees-only-the-open-release.test.ts',
  'scripts/tests/nodes/review-ceiling-goes-to-the-window.test.ts',
  'scripts/tests/nodes/review-sandbox-norm.test.ts',
  'scripts/tests/owner/construct-answer.test.ts',
  'scripts/tests/owner/session-view.test.ts',
  'scripts/tests/supervisor/expected-time.test.ts',
  'scripts/tests/supervisor/launch-round-ends-at-the-last-sign.test.ts',
  'scripts/tests/supervisor/over-time-adds-the-gate-seconds.test.ts',
  'scripts/tests/supervisor/round-expected-unit.test.ts',
  'scripts/tests/supervisor/shardscope.test.ts',
  'scripts/tests/window/owner-answer-moves-the-card.test.ts',
  'tests/board/boardread.test.ts',
  'tests/board/drain.test.ts',
  'tests/intake-move.test.ts',
  'tests/intake-parking-numbers.test.ts',
  'tests/intake-sliced-drop-repoints.test.ts',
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
  const root = mkdtempSync(path.join(tmpdir(), 'root-names-tests-4-'))
  roots.push(root)
  for (const [file, text] of Object.entries(samples)) {
    mkdirSync(path.dirname(path.join(root, file)), { recursive: true })
    writeFileSync(path.join(root, file), text)
  }
  return root
}

describe('the tests of root names group 4 stand off the composition roots', () => {
  it('the tests of root names group 4 import no composition root and no bus-owned file', () => {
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
