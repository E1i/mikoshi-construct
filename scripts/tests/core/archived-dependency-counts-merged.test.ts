import type { MergeBench } from '../bus/merge-bench.js'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { archiveClosedCards, archivedInState } from '../../core/archive.js'
import { archivePathOf } from '../../core/bus-path.js'
import { appendEvent } from '../../core/db.js'
import { CARD_ADMITTED } from '../../core/events.js'
import { mergedCards, all as pullRequests } from '../../core/pr-readings.js'
import { mergeCandidateRowsWithoutPass, unmergedDependenciesOf } from '../../core/queue.js'
import { sha } from '../bus/github-fake.js'
import { mergeBench } from '../bus/merge-bench.js'

const DEPENDENCY_PR = 2280
const DEPENDENCY = DEPENDENCY_PR + 100
const PR = 2281
const CARD = PR + 100
const HEAD = sha('a')
const A_DAY_LATER_MS = 48 * 60 * 60_000

const benches: MergeBench[] = []

afterEach(() => {
  for (const made of benches.splice(0))
    made.close()
  vi.restoreAllMocks()
})

function settle(bench: MergeBench): void {
  bench.tick()
  bench.tick()
}

function dependentReadyAfterItsDependencyMerged(): MergeBench {
  const bench = mergeBench()
  benches.push(bench)
  vi.spyOn(console, 'log').mockImplementation(() => {})
  bench.gitHub.open({ number: DEPENDENCY_PR, head: sha('b') })
  bench.gitHub.open({ number: PR, head: HEAD, mergeable_state: 'clean', required: 'success' })
  appendEvent(bench.db, { ts: bench.clock.now().toISOString(), type: CARD_ADMITTED, actor: 'policy', cardId: CARD, pr: null, head: null, dedupeKey: `${CARD_ADMITTED}:${CARD}:admission-1`, payload: { lane: 'lane-a', decision: 'auto', contour: 'cheap', depends: [DEPENDENCY], admission: 'admission-1' }, legacy: false })
  settle(bench)
  bench.gitHub.close(DEPENDENCY_PR, true)
  settle(bench)
  return bench
}

function archiveTheDependency(bench: MergeBench): void {
  const standing = { card: DEPENDENCY, state: 'merged', prs: [DEPENDENCY_PR], openPr: false, openWait: false }
  expect(archiveClosedCards(bench.db, archivePathOf(bench.busPath), () => [standing], bench.clock.now().getTime() + A_DAY_LATER_MS).cards).toBe(1)
}

function mergeCandidatesOfThePr(bench: MergeBench): number[] {
  return mergeCandidateRowsWithoutPass(bench.db, pullRequests(bench.db), mergedCards(bench.db)).map(row => Number(row.pr)).filter(pr => pr === PR)
}

describe('a dependency whose merge the archive moved out', () => {
  it('a dependency whose merge was archived is not an unmerged dependency', () => {
    const bench = dependentReadyAfterItsDependencyMerged()
    expect(unmergedDependenciesOf(bench.db, mergedCards(bench.db), CARD)).toEqual([])

    archiveTheDependency(bench)

    expect(mergedCards(bench.db)).not.toContain(DEPENDENCY)
    expect(archivedInState(bench.db, 'merged')).toEqual([DEPENDENCY])
    expect(unmergedDependenciesOf(bench.db, mergedCards(bench.db), CARD)).toEqual([])
  })

  it('a ready PR whose dependency merge was archived is a merge candidate', () => {
    const bench = dependentReadyAfterItsDependencyMerged()
    expect(mergeCandidatesOfThePr(bench)).toEqual([PR])

    archiveTheDependency(bench)

    expect(mergeCandidatesOfThePr(bench)).toEqual([PR])
  })

  it('a dependency the archive holds as dropped, not merged, still holds the dependent', () => {
    const bench = dependentReadyAfterItsDependencyMerged()
    const standing = { card: DEPENDENCY, state: 'dropped', prs: [DEPENDENCY_PR], openPr: false, openWait: false }
    archiveClosedCards(bench.db, archivePathOf(bench.busPath), () => [standing], bench.clock.now().getTime() + A_DAY_LATER_MS)

    expect(unmergedDependenciesOf(bench.db, mergedCards(bench.db), CARD)).toEqual([DEPENDENCY])
    expect(mergeCandidatesOfThePr(bench)).toEqual([])
  })
})
