import type { RecutOutcome, RoundLimitAt } from '../../../nodes/review/pr-close.js'
import type { MergeBench } from '../../bus/merge-bench.js'
import { afterEach, describe, expect, it } from 'vitest'
import { parkingFileText, parseParkingFile } from '../../../../src/card/parking.js'
import { admittedRecord } from '../../../../src/commands/intake/index.js'
import { BUS_CONTRACT } from '../../../core/bus-adapter.js'
import { appendCardEvent } from '../../../core/card-bodies.js'
import { OWNER_WAIT_OPENED } from '../../../core/events.js'
import { REVIEW_ROUNDS } from '../../../core/identifiers.js'
import { fullReview } from '../../../nodes/review/review-depth.js'
import { LIMIT_CHOICES, limitChoiceLine, repeatStopLine, roundLimitLine } from '../../../nodes/review/review-executor.js'
import { ReviewWorker } from '../../../nodes/review/review-worker.js'
import { SILENT_MS } from '../../../supervisor/liveness-sites.js'
import { cardBody, sha } from '../../bus/github-fake.js'
import { eventsOf, liveBench } from '../../bus/merge-bench.js'

const PR = 2724
const CARD = PR + 100
const BRANCH = `feat/card-${CARD}`
const FILE = 'src/detect/a.ts'
const HEADS = [sha('b'), sha('c'), sha('d'), sha('e')]
const benches: MergeBench[] = []

afterEach(() => {
  for (const bench of benches.splice(0))
    bench.close()
})

type Recut = ((at: RoundLimitAt) => RecutOutcome) | null

interface Fixture {
  bench: MergeBench
  worker: ReviewWorker
  findings: string[]
}

function fixture(recut: Recut): Fixture {
  const bench = liveBench()
  benches.push(bench)
  const fixed: Fixture = { bench, worker: undefined as unknown as ReviewWorker, findings: [] }
  fixed.worker = new ReviewWorker({ silentMs: SILENT_MS, isolation: () => ({ level: 'full', mechanism: 'claude-code-sandbox', gaps: [] }), db: bench.db, gitHub: bench.gitHub.client, publish: bench.gitHub.publish, reviewer: async () => ({ verdict: 'changes', findings: fixed.findings, session: 'reviewer-1' }), plan: () => fullReview('a fixed plan'), clock: bench.clock.now, session: 'worker-1', ...(recut === null ? {} : { recut: { recut } }) })
  const text = parkingFileText({ card: `#${CARD} a-card [implement/netwatch/M/cheap/owner] · depends — · blocks —`, branch: BRANCH, touches: [FILE], continue: 'stop', who: 'shift', body: ['Make it right.', '', 'Witnesses:', '- pnpm exec vitest run tests/a.test.ts'].join('\n') })
  const parsed = parseParkingFile(`${CARD}.md`, text)
  if (parsed.kind === 'refused')
    throw new Error(parsed.reason)
  appendCardEvent(BUS_CONTRACT, bench.db, 'worker:intake:test', admittedRecord({ id: CARD, file: `${CARD}.md`, line: parsed.parked.task.card.line, who: parsed.parked.who, unclear: [], corrections: [], seam: [], risk: [], slices: [], text }, 'auto', bench.clock.now()))
  bench.tick()
  return fixed
}

async function reviewHead(fixed: Fixture, head: string, findings: string[]): Promise<void> {
  fixed.findings = findings
  fixed.bench.gitHub.open({ number: PR, head, ref: BRANCH, body: cardBody(PR) })
  fixed.bench.tick()
  expect(await fixed.worker.step()).toMatchObject({ kind: 'recorded' })
}

const ROUND_FINDINGS = ['something else came up', 'an earlier finding', `${FILE}:run drops the second row`, 'the board shows no lane']

async function toTheLimit(fixed: Fixture): Promise<void> {
  for (const [at, head] of HEADS.slice(0, REVIEW_ROUNDS).entries())
    await reviewHead(fixed, head, [ROUND_FINDINGS[at]!])
}

function waits(fixed: Fixture): { card: number, pr: number, need: string, text: string }[] {
  return eventsOf(fixed.bench.db, OWNER_WAIT_OPENED) as { card: number, pr: number, need: string, text: string }[]
}

const throwing: Recut = () => {
  throw new Error('GitHub did not answer')
}

describe('the review round limit', () => {
  it.each([['with no re-cut wired', null], ['when the re-cut throws', throwing]] as const)('a review that reaches the round limit opens an owner wait offering merge, slices or stop, %s', async (_, recut) => {
    const fixed = fixture(recut)
    await toTheLimit(fixed)

    expect(waits(fixed)).toEqual([expect.objectContaining({ card: CARD, pr: PR, need: 'decision', text: limitChoiceLine(CARD, PR, roundLimitLine(PR, REVIEW_ROUNDS)) })])
    for (const choice of LIMIT_CHOICES)
      expect(waits(fixed)[0]!.text).toContain(choice)
  })

  it('a review that stops on a repeat opens the same choice, naming the repeat', async () => {
    const fixed = fixture(null)
    await reviewHead(fixed, HEADS[0]!, ['the second row is dropped'])
    await reviewHead(fixed, HEADS[1]!, ['the second row is dropped'])

    expect(waits(fixed)).toEqual([expect.objectContaining({ card: CARD, pr: PR, text: limitChoiceLine(CARD, PR, repeatStopLine(PR)) })])
  })

  it('a re-cut that routes the PR opens no wait, and a stopped PR is not reviewed into a second one', async () => {
    const recut = fixture(() => ({ kind: 'recut', pr: PR + 1, cards: [CARD + 1], carrier: CARD + 1 }))
    await toTheLimit(recut)
    const parked = fixture(() => ({ kind: 'parked', pr: PR, card: CARD + 1 }))
    await toTheLimit(parked)
    const waited = fixture(null)
    await toTheLimit(waited)

    expect(await waited.worker.step()).toEqual({ kind: 'idle' })
    expect(waits(recut)).toEqual([])
    expect(waits(parked)).toEqual([])
    expect(waits(waited)).toHaveLength(1)
  })
})
