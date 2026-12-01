import { describe, expect, it } from 'vitest'
import { CARD_STARTED, PR_OBSERVED } from '../../core/events.js'
import { FAST_LANE_FILES, fastLaneOf, STARTER_ACTOR, windowFastLane } from '../../window/fast-lane.js'
import { BusFake } from '../bus/bus-fake.js'

const PR = 2617
const CARD = PR + 100
const HEAD = 'f'.repeat(40)
const TS = '2026-12-01T00:00:00.000Z'
const LOW_RISK_DIFF = ['docs/cli.md', 'scripts/cli/board-warnings.ts', 'scripts/tests/cli/board-warnings.test.ts']
const WINDOW_STARTER = `${STARTER_ACTOR}window-session`
const SHIFT_STARTER = 'worker:launch:shift-session'
const ROW = { card_id: CARD, pr: PR, head: HEAD }

const FAST_LANE = windowFastLane((bus: BusFake) => bus, files => fastLaneOf(files).fast)

interface Observation {
  paths?: readonly string[]
  pathsTruncated?: boolean
}

function aBusWith(starter: string | null, observed: Observation | null = { paths: LOW_RISK_DIFF, pathsTruncated: false }): BusFake {
  const bus = new BusFake()
  if (starter !== null)
    bus.append({ ts: TS, type: CARD_STARTED, actor: starter, cardId: CARD, pr: null, head: null, dedupeKey: `${CARD_STARTED}:${CARD}`, payload: { path: 'cheap' }, legacy: false })
  if (observed !== null)
    bus.append({ ts: TS, type: PR_OBSERVED, actor: 'netwatch', cardId: CARD, pr: PR, head: HEAD, dedupeKey: `${PR_OBSERVED}:${PR}`, payload: observed, legacy: false })
  return bus
}

function aWindowDiff(paths: readonly string[]): BusFake {
  return aBusWith(WINDOW_STARTER, { paths, pathsTruncated: false })
}

describe('the fast lane: a window edit merges on green CI when its diff reads low risk', () => {
  it('a diff of files that reach no R1, bus core, contract or registry path reads as the fast lane', () => {
    expect(fastLaneOf(LOW_RISK_DIFF)).toEqual({ fast: true })
  })

  it('a window change whose diff touches no R1, bus core, contract or registry path merges on green CI with no card session, local gate or review', () => {
    expect(FAST_LANE(aWindowDiff(LOW_RISK_DIFF), ROW)).toBe(true)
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
      expect(FAST_LANE(aWindowDiff([...LOW_RISK_DIFF, file]), ROW), reach).toBe(false)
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
    expect(FAST_LANE(aWindowDiff(pages(FAST_LANE_FILES)), ROW)).toBe(true)
    expect(fastLaneOf(pages(FAST_LANE_FILES + 1)).fast).toBe(false)
    expect(FAST_LANE(aWindowDiff(pages(FAST_LANE_FILES + 1)), ROW)).toBe(false)
  })

  it('a card a shift session started is no window edit and keeps its review', () => {
    expect(FAST_LANE(aBusWith(SHIFT_STARTER), ROW)).toBe(false)
  })

  it('a card the starter took for a shift is no window edit and keeps its review', () => {
    const bus = new BusFake()
    bus.append({ ts: TS, type: CARD_STARTED, actor: WINDOW_STARTER, cardId: CARD, pr: null, head: null, dedupeKey: `${CARD_STARTED}:${CARD}`, payload: { shift: 'shift-session' }, legacy: false })
    bus.append({ ts: TS, type: PR_OBSERVED, actor: 'netwatch', cardId: CARD, pr: PR, head: HEAD, dedupeKey: `${PR_OBSERVED}:${PR}`, payload: { paths: LOW_RISK_DIFF, pathsTruncated: false }, legacy: false })

    expect(FAST_LANE(bus, ROW)).toBe(false)
  })

  it('a card no session started is no window edit and keeps its review', () => {
    expect(FAST_LANE(aBusWith(null), ROW)).toBe(false)
  })

  it('a truncated recorded diff is no diff to read the risk from', () => {
    expect(FAST_LANE(aBusWith(WINDOW_STARTER, { paths: LOW_RISK_DIFF, pathsTruncated: true }), ROW)).toBe(false)
  })

  it('an observation that records no paths is no diff to read the risk from', () => {
    expect(FAST_LANE(aBusWith(WINDOW_STARTER, { pathsTruncated: false }), ROW)).toBe(false)
  })

  it('no observation of the head is no diff to read the risk from', () => {
    expect(FAST_LANE(aBusWith(WINDOW_STARTER, null), ROW)).toBe(false)
  })

  it('a candidate row with no pull request or no head is no fast lane', () => {
    const bus = aWindowDiff(LOW_RISK_DIFF)

    expect(FAST_LANE(bus, ROW)).toBe(true)
    expect(FAST_LANE(bus, { ...ROW, pr: null })).toBe(false)
    expect(FAST_LANE(bus, { ...ROW, head: null })).toBe(false)
  })

  it('no recorded diff reads as no fast lane', () => {
    expect(fastLaneOf([])).toEqual({ fast: false, why: expect.any(String) })
  })
})
