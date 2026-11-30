import type { FakePull } from '../bus/github-fake.js'
import type { MergeBench } from '../bus/merge-bench.js'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { appendEvent } from '../../core/db.js'
import { latest } from '../../core/events-query.js'
import { CARD_ADMITTED, CARD_STARTED, PR_GROUPS, PR_OBSERVED } from '../../core/events.js'
import { mergeCandidates, NO_FAST_LANE } from '../../nodes/merge/merge-candidates.js'
import { candidateRules } from '../../supervisor/composition.js'
import { FAST_LANE_FILES, fastLaneOf, STARTER_ACTOR, windowFastLane } from '../../window/window-prs.js'
import { sha } from '../bus/github-fake.js'
import { mergeBench } from '../bus/merge-bench.js'

const PR = 2617
const CARD = PR + 100
const HEAD = sha('f')
const LOW_RISK_DIFF = ['docs/cli.md', 'scripts/cli/board-warnings.ts', 'scripts/tests/cli/board-warnings.test.ts']
const WINDOW_STARTER = `${STARTER_ACTOR}window-session`
const SHIFT_STARTER = 'worker:launch:shift-session'
const ONE_PR = [{ pr: PR, head: HEAD }]
const OTHER_PR = PR + 1

const WINDOW_FAST_LANE = windowFastLane(files => fastLaneOf(files).fast)

const benches: MergeBench[] = []

afterEach(() => {
  for (const made of benches.splice(0))
    made.close()
  vi.restoreAllMocks()
})

function now(bench: MergeBench): string {
  return bench.clock.now().toISOString()
}

function aGreenPrWithNoReview(files: readonly string[], starter: string | null, pull: Partial<FakePull> = {}): MergeBench {
  const bench = mergeBench()
  benches.push(bench)
  vi.spyOn(console, 'log').mockImplementation(() => {})
  bench.gitHub.open({ number: PR, head: HEAD, mergeable_state: 'clean', required: 'success', files: [...files], ...pull })
  appendEvent(bench.db, { ts: now(bench), type: CARD_ADMITTED, actor: 'policy', cardId: CARD, pr: null, head: null, dedupeKey: `${CARD_ADMITTED}:${CARD}:admission-1`, payload: { lane: 'lane-a', decision: 'auto', contour: 'cheap', depends: [], admission: 'admission-1' }, legacy: false })
  if (starter !== null)
    appendEvent(bench.db, { ts: now(bench), type: CARD_STARTED, actor: starter, cardId: CARD, pr: null, head: null, dedupeKey: `${CARD_STARTED}:${CARD}:${starter}`, payload: { path: 'cheap' }, legacy: false })
  bench.tick()
  bench.tick()
  return bench
}

function fastMerges(bench: MergeBench): { pr: number | null | undefined, head: string | undefined }[] {
  return mergeCandidates(bench.db, now(bench), { ...candidateRules(), fastLane: WINDOW_FAST_LANE }).filter(task => task.cardId === CARD).map(task => ({ pr: task.pr, head: task.head }))
}

function ordinaryMerges(bench: MergeBench): unknown[] {
  return mergeCandidates(bench.db, now(bench), { ...candidateRules(), fastLane: NO_FAST_LANE }).filter(task => task.cardId === CARD)
}

function anotherPrHoldsTheTurn(bench: MergeBench, turn: number | null): void {
  appendEvent(bench.db, { ts: now(bench), type: PR_GROUPS, actor: 'reducer', cardId: null, pr: null, head: null, dedupeKey: `${PR_GROUPS}:turn-${turn}`, payload: { groups: [{ prs: [OTHER_PR, PR], turn }], needUpdate: [] }, legacy: false })
}

describe('the fast lane: a window edit merges on green CI when its diff reads low risk', () => {
  it('a diff of files that reach no R1, bus core, contract or registry path reads as the fast lane', () => {
    expect(fastLaneOf(LOW_RISK_DIFF)).toEqual({ fast: true })
  })

  it('a window change whose diff touches no R1, bus core, contract or registry path merges on green CI with no card session, local gate or review', () => {
    const bench = aGreenPrWithNoReview(LOW_RISK_DIFF, WINDOW_STARTER)

    expect(fastMerges(bench)).toEqual(ONE_PR)
    expect(ordinaryMerges(bench)).toEqual([])
  })

  it('a diff that reaches an R1, bus core, contract or registry path takes the ordinary path', () => {
    const reaching = {
      'R1': 'scripts/nodes/merge/merge-executor.ts',
      'R1 outside the bus core': '.github/workflows/release.yml',
      'R2': 'src/detect/package-manager.ts',
      'bus core': 'scripts/core/reducer.ts',
      'bus service under the nodes': 'scripts/nodes/merge/merge-worker.ts',
      'ladder service': 'scripts/ladder/ladder-starter.ts',
      'contract': 'contract/surface.json',
      'registry': '.dependency-cruiser-known-violations.json',
    }
    for (const [reach, file] of Object.entries(reaching)) {
      const reading = fastLaneOf([...LOW_RISK_DIFF, file])
      expect(reading.fast, reach).toBe(false)
      expect(reading.fast ? '' : reading.why, reach).toContain(file)
      const bench = aGreenPrWithNoReview([...LOW_RISK_DIFF, file], WINDOW_STARTER)
      expect(fastMerges(bench), reach).toEqual([])
    }
  })

  it('each root of the bus core, the registries and the R1 paths sends a diff down the ordinary path on its own', () => {
    const ownReason = {
      '.github/workflows/release.yml': 'R1,',
      '.claude/agents/review.md': 'R1,',
      'scripts/core/events.ts': 'the bus core',
      'scripts/supervisor/card-waits.ts': 'the bus core',
      'scripts/ports/git.ts': 'the bus core',
      'declarations/modules/window.json': 'a registry the bus or the gate reads',
      'architecture/model.md': 'a registry the bus or the gate reads',
    }
    for (const [file, reason] of Object.entries(ownReason)) {
      const reading = fastLaneOf([file])
      expect(reading.fast ? '' : reading.why, file).toContain(`${file}: ${reason}`)
    }
  })

  it('a diff of exactly the bounded scope keeps the fast lane, and one file past it takes the ordinary path', () => {
    const pages = (count: number): string[] => Array.from({ length: count }, (_, at) => `docs/page-${at}.md`)

    expect(fastLaneOf(pages(FAST_LANE_FILES))).toEqual({ fast: true })
    expect(fastMerges(aGreenPrWithNoReview(pages(FAST_LANE_FILES), WINDOW_STARTER))).toEqual(ONE_PR)
    expect(fastLaneOf(pages(FAST_LANE_FILES + 1)).fast).toBe(false)
    expect(fastMerges(aGreenPrWithNoReview(pages(FAST_LANE_FILES + 1), WINDOW_STARTER))).toEqual([])
  })

  it('a fast-lane row waits while another pull request of its group holds the merge turn, and merges once it holds the turn', () => {
    const bench = aGreenPrWithNoReview(LOW_RISK_DIFF, WINDOW_STARTER)

    anotherPrHoldsTheTurn(bench, OTHER_PR)
    expect(fastMerges(bench)).toEqual([])
    anotherPrHoldsTheTurn(bench, PR)
    expect(fastMerges(bench)).toEqual(ONE_PR)
  })

  it('a card a shift session started is no window edit and keeps its review', () => {
    expect(fastMerges(aGreenPrWithNoReview(LOW_RISK_DIFF, SHIFT_STARTER))).toEqual([])
  })

  it('a card no session started is no window edit and keeps its review', () => {
    expect(fastMerges(aGreenPrWithNoReview(LOW_RISK_DIFF, null))).toEqual([])
  })

  it('a review that asked for changes on the head holds the fast lane', () => {
    const bench = aGreenPrWithNoReview(LOW_RISK_DIFF, WINDOW_STARTER, { review: 'failure' })

    expect(candidateRules().prs(bench.db).find(pr => pr.pr === PR)?.verdict_on_head).toBe('changes')
    expect(fastMerges(bench)).toEqual([])
  })

  it('a red CI holds the fast lane', () => {
    expect(fastMerges(aGreenPrWithNoReview(LOW_RISK_DIFF, WINDOW_STARTER, { required: 'failure', mergeable_state: 'blocked' }))).toEqual([])
  })

  it('a truncated recorded diff is no diff to read the risk from', () => {
    const bench = aGreenPrWithNoReview(LOW_RISK_DIFF, WINDOW_STARTER)
    const observed = latest(bench.db, { types: [PR_OBSERVED], pr: PR, head: HEAD })
    appendEvent(bench.db, { ts: now(bench), type: PR_OBSERVED, actor: observed?.actor ?? 'netwatch', cardId: CARD, pr: PR, head: HEAD, dedupeKey: `${PR_OBSERVED}:truncated`, payload: { ...observed?.data, pathsTruncated: true }, legacy: false })

    expect(fastMerges(bench)).toEqual([])
  })

  it('an observation that records no paths is no diff to read the risk from', () => {
    const bench = aGreenPrWithNoReview(LOW_RISK_DIFF, WINDOW_STARTER)
    const observed = latest(bench.db, { types: [PR_OBSERVED], pr: PR, head: HEAD })
    const { paths: _paths, ...withoutPaths } = observed?.data ?? {}
    appendEvent(bench.db, { ts: now(bench), type: PR_OBSERVED, actor: observed?.actor ?? 'netwatch', cardId: CARD, pr: PR, head: HEAD, dedupeKey: `${PR_OBSERVED}:no-paths`, payload: { ...withoutPaths, pathsTruncated: false }, legacy: false })

    expect(fastMerges(bench)).toEqual([])
  })

  it('a candidate row with no pull request or no head is no fast lane', () => {
    const bench = aGreenPrWithNoReview(LOW_RISK_DIFF, WINDOW_STARTER)
    appendEvent(bench.db, { ts: now(bench), type: PR_OBSERVED, actor: 'netwatch', cardId: CARD, pr: null, head: HEAD, dedupeKey: `${PR_OBSERVED}:no-pr`, payload: { paths: LOW_RISK_DIFF, pathsTruncated: false }, legacy: false })

    expect(WINDOW_FAST_LANE(bench.db, { card_id: CARD, pr: PR, head: HEAD })).toBe(true)
    expect(WINDOW_FAST_LANE(bench.db, { card_id: CARD, pr: null, head: HEAD })).toBe(false)
    expect(WINDOW_FAST_LANE(bench.db, { card_id: CARD, pr: PR, head: null })).toBe(false)
  })

  it('no recorded diff reads as no fast lane', () => {
    expect(fastLaneOf([])).toEqual({ fast: false, why: expect.any(String) })
  })
})
