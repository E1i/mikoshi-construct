import type { ReviewPlan } from '../../nodes/review/review-depth.js'
import type { Review } from '../../nodes/review/reviewer.js'
import type { Tail } from '../../nodes/review/tail-card.js'
import type { MergeBench } from './merge-bench.js'
import { readFileSync } from 'node:fs'
import { afterEach, describe, expect, it } from 'vitest'
import { parkingFileText, parseParkingFile } from '../../../src/card/parking.js'
import { RISK_LEVELS } from '../../../src/card/risk.js'
import { textSha } from '../../../src/card/text-sha.js'
import { readAttachRecord } from '../../../src/commands/attach/record.js'
import { cardRiskOf } from '../../../src/commands/intake/check.js'
import { admittedRecord } from '../../../src/commands/intake/index.js'
import { appendCardEvent } from '../../core/card/card-bodies.js'
import { REVIEW_RECORDED } from '../../core/events/events.js'
import { Rejection } from '../../core/events/stored-event.js'
import { RATCHET_FILE } from '../../core/layout/generated-files.js'
import { all as pullRequests } from '../../core/pr/pr-readings.js'
import { fullReview, planReview } from '../../nodes/review/review-depth.js'
import { ReviewExecutor } from '../../nodes/review/review-executor.js'
import { ADVICE_LINE, ESCAPED_MUTATIONS_LINE, REVIEW_BAR_LINE, reviewPrompt } from '../../nodes/review/review-prompt.js'
import { reviewOf } from '../../nodes/review/review-record.js'
import { decisionsOnTheCard } from '../../nodes/review/review-worker.js'
import { mutationOnlyFindings } from '../../nodes/review/tail-card.js'
import { classify } from '../../policy/morse/rules.js'
import { followsTouches, neverFollows } from '../../policy/touch-scope.js'
import { requiredCheckOf } from '../../ports/snapshot.js'
import { SILENT_MS } from '../../supervisor/liveness-sites.js'
import { claudeClient } from '../client/claude-client.js'
import { reviewExecutorBusOnFakeStore, ReviewWorkerOnFakeStore } from './bus-fake.js'
import { cardBody, sha } from './github-fake.js'
import { BUS_CONTRACT, cardTransitionsOnTheFake, eventsOf, liveBench } from './merge-bench.js'

const REVIEW = { rejection: Rejection, bus: reviewExecutorBusOnFakeStore(Rejection, BUS_CONTRACT), executor: ReviewExecutor, cards: cardTransitionsOnTheFake(), pullRequests, requiredCheck: () => requiredCheckOf(readAttachRecord), decisionsOnTheCard, textSha }

const CARD_ID = 1688
const HEAD = 'a'.repeat(40)
const BASE = 'b'.repeat(40)
const TOUCHED = 'src/atlas/index.ts'
const UNRELATED_TEST = 'scripts/tests/other/unrelated.test.ts'
const GENERATED = 'contract/surface.json'
const SOURCE = 'src/foo.ts'
const R1_SOURCE = 'src/sync/write.ts'
const MUTATION = 'src/atlas/index.ts:9 flipping the comparison survives the suite'
const DEFECT = 'src/atlas/index.ts:12 drops the second row'
const REACH = { touches: [TOUCHED], added: new Set<string>(), compositionRecords: [] }
const LEASE = { taskKey: `review:${CARD_ID}:900:${HEAD}`, queue: 'review' as const, cardId: CARD_ID, pr: 900, head: HEAD, leaseGen: 1, actor: 'worker:review:w' }

const line = (file: string): string => `${file} is outside the touches of card #${CARD_ID} (${TOUCHED})`

function firstPlan(outside: string) {
  const files = [TOUCHED, outside]
  const plan = planReview(LEASE, null, {
    base: () => BASE,
    changed: () => files,
    predict: () => ({ prediction: classify(files.map(path => ({ path, status: 'M' as const, additions: 1, deletions: 0 }))), files, added: [] }),
    scope: () => ({ touches: [TOUCHED], creates: [], runs: [] }),
  })
  if (plan.depth !== 'diff' || plan.round !== 'first')
    throw new Error(`expected a first diff review, got ${JSON.stringify(plan)}`)
  return plan
}

function cardOf(touches: string[], creates?: string[]): string {
  return parkingFileText({ card: `#${CARD_ID} a-card [implement/construct/S/cheap/auto] · depends — · blocks —`, branch: 'feat/a-card', touches, ...(creates === undefined ? {} : { creates }), continue: 'stop', who: 'shift', body: 'Make it right.' })
}

const changes = (findings: string[], survivingMutations?: string[]): Review => ({ verdict: 'changes', findings, ...(survivingMutations === undefined ? {} : { survivingMutations }), session: 's-1' })

const CARD_OF_RISK = { R1: ['eslint.config.mjs'], R2: ['src/detect/git.ts'], R3: ['src/atlas/index.ts'], R4: ['docs/cli.md'] } as const

const benches: MergeBench[] = []

afterEach(() => {
  for (const bench of benches.splice(0))
    bench.close()
})

const REVIEWED_PR = 975
const REVIEWED_CARD = REVIEWED_PR + 100

function reviewedCardText(touches: readonly string[]): string {
  return parkingFileText({ card: `#${REVIEWED_CARD} a-card [implement/construct/S/cheap/auto] · depends — · blocks —`, branch: `feat/card-${REVIEWED_CARD}`, touches: [...touches], continue: 'stop', who: 'shift', body: 'Make it right.' })
}

async function recordedThroughTheWorker(touches: readonly string[] | null, findings: string[], survivingMutations: string[], tails: Tail[] | null = []): Promise<{ verdict: string, findings: string[] }> {
  const bench = liveBench()
  benches.push(bench)
  if (touches !== null) {
    const text = reviewedCardText(touches)
    const parsed = parseParkingFile(`${REVIEWED_CARD}.md`, text)
    if (parsed.kind === 'refused')
      throw new Error(parsed.reason)
    appendCardEvent(BUS_CONTRACT, bench.db, 'worker:intake:test', admittedRecord({ id: REVIEWED_CARD, file: `${REVIEWED_CARD}.md`, line: parsed.parked.task.card.line, who: parsed.parked.who, unclear: [], corrections: [], seam: [], risk: [], slices: [], text }, 'auto', bench.clock.now()))
    bench.tick()
  }
  const worker = new ReviewWorkerOnFakeStore(REVIEW, { silentMs: SILENT_MS, isolation: () => ({ level: 'full', mechanism: 'claude-code-sandbox', gaps: [] }), db: bench.db, gitHub: bench.gitHub.client, publish: bench.gitHub.publish, reviewer: async () => ({ verdict: 'changes', findings, survivingMutations, session: 'reviewer-1' }), plan: () => fullReview('a fixed plan'), clock: bench.clock.now, session: 'worker-1', ...(tails === null ? {} : { tail: { file: (tail: Tail) => tails.push(tail) } }) })
  bench.gitHub.open({ number: REVIEWED_PR, head: sha('b'), ref: `feat/card-${REVIEWED_CARD}`, body: cardBody(REVIEWED_PR) })
  bench.tick()
  await worker.step()
  return eventsOf(bench.db, REVIEW_RECORDED)[0] as { verdict: string, findings: string[] }
}

describe('a file outside the touches, first bar', () => {
  it('a test outside the touches is a note and not a finding', () => {
    const plan = firstPlan(UNRELATED_TEST)
    expect(plan.touchFindings).toEqual([])
    expect(plan.touchNotes).toEqual([line(UNRELATED_TEST)])
    const prompt = reviewPrompt(claudeClient, LEASE, plan, '/tmp/t', '/tmp/v.json')
    expect(prompt).toContain(`Note in the report, not as a finding and no reason for changes; the pull request names it: ${line(UNRELATED_TEST)}`)
    expect(prompt).not.toContain(`Report as a finding of this review: ${line(UNRELATED_TEST)}`)
  })

  it('a generated file outside the touches is a note and not a finding', () => {
    const plan = firstPlan(GENERATED)
    expect(plan.touchFindings).toEqual([])
    expect(plan.touchNotes).toEqual([line(GENERATED)])
  })

  it('a source file outside the touches that nothing reserves is a note and not a finding', () => {
    const plan = firstPlan(SOURCE)
    expect(plan.touchFindings).toEqual([])
    expect(plan.touchNotes).toEqual([line(SOURCE)])
    expect(reviewPrompt(claudeClient, LEASE, plan, '/tmp/t', '/tmp/v.json')).not.toContain(`Report as a finding of this review: ${line(SOURCE)}`)
  })

  it('an R1 source file outside the touches stays a finding the prompt asks for', () => {
    const plan = firstPlan(R1_SOURCE)
    expect(plan.touchFindings).toEqual([line(R1_SOURCE)])
    expect(plan.touchNotes).toEqual([])
    expect(reviewPrompt(claudeClient, LEASE, plan, '/tmp/t', '/tmp/v.json')).toContain(`Report as a finding of this review: ${line(R1_SOURCE)}`)
  })

  it.each([
    'templates/attach/earlier-carriers.json',
  ])('the generated %s on an R1 path never follows and stays a finding', (file) => {
    const plan = firstPlan(file)
    expect(neverFollows(file, REACH)).toBe(true)
    expect(followsTouches(file, REACH)).toBe(false)
    expect(plan.touchFindings).toEqual([line(file)])
    expect(plan.touchNotes).toEqual([])
  })

  it.each([
    'scripts/tests/bus/helper.ts',
    'tests/fixtures/a.json',
    'README.md',
  ])('%s is neither a test nor a generated file, and nothing reserves it, so it is a note', (file) => {
    expect(followsTouches(file, REACH)).toBe(false)
    expect(firstPlan(file)).toMatchObject({ touchFindings: [], touchNotes: [line(file)] })
  })

  it.each([
    'contract/accepted.json',
    'architecture/composition/doctor.yaml',
  ])('%s is reserved, so it stays a finding', (file) => {
    expect(followsTouches(file, REACH)).toBe(false)
    expect(firstPlan(file)).toMatchObject({ touchFindings: [line(file)], touchNotes: [] })
  })

  it('the recorded ratchet is a generated file that follows, and the merge rule still reads it', () => {
    expect(followsTouches(RATCHET_FILE.path, REACH)).toBe(true)
  })
})

describe('a surviving mutation, second bar', () => {
  it.each(['R1', 'R2', 'R3', 'R4'] as const)('only surviving mutations on an %s card record pass with the findings kept and file one tail', async (risk) => {
    expect(cardRiskOf(CARD_ID, cardOf([...CARD_OF_RISK[risk]]))).toBe(risk)
    const tails: Tail[] = []
    expect(await recordedThroughTheWorker(CARD_OF_RISK[risk], [MUTATION], [MUTATION], tails)).toMatchObject({ verdict: 'pass', findings: [MUTATION] })
    expect(tails).toMatchObject([{ parent: REVIEWED_CARD, pr: REVIEWED_PR, findings: [MUTATION] }])
  })

  it('a surviving mutation beside a behaviour defect stays changes and files no tail', async () => {
    const tails: Tail[] = []
    expect(await recordedThroughTheWorker(CARD_OF_RISK.R3, [MUTATION, DEFECT], [MUTATION], tails)).toMatchObject({ verdict: 'changes', findings: [MUTATION, DEFECT] })
    expect(tails).toEqual([])
  })

  it('a card the bus holds no body for files no tail, so it keeps changes through the worker', async () => {
    expect(await recordedThroughTheWorker(null, [MUTATION], [MUTATION], null)).toMatchObject({ verdict: 'changes' })
  })

  it('every risk level reads the same, so the risk of a card does not decide the bar', () => {
    expect(RISK_LEVELS.map(() => mutationOnlyFindings(changes([MUTATION], [MUTATION])))).toEqual(RISK_LEVELS.map(() => [MUTATION]))
  })

  it('the deepest touch decides the risk, and a created path counts', () => {
    expect(cardRiskOf(CARD_ID, cardOf(['docs/cli.md', 'src/detect/git.ts']))).toBe('R2')
    expect(cardRiskOf(CARD_ID, cardOf(['docs/cli.md'], ['eslint.config.mjs']))).toBe('R1')
  })

  it('a changes verdict with no findings, or a mark outside its findings, files nothing', () => {
    expect(mutationOnlyFindings(changes([], [MUTATION]))).toBeNull()
    expect(mutationOnlyFindings(changes([DEFECT], [MUTATION]))).toBeNull()
    expect(mutationOnlyFindings(changes([MUTATION]))).toBeNull()
  })

  it('a mark compares as the round-limit rule compares it, trimmed, and the finding is kept word for word', () => {
    expect(mutationOnlyFindings(changes([` ${MUTATION} `], [MUTATION]))).toEqual([` ${MUTATION} `])
  })

  it('a pass the reviewer returned files its findings as a changes verdict does, and a clean pass files nothing', () => {
    const pass = (findings: string[], survivingMutations?: string[]): Review => ({ ...changes(findings, survivingMutations), verdict: 'pass' })
    expect(mutationOnlyFindings(pass([MUTATION], [MUTATION]))).toEqual([MUTATION])
    expect(mutationOnlyFindings(pass([MUTATION, DEFECT], [MUTATION]))).toBeNull()
    expect(mutationOnlyFindings(pass([], [MUTATION]))).toBeNull()
    expect(mutationOnlyFindings(pass([]))).toBeNull()
  })
})

describe('a finding on the pull request description, third bar', () => {
  const DESCRIPTION = 'the pull request description names no count line'
  const verdictText = (verdict: string, findings: string[], advice?: string[]): string => JSON.stringify({ verdict, findings, ...(advice === undefined ? {} : { advice }) })

  it('a finding only on the pull request description is advice and does not make the verdict changes', () => {
    expect(reviewOf(verdictText('changes', [DESCRIPTION], [DESCRIPTION]), 's-1')).toEqual({ verdict: 'pass', findings: [DESCRIPTION], advice: [DESCRIPTION], session: 's-1' })
    expect(reviewOf(verdictText('changes', [` ${DESCRIPTION} `], [DESCRIPTION]), 's-1').verdict).toBe('pass')
  })

  it('advice beside a defect of code stays changes with both findings kept', () => {
    expect(reviewOf(verdictText('changes', [DESCRIPTION, DEFECT], [DESCRIPTION]), 's-1')).toMatchObject({ verdict: 'changes', findings: [DESCRIPTION, DEFECT] })
  })

  it('a changes verdict with no findings, or with no advice list, stays changes', () => {
    expect(reviewOf(verdictText('changes', [], [DESCRIPTION]), 's-1').verdict).toBe('changes')
    expect(reviewOf(verdictText('changes', [DESCRIPTION]), 's-1').verdict).toBe('changes')
  })

  it('an advice that is no list of strings is refused', () => {
    expect(() => reviewOf(JSON.stringify({ verdict: 'changes', findings: [DESCRIPTION], advice: DESCRIPTION }), 's-1')).toThrow(/advice: expected array/)
  })

  it('every prompt states that only code, test and contract defects make the verdict changes', () => {
    expect(reviewPrompt(claudeClient, LEASE, firstPlan(SOURCE), '/tmp/t', '/tmp/v.json')).toContain(ADVICE_LINE)
    expect(reviewPrompt(claudeClient, LEASE, fullReview('a fixed plan'), '/tmp/t', '/tmp/v.json')).toContain(ADVICE_LINE)
    expect(ADVICE_LINE).toContain('Only a defect of code, tests or the contract makes the verdict changes')
  })
})

describe('one bar', () => {
  it('the prompt and the role line in the template state the same bar', () => {
    const template = readFileSync('templates/ai/claude/_claude/agents/review.md', 'utf8')
    expect(template).toContain(REVIEW_BAR_LINE)
    expect(REVIEW_BAR_LINE).toContain('on a card of any risk')
    expect(REVIEW_BAR_LINE).toContain('A surviving mutation is no finding')
    expect(REVIEW_BAR_LINE).not.toContain('tail card')
    expect(REVIEW_BAR_LINE).not.toContain('R3 or R4')
    expect(reviewPrompt(claudeClient, LEASE, firstPlan(SOURCE), '/tmp/t', '/tmp/v.json')).toContain(REVIEW_BAR_LINE)
    expect(reviewPrompt(claudeClient, LEASE, { depth: 'full', why: 'a fixed plan', prediction: null }, '/tmp/t', '/tmp/v.json')).toContain(REVIEW_BAR_LINE)
    expect(reviewPrompt(claudeClient, LEASE, { depth: 'diff', round: 'again', why: 'after changes', since: BASE, reviewed: BASE, findings: [] }, '/tmp/t', '/tmp/v.json')).toContain(REVIEW_BAR_LINE)
  })
})

describe('the mutations belong to CI', () => {
  it('every review depth leaves the mutations to CI', () => {
    const plans: ReviewPlan[] = [firstPlan(SOURCE), fullReview('a fixed plan'), { depth: 'diff', round: 'again', why: 'after changes', since: BASE, reviewed: BASE, findings: [] }]
    for (const plan of plans) {
      const prompt = reviewPrompt(claudeClient, LEASE, plan, '/tmp/t', '/tmp/v.json')
      expect(prompt).toContain(ESCAPED_MUTATIONS_LINE)
      expect(prompt).toContain('survivingMutations is optional: leave it out')
      expect(prompt).not.toMatch(/walk every mutation|witnesses and its mutations|survived: lines/i)
    }
    expect(ESCAPED_MUTATIONS_LINE).toContain('CI runs the mutations on the changed lines')
    expect(ESCAPED_MUTATIONS_LINE).toContain('Do not look for mutations')
    expect(ESCAPED_MUTATIONS_LINE).toContain('a surviving mutation is no finding of this review')
  })
})
