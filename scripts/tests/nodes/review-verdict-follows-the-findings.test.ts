import type { CardDiffSource } from '../../nodes/review/depth-sources.js'
import type { VerdictWord } from '../../nodes/review/record-verdict.js'
import type { MergeBench } from '../bus/merge-bench.js'
import { afterEach, describe, expect, it } from 'vitest'
import { REVIEW_RECORDED } from '../../core/events.js'
import { fullReview } from '../../nodes/review/review-depth.js'
import { carriedVerdictLine } from '../../nodes/review/review-executor.js'
import { ReviewWorker } from '../../nodes/review/review-worker.js'
import { SILENT_MS } from '../../supervisor/liveness-sites.js'
import { sha } from '../bus/github-fake.js'
import { eventsOf, liveBench } from '../bus/merge-bench.js'

const PR = 2506
const FINDINGS = [
  'scripts/core/queue.ts: the generation filter is read twice',
  'scripts/nodes/review/review-executor.ts: a surviving mutation in settle',
]
const NEW_FINDING = 'scripts/ci/verdict.ts treats a cancelled check as failed'
const FIRST_HEAD = sha('a')
const UPDATED_HEAD = sha('b')

const benches: MergeBench[] = []

afterEach(() => {
  for (const bench of benches.splice(0))
    bench.close()
})

interface Fixture {
  bench: MergeBench
  worker: ReviewWorker
  session: { verdict: VerdictWord, findings: string[] }
}

const UNCHANGED_CARD_DIFF: CardDiffSource = () => 'the same card diff'

function fixture(cardDiff: CardDiffSource = UNCHANGED_CARD_DIFF): Fixture {
  const bench = liveBench()
  benches.push(bench)
  const session = { verdict: 'pass' as VerdictWord, findings: [] as string[] }
  const worker = new ReviewWorker({ silentMs: SILENT_MS, isolation: () => ({ level: 'full', mechanism: 'claude-code-sandbox', gaps: [] }), db: bench.db, gitHub: bench.gitHub.client, publish: bench.gitHub.publish, reviewer: async () => ({ verdict: session.verdict, findings: session.findings, session: 'reviewer-1' }), plan: () => fullReview('a fixed plan'), clock: bench.clock.now, session: 'worker-1', cardDiff })
  return { bench, worker, session }
}

async function reviewRound(fixed: Fixture, head: string, verdict: VerdictWord, findings: string[]): Promise<Record<string, unknown>> {
  fixed.session.verdict = verdict
  fixed.session.findings = findings
  fixed.bench.gitHub.open({ number: PR, head })
  fixed.bench.tick()
  expect(await fixed.worker.step()).toMatchObject({ kind: 'recorded' })
  return eventsOf(fixed.bench.db, REVIEW_RECORDED).at(-1)!
}

describe('a re-review records a verdict that follows its findings', () => {
  it('a re-review whose findings equal those of the last verdict on an unchanged card diff records the last verdict, pass stays pass', async () => {
    const fixed = fixture()
    await reviewRound(fixed, FIRST_HEAD, 'pass', FINDINGS)

    const again = await reviewRound(fixed, UPDATED_HEAD, 'changes', [...FINDINGS].reverse())

    expect(again).toMatchObject({ head: UPDATED_HEAD, verdict: 'pass', findings: FINDINGS, depth_why: carriedVerdictLine({ head: FIRST_HEAD, verdict: 'pass', findings: FINDINGS }) })
  })

  it('a re-review with the same findings on an unchanged card diff records the last changes verdict, changes stays changes', async () => {
    const fixed = fixture()
    await reviewRound(fixed, FIRST_HEAD, 'changes', FINDINGS)

    const again = await reviewRound(fixed, UPDATED_HEAD, 'pass', FINDINGS)

    expect(again).toMatchObject({ head: UPDATED_HEAD, verdict: 'changes', findings: FINDINGS })
  })

  it('a re-review whose card diff changed is judged afresh even with the same findings', async () => {
    const fixed = fixture(head => `the card diff at ${head}`)
    await reviewRound(fixed, FIRST_HEAD, 'pass', FINDINGS)

    const again = await reviewRound(fixed, UPDATED_HEAD, 'changes', FINDINGS)

    expect(again).toMatchObject({ head: UPDATED_HEAD, verdict: 'changes', findings: FINDINGS, depth_why: 'a fixed plan' })
  })

  it('a re-review with a new finding is judged afresh on an unchanged card diff', async () => {
    const fixed = fixture()
    await reviewRound(fixed, FIRST_HEAD, 'pass', FINDINGS)

    const again = await reviewRound(fixed, UPDATED_HEAD, 'changes', [...FINDINGS, NEW_FINDING])

    expect(again).toMatchObject({ verdict: 'changes', findings: [...FINDINGS, NEW_FINDING] })
  })

  it('a card diff that cannot be read is judged afresh', async () => {
    const fixed = fixture(() => {
      throw new Error('unknown revision')
    })
    await reviewRound(fixed, FIRST_HEAD, 'pass', FINDINGS)

    const again = await reviewRound(fixed, UPDATED_HEAD, 'changes', FINDINGS)

    expect(again).toMatchObject({ verdict: 'changes', findings: FINDINGS })
  })
})
