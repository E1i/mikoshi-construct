import type { FakePull } from '../bus/github-fake.js'
import type { MergeBench } from '../bus/merge-bench.js'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { FAST_LANE_FILES, fastLaneOf } from '../../../src/card/risk.js'
import { appendEvent } from '../../core/db.js'
import { CARD_ADMITTED, CARD_STARTED } from '../../core/events.js'
import { mergeCandidates } from '../../nodes/merge/merge-candidates.js'
import { candidateRules } from '../../supervisor/composition.js'
import { STARTER_ACTOR, windowFastLane } from '../../window/window-prs.js'
import { sha } from '../bus/github-fake.js'
import { liveBench } from '../bus/merge-bench.js'

const PR = 2617
const CARD = PR + 100
const HEAD = sha('f')
const LOW_RISK_DIFF = ['docs/cli.md', 'scripts/cli/board-warnings.ts', 'scripts/tests/cli/board-warnings.test.ts']
const WINDOW_STARTER = `${STARTER_ACTOR}window-session`
const SHIFT_STARTER = 'worker:launch:shift-session'

const benches: MergeBench[] = []

afterEach(() => {
  for (const made of benches.splice(0))
    made.close()
  vi.restoreAllMocks()
})

function now(bench: MergeBench): string {
  return bench.clock.now().toISOString()
}

function aGreenPrWithNoReview(files: readonly string[], starter: string, pull: Partial<FakePull> = {}): MergeBench {
  const bench = liveBench()
  benches.push(bench)
  vi.spyOn(console, 'log').mockImplementation(() => {})
  bench.gitHub.open({ number: PR, head: HEAD, mergeable_state: 'clean', required: 'success', files: [...files], ...pull })
  appendEvent(bench.db, { ts: now(bench), type: CARD_ADMITTED, actor: 'policy', cardId: CARD, pr: null, head: null, dedupeKey: `${CARD_ADMITTED}:${CARD}:admission-1`, payload: { lane: 'lane-a', decision: 'auto', contour: 'cheap', depends: [], admission: 'admission-1' }, legacy: false })
  appendEvent(bench.db, { ts: now(bench), type: CARD_STARTED, actor: starter, cardId: CARD, pr: null, head: null, dedupeKey: `${CARD_STARTED}:${CARD}:${starter}`, payload: { path: 'cheap' }, legacy: false })
  bench.tick()
  bench.tick()
  return bench
}

function mergesOf(bench: MergeBench): { pr: number | null | undefined, head: string | undefined }[] {
  const fastLane = windowFastLane(files => fastLaneOf(files).fast)
  return mergeCandidates(bench.db, now(bench), candidateRules(), fastLane).filter(task => task.cardId === CARD).map(task => ({ pr: task.pr, head: task.head }))
}

describe('the fast lane: a window edit merges on green CI when its diff reads low risk', () => {
  it('a window change whose diff touches no R1, bus core, contract or registry path merges on green CI with no card session, local gate or review', () => {
    const bench = aGreenPrWithNoReview(LOW_RISK_DIFF, WINDOW_STARTER)

    expect(fastLaneOf(LOW_RISK_DIFF)).toEqual({ fast: true })
    expect(mergesOf(bench)).toEqual([{ pr: PR, head: HEAD }])
    expect(mergeCandidates(bench.db, now(bench), candidateRules()).filter(task => task.cardId === CARD)).toEqual([])
  })

  it('a diff that reaches an R1, bus core, contract or registry path takes the ordinary path', () => {
    const reaching = {
      'R1': 'scripts/nodes/merge/merge-executor.ts',
      'bus core': 'scripts/core/reducer.ts',
      'contract': 'contract/surface.json',
      'registry': '.dependency-cruiser-known-violations.json',
    }
    for (const [reach, file] of Object.entries(reaching)) {
      const reading = fastLaneOf([...LOW_RISK_DIFF, file])
      expect(reading.fast, reach).toBe(false)
      expect(reading.fast ? '' : reading.why, reach).toContain(file)
      const bench = aGreenPrWithNoReview([...LOW_RISK_DIFF, file], WINDOW_STARTER)
      expect(mergesOf(bench), reach).toEqual([])
    }
  })

  it('a diff past the bounded scope takes the ordinary path', () => {
    const wide = Array.from({ length: FAST_LANE_FILES + 1 }, (_, at) => `docs/page-${at}.md`)

    expect(fastLaneOf(wide).fast).toBe(false)
    expect(mergesOf(aGreenPrWithNoReview(wide, WINDOW_STARTER))).toEqual([])
  })

  it('a card a shift session started is no window edit and keeps its review', () => {
    expect(mergesOf(aGreenPrWithNoReview(LOW_RISK_DIFF, SHIFT_STARTER))).toEqual([])
  })

  it('a review that asked for changes on the head holds the fast lane', () => {
    expect(mergesOf(aGreenPrWithNoReview(LOW_RISK_DIFF, WINDOW_STARTER, { review: 'failure' }))).toEqual([])
  })

  it('a red CI holds the fast lane', () => {
    expect(mergesOf(aGreenPrWithNoReview(LOW_RISK_DIFF, WINDOW_STARTER, { required: 'failure', mergeable_state: 'blocked' }))).toEqual([])
  })

  it('no recorded diff reads as no fast lane', () => {
    expect(fastLaneOf([])).toEqual({ fast: false, why: expect.any(String) })
  })
})
