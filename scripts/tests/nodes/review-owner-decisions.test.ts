import type { IsolationReader } from '../../ports/isolation.js'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, describe, expect, it } from 'vitest'
import { textSha } from '../../../src/card/text-sha.js'
import { readAttachRecord } from '../../../src/commands/attach/record.js'
import { defaultBusPath } from '../../core/bus-path.js'
import { CARD_ADMITTED } from '../../core/events.js'
import { all as pullRequests } from '../../core/pr-readings.js'
import { Rejection } from '../../core/stored-event.js'
import { fullReview } from '../../nodes/review/review-depth.js'
import { ReviewExecutor } from '../../nodes/review/review-executor.js'
import { decisionLines, DECISIONS_BAR_LINE } from '../../nodes/review/review-prompt.js'
import { ReviewTrees } from '../../nodes/review/review-trees.js'
import { decisionsOnTheCard } from '../../nodes/review/review-worker.js'
import { claudeReviewer, realReviewStart } from '../../nodes/review/reviewer.js'
import { recordDecision } from '../../policy/decisions/index.js'
import { requiredCheckOf } from '../../ports/snapshot.js'
import { reviewCandidates } from '../../supervisor/derive-queues.js'
import { SILENT_MS } from '../../supervisor/liveness-sites.js'
import { busOnFakeStore, decisionEventReadsOnFakeStore, keyOf, reviewBusOnFakeStore, reviewExecutorBusOnFakeStore, ReviewWorkerOnFakeStore } from '../bus/bus-fake.js'
import { sha } from '../bus/github-fake.js'
import { BUS_CONTRACT, cardBusOnTheFake, cardTransitionsOnTheFake, mergeBench } from '../bus/merge-bench.js'
import { candidatesOnTheFake } from '../bus/merge-detection.js'
import { detectReview } from '../bus/review-detection.js'
import { claudeClient } from '../client/claude-client.js'

const { appendEvent, queueTaskWithin } = busOnFakeStore(DatabaseSync, Rejection)
const DECISION_EVENT_READS = decisionEventReadsOnFakeStore(DatabaseSync, Rejection)
const REVIEW_BUS = reviewBusOnFakeStore(DatabaseSync, Rejection, { cardsOf: cardBusOnTheFake, defaultPath: defaultBusPath })
const REVIEW_WIRING = { rejection: Rejection, bus: reviewExecutorBusOnFakeStore(Rejection, BUS_CONTRACT), executor: ReviewExecutor, cards: cardTransitionsOnTheFake(), pullRequests, requiredCheck: () => requiredCheckOf(readAttachRecord), decisionsOnTheCard, textSha }

const PR = 1840
const CARD = PR + 100
const RATCHET_DECISION = 591
const OTHER_CARD_DECISION = 590
const UNBOUND_DECISION = 589
const RATCHET_TEXT = 'Card #1940 may grow the ratchet row lines:scripts/core/queue.ts from 4 to 5; the measured ratchet allows it.'
const OTHER_TEXT = 'Card #1941 drops its witness W2.'
const UNBOUND_TEXT = 'Every card names its witnesses.'
const CARD_TEXT = `#${CARD} ratchet-card [implement/bus/S/cheap/owner] · depends — · blocks —\n\nNo ratchet row grows.\n`
const sandboxed: IsolationReader = () => ({ level: 'full', mechanism: 'claude-code-sandbox', gaps: [] })
const roots: string[] = []

afterEach(() => {
  for (const root of roots.splice(0))
    rmSync(root, { recursive: true, force: true })
})

async function promptOfTheReview(): Promise<{ prompt: string, bound: ReturnType<typeof decisionsOnTheCard> }> {
  const root = mkdtempSync(path.join(tmpdir(), 'review-owner-decisions-'))
  roots.push(root)
  const bench = mergeBench(undefined, detectReview)
  const { db, gitHub, clock } = bench
  const ts = (): string => clock.now().toISOString()
  appendEvent(db, { ts: ts(), type: CARD_ADMITTED, actor: 'worker:intake:s1', cardId: CARD, pr: null, head: null, dedupeKey: `admitted-${CARD}`, payload: { card: CARD, lane: 'lane-1', text: CARD_TEXT, textSha: textSha(CARD_TEXT), bodySha: 'aaaa1111bbbb2222' }, legacy: false })
  recordDecision(db, { ts: ts(), decisionId: UNBOUND_DECISION, text: UNBOUND_TEXT, cards: [] }, DECISION_EVENT_READS)
  recordDecision(db, { ts: ts(), decisionId: OTHER_CARD_DECISION, text: OTHER_TEXT, cards: [CARD + 1] }, DECISION_EVENT_READS)
  recordDecision(db, { ts: ts(), decisionId: RATCHET_DECISION, text: RATCHET_TEXT, cards: [CARD] }, DECISION_EVENT_READS)
  gitHub.open({ number: PR, head: sha('a') })
  bench.tick()
  const candidate = reviewCandidates(candidatesOnTheFake(db), ts()).find(each => each.pr === PR)!
  queueTaskWithin(db, ts(), candidate)
  const prompts: string[] = []
  const reviewer = claudeReviewer(claudeClient, new ReviewTrees('/repo', path.join(root, 'reviews'), { git: () => {}, worktrees: () => [], prepare: () => {}, state: () => ({ head: sha('a'), status: [] }) }), realReviewStart(REVIEW_BUS), async (params) => {
    prompts.push(params.prompt)
    throw new Error('stop after the spawn')
  })
  const worker = new ReviewWorkerOnFakeStore(REVIEW_WIRING, { silentMs: SILENT_MS, db, gitHub: gitHub.client, publish: () => {}, reviewer, plan: () => fullReview('a fixed plan'), clock: clock.now, session: 'worker-1', isolation: sandboxed })
  await worker.stepOn(keyOf(candidate))
  const bound = decisionsOnTheCard(db, CARD, clock.now())
  bench.close()
  expect(prompts).toHaveLength(1)
  return { prompt: prompts[0]!, bound }
}

describe('the review prompt carries the owner decisions bound to the card', () => {
  it('scenario 1940: a card decision allowing the ratchet 4 -> 5 reaches the review prompt and bars a ratchet finding', async () => {
    const { prompt, bound } = await promptOfTheReview()

    expect(bound).toEqual([{ decisionId: RATCHET_DECISION, text: RATCHET_TEXT }])
    expect(prompt).toContain('No ratchet row grows.')
    expect(prompt).toContain(`<decisions>\nD-${RATCHET_DECISION}: ${RATCHET_TEXT}\n</decisions>`)
    expect(prompt).toContain(DECISIONS_BAR_LINE)
    expect(DECISIONS_BAR_LINE).toContain('"the card promises X" is not given when a decision in force on this card allows otherwise')
  })

  it('a decision bound to another card or to no card stays out of the review prompt', async () => {
    const { prompt } = await promptOfTheReview()

    expect(prompt).not.toContain(OTHER_TEXT)
    expect(prompt).not.toContain(UNBOUND_TEXT)
  })

  it('a card with no decision in force gets no decision block and no bar line', () => {
    expect(decisionLines([])).toEqual([])
  })
})
