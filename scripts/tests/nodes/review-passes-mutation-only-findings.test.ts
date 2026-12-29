import type { GitHub } from '../../ports/github.js'
import type { MergeBench } from '../bus/merge-bench.js'
import { afterEach, describe, expect, it } from 'vitest'
import { parkingFileText, parseParkingFile } from '../../../src/card/parking.js'
import { textSha } from '../../../src/card/text-sha.js'
import { readAttachRecord } from '../../../src/commands/attach/record.js'
import { admittedRecord } from '../../../src/commands/intake/index.js'
import { appendCardEvent } from '../../core/card/card-bodies.js'
import { CARD_ADMITTED, REVIEW_RECORDED } from '../../core/events/events.js'
import { Rejection } from '../../core/events/stored-event.js'
import { all as pullRequests } from '../../core/pr/pr-readings.js'
import { cardBodyReadsOf } from '../../core/repositories/card-body-repository.js'
import * as intake from '../../intake/bus-intake.js'
import { cardContract } from '../../intake/card-contract.js'
import { BusTailIntake } from '../../nodes/review/bus-tail-intake.js'
import { fullReview } from '../../nodes/review/review-depth.js'
import { ReviewExecutor } from '../../nodes/review/review-executor.js'
import { PR_BODY_NOTES_LINE, reviewPrompt } from '../../nodes/review/review-prompt.js'
import { reviewOf } from '../../nodes/review/review-record.js'
import { decisionsOnTheCard } from '../../nodes/review/review-worker.js'
import { mutationOnlyFindings, TAIL_ACTOR, TAIL_PRIORITY } from '../../nodes/review/tail-card.js'
import { requiredCheckOf } from '../../ports/snapshot.js'
import { SILENT_MS } from '../../supervisor/liveness-sites.js'
import { intakeOnFakeStore, reviewExecutorBusOnFakeStore, ReviewWorkerOnFakeStore } from '../bus/bus-fake.js'
import { cardBody, sha } from '../bus/github-fake.js'
import { BUS_CONTRACT, cardBusOnTheFake, cardTransitionsOnTheFake, eventsOf, liveBench } from '../bus/merge-bench.js'
import { reviewReadingsOnTheFake } from '../bus/review-detection.js'
import { claudeClient } from '../client/claude-client.js'

const REVIEW = { rejection: Rejection, bus: reviewExecutorBusOnFakeStore(Rejection, BUS_CONTRACT), executor: ReviewExecutor, cards: cardTransitionsOnTheFake(), pullRequests, requiredCheck: () => requiredCheckOf(readAttachRecord), decisionsOnTheCard, textSha }
const { cardStatesOfTheBus } = intakeOnFakeStore(Rejection, { intake, contract: BUS_CONTRACT, cardsOf: cardBusOnTheFake })

const PR = 978
const CARD = 1078
const LATEST_ON_GITHUB = 1600
const MUTATION = 'scripts/nodes/review/tail-card.ts:48 dropping the trim survives the suite'
const BODY_NOTE = 'the pull request description has no measurement line'
const DEFECT = 'scripts/nodes/review/tail-card.ts:49 the tail drops the last finding'
const TOUCHES = ['scripts/nodes/review/tail-card.ts', 'scripts/tests/nodes/review-passes-mutation-only-findings.test.ts']

const benches: MergeBench[] = []

afterEach(() => {
  for (const bench of benches.splice(0))
    bench.close()
})

function withIssues(client: GitHub): GitHub {
  return endpoint => endpoint.startsWith('repos/{owner}/{repo}/issues?') ? { status: 200, headers: {}, body: [{ number: LATEST_ON_GITHUB }] } : client(endpoint)
}

interface Reviewed {
  bench: MergeBench
  verdict: string
  findings: string[]
  tails: number[]
  tailCard: number | undefined
}

interface Marks {
  survivingMutations: string[]
  prBodyNotes: string[]
}

async function reviewed(findings: string[], marks: Marks, returned: 'pass' | 'changes'): Promise<Reviewed> {
  const bench = liveBench()
  benches.push(bench)
  const text = parkingFileText({ card: `#${CARD} a-card [implement/construct/S/cheap/auto] · depends — · blocks —`, branch: `feat/card-${CARD}`, touches: TOUCHES, continue: 'stop', who: 'shift', body: 'Make it right.' })
  const parsed = parseParkingFile(`${CARD}.md`, text)
  if (parsed.kind === 'refused')
    throw new Error(parsed.reason)
  appendCardEvent(BUS_CONTRACT, bench.db, 'worker:intake:test', admittedRecord({ id: CARD, file: `${CARD}.md`, line: parsed.parked.task.card.line, who: parsed.parked.who, unclear: [], corrections: [], seam: [], risk: [], slices: [], text }, 'auto', bench.clock.now()))
  bench.tick()
  const tail = new BusTailIntake({ reviews: reviewReadingsOnTheFake(bench.db), gitHub: withIssues(bench.gitHub.client), clock: bench.clock.now, cardStates: () => cardStatesOfTheBus(bench.db) })
  const worker = new ReviewWorkerOnFakeStore(REVIEW, { silentMs: SILENT_MS, isolation: () => ({ level: 'full', mechanism: 'claude-code-sandbox', gaps: [] }), db: bench.db, gitHub: withIssues(bench.gitHub.client), publish: bench.gitHub.publish, reviewer: async () => ({ verdict: returned, findings, ...marks, session: 'reviewer-1' }), plan: () => fullReview('a fixed plan'), clock: bench.clock.now, session: 'worker-1', tail })
  bench.gitHub.open({ number: PR, head: sha('c'), ref: `feat/card-${CARD}`, body: cardBody(PR) })
  bench.tick()
  await worker.step()
  const recorded = eventsOf(bench.db, REVIEW_RECORDED)[0] as { verdict: string, findings: string[], tail_card?: number }
  const tails = (bench.db.prepare('SELECT card_id FROM events WHERE type = ? AND actor = ? ORDER BY id').all(CARD_ADMITTED, TAIL_ACTOR) as { card_id: number }[]).map(row => row.card_id)
  return { bench, verdict: recorded.verdict, findings: recorded.findings, tails, tailCard: recorded.tail_card }
}

describe('a review whose findings are only surviving mutations and pull request body notes', () => {
  it.each(['changes', 'pass'] as const)('returned %s, records pass and admits one p1 tail card carrying the mutation word for word and not the body note', async (returned) => {
    const { bench, verdict, findings, tails, tailCard } = await reviewed([MUTATION, BODY_NOTE], { survivingMutations: [MUTATION], prBodyNotes: [BODY_NOTE] }, returned)
    expect({ verdict, findings }).toEqual({ verdict: 'pass', findings: [MUTATION, BODY_NOTE] })
    expect(tails).toHaveLength(1)
    expect(tailCard).toBe(tails[0])
    bench.tick()
    const card = cardContract(cardBodyReadsOf(bench.db), cardBusOnTheFake(bench.db), tails[0]!)
    expect(card).toMatchObject({ id: LATEST_ON_GITHUB + 1, priority: TAIL_PRIORITY, depends: [CARD] })
    expect(card!.text).toContain(`\n- ${MUTATION}\n`)
    expect(card!.text).not.toContain(BODY_NOTE)
  })

  it('with only pull request body notes records pass and admits no tail card', async () => {
    const { verdict, tails, tailCard } = await reviewed([BODY_NOTE], { survivingMutations: [], prBodyNotes: [BODY_NOTE] }, 'changes')
    expect(verdict).toBe('pass')
    expect(tails).toEqual([])
    expect(tailCard ?? null).toBeNull()
  })

  it('with one behaviour finding beside them records changes and admits nothing', async () => {
    const { verdict, findings, tails, tailCard } = await reviewed([MUTATION, BODY_NOTE, DEFECT], { survivingMutations: [MUTATION], prBodyNotes: [BODY_NOTE] }, 'changes')
    expect({ verdict, findings }).toEqual({ verdict: 'changes', findings: [MUTATION, BODY_NOTE, DEFECT] })
    expect(tails).toEqual([])
    expect(tailCard).toBeUndefined()
  })
})

describe('the pull request body notes of a verdict', () => {
  it('are read from the verdict file as their own list beside survivingMutations', () => {
    const review = reviewOf(JSON.stringify({ verdict: 'changes', findings: [MUTATION, BODY_NOTE], survivingMutations: [MUTATION], prBodyNotes: [BODY_NOTE] }), 's')
    expect(review).toMatchObject({ survivingMutations: [MUTATION], prBodyNotes: [BODY_NOTE] })
    expect(mutationOnlyFindings(review)).toEqual([MUTATION])
    expect(reviewOf('{"verdict":"changes","findings":["a"]}', 's').prBodyNotes).toBeUndefined()
    expect(() => reviewOf('{"verdict":"changes","findings":["a"],"prBodyNotes":"a"}', 's')).toThrow(/prBodyNotes/)
    expect(() => reviewOf('{"verdict":"changes","findings":["a"],"prBodyNotes":[1]}', 's')).toThrow(/prBodyNotes/)
  })

  it('a mark with surrounding whitespace still matches its finding', () => {
    expect(mutationOnlyFindings({ findings: [MUTATION, BODY_NOTE], survivingMutations: [`  ${MUTATION}\n`], prBodyNotes: [`\t${BODY_NOTE} `] })).toEqual([MUTATION])
  })

  it('a note that is not a finding of the verdict clears nothing', () => {
    expect(mutationOnlyFindings({ findings: [DEFECT], prBodyNotes: [BODY_NOTE] })).toBeNull()
  })

  it('are asked for in the prompt', () => {
    const prompt = reviewPrompt(claudeClient, { taskKey: 'review:1', cardId: CARD, pr: PR, head: sha('c') } as Parameters<typeof reviewPrompt>[1], fullReview('a fixed plan'), '/tree', '/verdict.json')
    expect(prompt).toContain('"prBodyNotes"')
    expect(prompt).toContain(PR_BODY_NOTES_LINE)
  })
})
