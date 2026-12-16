import type { MergeBench } from './merge-bench.js'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { CARD_ADMITTED } from '../../core/events.js'
import { mergedCards } from '../../core/pr-readings.js'
import { Rejection } from '../../core/stored-event.js'
import { updateCandidates } from '../../nodes/update/update-candidates.js'
import { updateParts } from '../../supervisor/composition.js'
import { busOnFakeStore } from './bus-fake.js'
import { MAIN_2, sha } from './github-fake.js'
import { liveBench, mainMovesPastEveryPr } from './merge-bench.js'
import { detectUpdate } from './update-detection.js'

const { appendEvent, dependencyUpdateDueOn } = busOnFakeStore(DatabaseSync, Rejection)

const benches: MergeBench[] = []

afterEach(() => {
  for (const made of benches.splice(0))
    made.close()
  vi.restoreAllMocks()
})

function newBench(): MergeBench {
  const bench = liveBench()
  benches.push(bench)
  vi.spyOn(console, 'log').mockImplementation(() => {})
  return bench
}

function now(bench: MergeBench): string {
  return bench.clock.now().toISOString()
}

function updatesOf(bench: MergeBench): (number | undefined)[] {
  return updateCandidates(bench.db, now(bench), updateParts()).map(task => task.pr)
}

function updateTasksOf(bench: MergeBench, pr: number): unknown[] {
  return bench.db.prepare(`SELECT task_key FROM tasks WHERE queue = 'update' AND pr = ?`).all(pr)
}

const DEPENDENCY_PR = 2601
const DEPENDENCY = DEPENDENCY_PR + 100
const DEPENDENT_PR = 2602
const DEPENDENT = DEPENDENT_PR + 100

function admittedWith(bench: MergeBench, cardId: number, depends: number[]): void {
  appendEvent(bench.db, { ts: now(bench), type: CARD_ADMITTED, actor: 'policy', cardId, pr: null, head: null, dedupeKey: `${CARD_ADMITTED}:${cardId}`, payload: { lane: 'lane-a', decision: 'auto', contour: 'cheap', depends, admission: 'admission-1' }, legacy: false })
}

describe('a main merge updates only the merge turn', () => {
  it('a dirty PR that is not its group\'s merge turn gets no update, so no new head and no CI', () => {
    const bench = newBench()
    bench.gitHub.open({ number: 2600, head: sha('d'), mergeable_state: 'dirty', files: ['scripts/a.ts'] })
    bench.tick()
    mainMovesPastEveryPr(bench)
    detectUpdate(bench)

    expect(updatesOf(bench)).toEqual([])
    expect(updateTasksOf(bench, 2600)).toEqual([])
    expect(bench.gitHub.pulls.get(2600)!.head).toBe(sha('d'))
  })

  it('a PR with a dependency update due that is not the merge turn gets no update', () => {
    const bench = newBench()
    bench.gitHub.open({ number: DEPENDENCY_PR, head: sha('b') })
    bench.gitHub.open({ number: DEPENDENT_PR, head: sha('a'), mergeable_state: 'blocked' })
    admittedWith(bench, DEPENDENT, [DEPENDENCY])
    bench.tick()
    bench.tick()
    bench.gitHub.close(DEPENDENCY_PR, true)
    bench.gitHub.main = MAIN_2
    bench.tick()
    bench.tick()
    detectUpdate(bench)

    expect(dependencyUpdateDueOn(bench.db, mergedCards(bench.db), { card: DEPENDENT, pr: DEPENDENT_PR, head: sha('a') })).toBe(true)
    expect(updatesOf(bench)).toEqual([])
    expect(updateTasksOf(bench, DEPENDENT_PR)).toEqual([])
    expect(bench.gitHub.pulls.get(DEPENDENT_PR)!.head).toBe(sha('a'))
  })

  it('the merge turn of a group is updated when main moves past it, and the PR behind it is not', () => {
    const bench = newBench()
    bench.gitHub.open({ number: 2603, head: sha('e'), review: 'success', files: ['scripts/c.ts'] })
    bench.gitHub.open({ number: 2604, head: sha('f'), review: 'success', files: ['scripts/c.ts'] })
    bench.tick()
    mainMovesPastEveryPr(bench)

    expect(updatesOf(bench)).toEqual([2603])
  })
})
