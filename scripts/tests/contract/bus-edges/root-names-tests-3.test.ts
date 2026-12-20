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
  'scripts/tests/bus/answer-decisions.test.ts',
  'scripts/tests/bus/answer-fresh-past-spend-warn.test.ts',
  'scripts/tests/bus/answerer.test.ts',
  'scripts/tests/bus/attachdefaults.test.ts',
  'scripts/tests/bus/autonomy-rounds.test.ts',
  'scripts/tests/bus/card-body-nodes.test.ts',
  'scripts/tests/bus/card-decision-closes-its-wait.test.ts',
  'scripts/tests/bus/conveyor/k4-release-carries-tree.test.ts',
  'scripts/tests/bus/conveyor/k6-session-carries-over.test.ts',
  'scripts/tests/bus/decisions.test.ts',
  'scripts/tests/bus/divergence-alarm.test.ts',
  'scripts/tests/bus/eddiesline.test.ts',
  'scripts/tests/bus/eddiesline150.test.ts',
  'scripts/tests/bus/lane-assign.test.ts',
  'scripts/tests/bus/lanes-retired-launch.test.ts',
  'scripts/tests/bus/launch-git-denied.test.ts',
  'scripts/tests/bus/launch-overload-spawns-nothing.test.ts',
  'scripts/tests/bus/launch-thermal.test.ts',
  'scripts/tests/bus/machine-sessions.test.ts',
  'scripts/tests/bus/outside-touches-stop.test.ts',
  'scripts/tests/bus/owner-github-actions.test.ts',
  'scripts/tests/bus/policy.test.ts',
  'scripts/tests/bus/pr-close.test.ts',
  'scripts/tests/bus/pr-reopen.test.ts',
  'scripts/tests/bus/prepush-timeout-relaunches-on-its-tree.test.ts',
  'scripts/tests/bus/question-loop.test.ts',
  'scripts/tests/bus/relaunch-honours-the-card-branch.test.ts',
  'scripts/tests/bus/review-ceiling-alarm-wiring.test.ts',
  'scripts/tests/bus/reviewer.test.ts',
  'scripts/tests/client/spawn.test.ts',
  'scripts/tests/contract/bus-cut/executor-bus-reads-to-queue.test.ts',
  'scripts/tests/contract/bus-cut/node-parts-cadence-heartbeat-slots.test.ts',
  'scripts/tests/decisions/decision-history.test.ts',
  'scripts/tests/decisions/import-until.test.ts',
  'scripts/tests/nodes/answer/answer-touches-at-the-edit.test.ts',
  'scripts/tests/nodes/launch-latest-admission.test.ts',
  'scripts/tests/nodes/owner-only-question-mutations.test.ts',
  'scripts/tests/owner/answer-stop-word.test.ts',
  'scripts/tests/owner/decision-cut-over-marker.test.ts',
  'scripts/tests/owner/downgrade-answer-lifts.test.ts',
  'scripts/tests/owner/one-owner-entry.test.ts',
  'scripts/tests/policy/decisions-seal.test.ts',
  'scripts/tests/ports/host-fault.test.ts',
  'scripts/tests/quality/machine-load.test.ts',
  'scripts/tests/shift/tree-pr.test.ts',
  'scripts/tests/supervisor/recorded-worker.test.ts',
  'scripts/tests/window/owner-merge-refusal.test.ts',
  'scripts/tests/window/rejected-start-opens-no-session.test.ts',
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
  const root = mkdtempSync(path.join(tmpdir(), 'root-names-tests-3-'))
  roots.push(root)
  for (const [file, text] of Object.entries(samples)) {
    mkdirSync(path.dirname(path.join(root, file)), { recursive: true })
    writeFileSync(path.join(root, file), text)
  }
  return root
}

describe('the tests of root names group 3 stand off the composition roots', () => {
  it('the tests of root names group 3 import no composition root and no bus-owned file', () => {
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
