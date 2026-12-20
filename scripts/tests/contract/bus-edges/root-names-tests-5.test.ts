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
  'scripts/tests/bus/board-warnings.test.ts',
  'scripts/tests/bus/card-amend-request.test.ts',
  'scripts/tests/bus/card-deferred.test.ts',
  'scripts/tests/bus/card-line-by-size.test.ts',
  'scripts/tests/bus/card-tree.test.ts',
  'scripts/tests/bus/executor.test.ts',
  'scripts/tests/bus/hold-keeps-launch-and-merge.test.ts',
  'scripts/tests/bus/lane-startable.test.ts',
  'scripts/tests/bus/no-silent-waits-requests.test.ts',
  'scripts/tests/bus/one-overlap-verdict.test.ts',
  'scripts/tests/bus/outside-touches-stop-names-its-reason.test.ts',
  'scripts/tests/bus/planfield.test.ts',
  'scripts/tests/bus/priority-only-amend.test.ts',
  'scripts/tests/bus/repeat-finding.test.ts',
  'scripts/tests/bus/round-limit-decision.test.ts',
  'scripts/tests/bus/round-limit-extension.test.ts',
  'scripts/tests/bus/round-limit-recut.test.ts',
  'scripts/tests/bus/sessioninstall.test.ts',
  'scripts/tests/bus/stopped-card-holds-no-touches.test.ts',
  'scripts/tests/bus/takeover-push-releases.test.ts',
  'scripts/tests/bus/wait-binding-refuses-cycles.test.ts',
  'scripts/tests/bus/window-heartbeat.test.ts',
  'scripts/tests/bus/window-takeover.test.ts',
  'scripts/tests/contract/events-catalogue.test.ts',
  'scripts/tests/ghosts/task-start-entry.test.ts',
  'scripts/tests/ghosts/task-start-printed.test.ts',
  'scripts/tests/ghosts/tasks.test.ts',
  'scripts/tests/intake/amend-reads-latest-admission.test.ts',
  'scripts/tests/miko/watch-held-card.test.ts',
  'scripts/tests/miko/watch-held-no-closed-pr.test.ts',
  'scripts/tests/miko/watch-owner-answer.test.ts',
  'scripts/tests/miko/watch-wakes-on-stalls.test.ts',
  'scripts/tests/nodes/review-mutation-only-tail.test.ts',
  'scripts/tests/nodes/review-passes-mutation-only-findings.test.ts',
  'scripts/tests/ports/task-start-archived-depends.test.ts',
  'scripts/tests/ports/task-start-window.test.ts',
  'scripts/tests/window/owner-moves-a-card.test.ts',
  'tests/board/bus.test.ts',
  'tests/board/goal.test.ts',
  'tests/board/queue-stage.test.ts',
  'tests/intake-amend.test.ts',
  'tests/intake-dead-witness.test.ts',
  'tests/intake-factory-numbers.test.ts',
  'tests/intake-only-door.test.ts',
  'tests/intake-priority-kept.test.ts',
  'tests/intake-touches-forms.test.ts',
  'tests/intake-unfit-witness.test.ts',
  'tests/ownerrule.test.ts',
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
  const root = mkdtempSync(path.join(tmpdir(), 'root-names-tests-5-'))
  roots.push(root)
  for (const [file, text] of Object.entries(samples)) {
    mkdirSync(path.dirname(path.join(root, file)), { recursive: true })
    writeFileSync(path.join(root, file), text)
  }
  return root
}

describe('the tests of root names group 5 stand off the composition roots', () => {
  it('the tests of root names group 5 import no composition root and no bus-owned file', () => {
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
