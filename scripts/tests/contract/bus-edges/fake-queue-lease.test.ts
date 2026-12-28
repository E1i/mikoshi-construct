import type { ImportEdge } from '../../../contract/module-graph/imports.js'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { MODULE_OWNS } from '../../../contract/factory/module-owns.js'
import { SOURCE_TREES } from '../../../contract/factory/modules.js'
import { buildImportGraph } from '../../../contract/module-graph/imports.js'
import { sourceFiles } from '../../../contract/module-graph/ownership.js'

const ROOT = path.resolve(import.meta.dirname, '../../../..')
const BUS_FAKE = 'scripts/tests/bus/bus-fake.ts'
const QUEUE = 'scripts/core/queue.ts'
const LEASE = 'scripts/core/lease.ts'
const DB = 'scripts/core/db.ts'
const QUEUE_LEASE_TESTS = [
  'scripts/tests/bus/answer-after-amend-moves-the-card.test.ts',
  'scripts/tests/bus/answer-concept.test.ts',
  'scripts/tests/bus/answer-decisions.test.ts',
  'scripts/tests/bus/answer-dependency-violation.test.ts',
  'scripts/tests/bus/answer-gate-command-forms.test.ts',
  'scripts/tests/bus/answer-held-waits.test.ts',
  'scripts/tests/bus/answer-node.test.ts',
  'scripts/tests/bus/answer-owner-hold.test.ts',
  'scripts/tests/bus/answer-publish.test.ts',
  'scripts/tests/bus/answer-pulls-main.test.ts',
  'scripts/tests/bus/answer-pushes-only-after-the-gate.test.ts',
  'scripts/tests/bus/answer-queue.test.ts',
  'scripts/tests/bus/answer-republish.test.ts',
  'scripts/tests/bus/answer-slots.test.ts',
  'scripts/tests/bus/answer-stale-head.test.ts',
  'scripts/tests/bus/answer-standing-decision.test.ts',
  'scripts/tests/bus/answer-waits-for-a-decision.test.ts',
  'scripts/tests/bus/answerer.test.ts',
  'scripts/tests/bus/answerfault.test.ts',
  'scripts/tests/bus/autonomy-rounds.test.ts',
  'scripts/tests/bus/board.test.ts',
  'scripts/tests/bus/card-automaton.test.ts',
  'scripts/tests/bus/card-body-nodes.test.ts',
  'scripts/tests/bus/card-decision-closes-its-wait.test.ts',
  'scripts/tests/bus/card-tree.test.ts',
  'scripts/tests/bus/ci-cancelled-rerun.test.ts',
  'scripts/tests/bus/close-node.test.ts',
  'scripts/tests/bus/close-queue.test.ts',
  'scripts/tests/bus/conveyor/k4-release-carries-tree.test.ts',
  'scripts/tests/bus/conveyor/k6-session-carries-over.test.ts',
  'scripts/tests/bus/conveyor/o4-decision-supersedes-tasks.test.ts',
  'scripts/tests/bus/dead-holder-lease.test.ts',
  'scripts/tests/bus/dependency-merge-returns-the-card.test.ts',
  'scripts/tests/bus/dependency-merge-states.test.ts',
  'scripts/tests/bus/derived-files-follow.test.ts',
  'scripts/tests/bus/disk-guard.test.ts',
  'scripts/tests/bus/drain-keeps-round.test.ts',
  'scripts/tests/bus/drain-old-sha.test.ts',
  'scripts/tests/bus/eddiesline.test.ts',
  'scripts/tests/bus/eddiesline150.test.ts',
  'scripts/tests/bus/empty-answer-rounds-never-count.test.ts',
  'scripts/tests/bus/executor.test.ts',
  'scripts/tests/bus/fault-stop-dirty-tree-every-node.test.ts',
  'scripts/tests/bus/fault-stop-dirty-tree.test.ts',
  'scripts/tests/bus/generated-rebuilt-not-overlap.test.ts',
  'scripts/tests/bus/growth-asked-once-across-nodes.test.ts',
  'scripts/tests/bus/heartbeat.test.ts',
  'scripts/tests/bus/kill-on-silence.test.ts',
  'scripts/tests/bus/known-violation-removal-follows.test.ts',
  'scripts/tests/bus/lane-assign.test.ts',
  'scripts/tests/bus/launch-node.test.ts',
  'scripts/tests/bus/launch-queue.test.ts',
  'scripts/tests/bus/launch-withdraw.test.ts',
  'scripts/tests/bus/review-ceiling-alarm-wiring.test.ts',
  'scripts/tests/bus/review-queue.test.ts',
  'scripts/tests/bus/review-worker.test.ts',
  'scripts/tests/bus/scheduler.test.ts',
  'scripts/tests/bus/stopped-card-not-closed-on-main.test.ts',
  'scripts/tests/bus/window.test.ts',
  'scripts/tests/bus/witness-node.test.ts',
  'scripts/tests/contract/owner-reads/node-close-review-restart.test.ts',
  'scripts/tests/core/card-held-lift-declared.test.ts',
  'scripts/tests/core/node-refuses-a-held-queue.test.ts',
  'scripts/tests/shift/handoff-write.test.ts',
  'scripts/tests/shift/shard.test.ts',
  'scripts/tests/supervisor/bus-tick-stalled.test.ts',
  'scripts/tests/supervisor/outside-touches-stop-lifts-on-amend.test.ts',
  'scripts/tests/supervisor/restart-keeps-answer-session.test.ts',
  'scripts/tests/supervisor/restart-signal-spares-answer-session.test.ts',
  'scripts/tests/supervisor/review-drain-slots.test.ts',
  'scripts/tests/supervisor/stalled-sessions.test.ts',
  'scripts/tests/window/hold-until-merged-request.test.ts',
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

function importsOf(edges: readonly ImportEdge[], targets: readonly string[]): string[] {
  return edges.filter(edge => targets.includes(edge.to)).map(edge => `${edge.from} -> ${edge.to}`).sort()
}

describe('the queue and lease tests run on the task queue and lease of the bus fake', () => {
  it('the queue and lease tests import neither core/queue nor core/lease', () => {
    const edges = edgesOf(ROOT, TREES_WITH_TESTS, [...QUEUE_LEASE_TESTS, BUS_FAKE])
    expect(new Set(QUEUE_LEASE_TESTS).size).toBe(72)
    expect(edges.filter(edge => edge.to === BUS_FAKE).map(edge => edge.from).sort()).toEqual([...QUEUE_LEASE_TESTS].sort())
    expect(importsOf(edges, [QUEUE, LEASE])).toEqual([])
  }, MEASURE_TIMEOUT)

  it('the queue and lease tests import no bus-owned file themselves', () => {
    const owned = MODULE_OWNS.bus ?? []
    expect(owned).toEqual(expect.arrayContaining([QUEUE, LEASE, DB]))
    expect(importsOf(edgesOf(ROOT, TREES_WITH_TESTS, [...QUEUE_LEASE_TESTS, BUS_FAKE]), owned)).toEqual([])
  }, MEASURE_TIMEOUT)

  it('the reader names a value import and a type import of a bus-owned file', () => {
    const root = mkdtempSync(path.join(tmpdir(), 'fake-queue-lease-'))
    roots.push(root)
    const samples = {
      [QUEUE]: 'export const queueTask = 1\n',
      [LEASE]: 'export interface Lease { taskKey: string }\n',
      'scripts/tests/bus/value.test.ts': `import { queueTask } from '../../core/queue.js'\n`,
      'scripts/tests/bus/type.test.ts': `import type { Lease } from '../../core/lease.js'\n`,
    }
    for (const [file, text] of Object.entries(samples)) {
      mkdirSync(path.dirname(path.join(root, file)), { recursive: true })
      writeFileSync(path.join(root, file), text)
    }
    expect(importsOf(edgesOf(root, ['scripts'], Object.keys(samples)), [QUEUE, LEASE])).toEqual([`scripts/tests/bus/type.test.ts -> ${LEASE}`, `scripts/tests/bus/value.test.ts -> ${QUEUE}`])
  })
})
