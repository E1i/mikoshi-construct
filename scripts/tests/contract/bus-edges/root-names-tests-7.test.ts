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
  'scripts/tests/bus/answer-slots.test.ts',
  'scripts/tests/bus/answer-stale-head.test.ts',
  'scripts/tests/bus/card-wait-states.test.ts',
  'scripts/tests/bus/conveyor/k1a-generation-handed.test.ts',
  'scripts/tests/bus/conveyor/k2-signal-sent.test.ts',
  'scripts/tests/bus/journal-outside.test.ts',
  'scripts/tests/bus/lanes-retired-board.test.ts',
  'scripts/tests/bus/launchd.test.ts',
  'scripts/tests/bus/live-decision.test.ts',
  'scripts/tests/bus/merge-live.test.ts',
  'scripts/tests/bus/merge-node.test.ts',
  'scripts/tests/bus/merged-card-gets-no-launch.test.ts',
  'scripts/tests/bus/node-versions.test.ts',
  'scripts/tests/bus/node.test.ts',
  'scripts/tests/bus/review-live.test.ts',
  'scripts/tests/bus/reviewloop.test.ts',
  'scripts/tests/bus/round-limit-short-sha.test.ts',
  'scripts/tests/bus/scopeflow.test.ts',
  'scripts/tests/bus/takeover-window-card.test.ts',
  'scripts/tests/bus/update-live.test.ts',
  'scripts/tests/bus/window-subagent-tick.test.ts',
  'scripts/tests/bus/witness-could-not-check.test.ts',
  'scripts/tests/cli/board-live-only.test.ts',
  'scripts/tests/contract/bus-cut/node-refuses-injected.test.ts',
  'scripts/tests/contract/layer-cuts/decisions-window-runner.test.ts',
  'scripts/tests/core/card-held-lift-declared.test.ts',
  'scripts/tests/decisions/add.test.ts',
  'scripts/tests/decisions/decisions-in-bus.test.ts',
  'scripts/tests/decisions/no-decisions-import.test.ts',
  'scripts/tests/ghosts/role.test.ts',
  'scripts/tests/ghosts/task-start.test.ts',
  'scripts/tests/intake/card-body-readers.test.ts',
  'scripts/tests/miko/loop.test.ts',
  'scripts/tests/miko/watch.test.ts',
  'scripts/tests/shift/shard.test.ts',
  'scripts/tests/supervisor/dead-end-dependency-wait.test.ts',
  'scripts/tests/supervisor/factory-starts-through-miko.test.ts',
  'scripts/tests/supervisor/hold-until-merge-lifts.test.ts',
  'scripts/tests/supervisor/no-code-change-is-no-handover.test.ts',
  'scripts/tests/supervisor/wait-lifts.test.ts',
  'scripts/tests/window/hold-until-merged-request.test.ts',
  'scripts/tests/window/owner-answers-apply-themselves.test.ts',
  'tests/board/lane-head-blocker.test.ts',
  'tests/board/minors.test.ts',
  'tests/board/slice-admission-group.test.ts',
  'tests/board/slice-mark.test.ts',
  'tests/board/stale-shows-last-reduced.test.ts',
  'tests/run-record.test.ts',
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
  const root = mkdtempSync(path.join(tmpdir(), 'root-names-tests-7-'))
  roots.push(root)
  for (const [file, text] of Object.entries(samples)) {
    mkdirSync(path.dirname(path.join(root, file)), { recursive: true })
    writeFileSync(path.join(root, file), text)
  }
  return root
}

describe('the tests of root names group 7 stand off the composition roots', () => {
  it('the tests of root names group 7 import no composition root and no bus-owned file', () => {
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
