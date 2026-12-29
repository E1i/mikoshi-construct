import type { RoundLimitAt } from '../../nodes/review/pr-close.js'
import type { DepthSources, ReviewPlanner } from '../../nodes/review/review-depth.js'
import type { Review } from '../../nodes/review/reviewer.js'
import type { OutsideTouchMark, Tail } from '../../nodes/review/tail-card.js'
import type { MergeBench } from '../bus/merge-bench.js'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import process from 'node:process'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { parkingFileText, parseParkingFile } from '../../../src/card/parking.js'
import { textSha } from '../../../src/card/text-sha.js'
import { readAttachRecord } from '../../../src/commands/attach/record.js'
import { admittedRecord } from '../../../src/commands/intake/index.js'
import { appendCardEvent } from '../../core/card/card-bodies.js'
import { REVIEW_RECORDED, REVIEW_ROUNDS_SPENT, SCOPE_WIDENED } from '../../core/events/events.js'
import { Rejection } from '../../core/events/stored-event.js'
import { all as pullRequests } from '../../core/pr/pr-readings.js'
import { cardBodyReadsOf } from '../../core/repositories/card-body-repository.js'
import { cardContract } from '../../intake/card-contract.js'
import { widenedByTheReview } from '../../nodes/review/depth-sources.js'
import { planReview } from '../../nodes/review/review-depth.js'
import { ReviewExecutor } from '../../nodes/review/review-executor.js'
import { REVIEW_BAR_LINE, reviewPrompt } from '../../nodes/review/review-prompt.js'
import { reviewOf } from '../../nodes/review/review-record.js'
import { decisionsOnTheCard } from '../../nodes/review/review-worker.js'
import { acceptedMarks, findingsThatCount, mutationOnlyFindings, notesNeverMakeChanges } from '../../nodes/review/tail-card.js'
import { classify } from '../../policy/morse/rules.js'
import { REPEAT_FINDINGS } from '../../policy/round-limit-decision.js'
import { requiredCheckOf } from '../../ports/snapshot.js'
import { SILENT_MS } from '../../supervisor/liveness-sites.js'
import { reviewExecutorBusOnFakeStore, ReviewWorkerOnFakeStore } from '../bus/bus-fake.js'
import { cardBody, sha } from '../bus/github-fake.js'
import { BUS_CONTRACT, cardBusOnTheFake, cardTransitionsOnTheFake, eventsOf, liveBench } from '../bus/merge-bench.js'
import { reviewReadingsOnTheFake } from '../bus/review-detection.js'
import { claudeClient } from '../client/claude-client.js'

const REVIEW_BUS = reviewExecutorBusOnFakeStore(Rejection, BUS_CONTRACT)
const REVIEW = { rejection: Rejection, bus: REVIEW_BUS, executor: ReviewExecutor, cards: cardTransitionsOnTheFake(), pullRequests, requiredCheck: () => requiredCheckOf(readAttachRecord), decisionsOnTheCard, textSha }

const PR = 979
const CARD = 1079
const BASE = 'b'.repeat(40)
const TOUCHED = 'src/atlas/index.ts'
const FREE = 'src/foo.ts'
const OTHER_FREE = 'src/bar.ts'
const FOLLOWING_TEST = 'scripts/tests/other/unrelated.test.ts'
const FOLLOWING_DERIVED = 'contract/surface.json'
const OWNERS = 'architecture/owner-merges.md'
const R1 = 'eslint.config.mjs'
const INSTRUCTIONS = '.claude/agents/review.md'
const MUTATION = 'src/atlas/index.ts:9 flipping the comparison survives the suite'
const DEFECT = 'src/atlas/index.ts:12 drops the second row'
const OTHER_DEFECT = 'src/atlas/index.ts:40 opens the page before the engram is written'
const FREE_FILE_MUTATION = `${FREE}:9 flipping the comparison survives the suite`
const CHANGESET = '.changeset/a-card.md'
const DESCRIPTION = 'the pull request description names no count line'
const UNREACHED_MODULE = 'src/unreached.ts'

const outsideFinding = (file: string): string => `${file} lies outside the touches of the card`
const markOf = (file: string): OutsideTouchMark => ({ finding: outsideFinding(file), path: file })

const benches: MergeBench[] = []

afterEach(() => {
  for (const bench of benches.splice(0))
    bench.close()
})

function cardText(generation = 'first'): string {
  return parkingFileText({ card: `#${CARD} a-card [implement/construct/S/cheap/auto] · depends — · blocks —`, branch: `feat/card-${CARD}`, touches: [TOUCHED], continue: 'stop', who: 'shift', body: `Make it right, ${generation}.` })
}

function admit(bench: MergeBench): void {
  const text = cardText()
  const parsed = parseParkingFile(`${CARD}.md`, text)
  if (parsed.kind === 'refused')
    throw new Error(parsed.reason)
  appendCardEvent(BUS_CONTRACT, bench.db, 'worker:intake:test', admittedRecord({ id: CARD, file: `${CARD}.md`, line: parsed.parked.task.card.line, who: parsed.parked.who, unclear: [], corrections: [], seam: [], risk: [], slices: [], text }, 'auto', bench.clock.now()))
  bench.tick()
}

function sourcesOf(files: string[], touches: string[] = [TOUCHED]): DepthSources {
  return {
    base: () => BASE,
    changed: () => files,
    predict: () => ({ prediction: classify(files.map(path => ({ path, status: 'M' as const, additions: 1, deletions: 0 }))), files, added: [] }),
    scope: () => ({ touches, creates: [], runs: [] }),
  }
}

function plannerOf(changed: string[]): ReviewPlanner {
  return (lease, earlier) => planReview(lease, earlier, sourcesOf(changed))
}

interface Round {
  changed: string[]
  review: Omit<Review, 'session' | 'verdict'> & { verdict?: Review['verdict'] }
  head?: string
  unreached?: string[]
  prBody?: string
  cardDiff?: (head: string) => string
}

class ReviewedCard {
  readonly bench = liveBench()
  readonly tails: Tail[] = []
  readonly recuts: RoundLimitAt[] = []

  constructor(admitted = true) {
    benches.push(this.bench)
    if (admitted)
      admit(this.bench)
  }

  async round({ changed, review, head = sha('c'), unreached = [], prBody = cardBody(PR), cardDiff = () => 'one card diff' }: Round): Promise<{ verdict: string, findings: string[] }> {
    const { bench, tails, recuts } = this
    const worker = new ReviewWorkerOnFakeStore(REVIEW, {
      silentMs: SILENT_MS,
      isolation: () => ({ level: 'full', mechanism: 'claude-code-sandbox', gaps: [] }),
      db: bench.db,
      gitHub: bench.gitHub.client,
      publish: bench.gitHub.publish,
      reviewer: async () => ({ verdict: 'changes', session: 'reviewer-1', ...review }),
      plan: plannerOf(changed),
      clock: bench.clock.now,
      session: 'worker-1',
      tail: { file: tail => tail.findings.length === 0 ? null : tails.push(tail) },
      recut: { recut: (at) => {
        recuts.push(at)
        return { kind: 'parked', pr: PR, card: CARD }
      } },
      cardDiff,
      dripSources: { changed: () => changed, files: () => changed },
      reach: () => ({ added: unreached, files: () => ['package.json', 'src/cli.ts', ...unreached], read: file => file === 'package.json' ? '{"name":"p","bin":"dist/cli.js"}' : '' }),
    })
    bench.gitHub.open({ number: PR, head, ref: `feat/card-${CARD}`, body: prBody })
    bench.tick()
    expect(await worker.step()).toMatchObject({ kind: 'recorded' })
    bench.tick()
    return eventsOf(bench.db, REVIEW_RECORDED).at(-1) as { verdict: string, findings: string[] }
  }

  widened(): string[] {
    return reviewReadingsOnTheFake(this.bench.db).widenedOnTheLatestAdmission(CARD)
  }
}

describe('a file outside the touches that nothing reserves', () => {
  it('a review whose only finding is a free path outside the touches records pass and widens the card', async () => {
    const card = new ReviewedCard()
    expect(await card.round({ changed: [TOUCHED, FREE], review: { findings: [outsideFinding(FREE)], outsideTouches: [markOf(FREE)] } })).toMatchObject({ verdict: 'pass', findings: [outsideFinding(FREE)] })
    expect(card.tails).toEqual([])
    const { admissionEventId } = cardContract(cardBodyReadsOf(card.bench.db), cardBusOnTheFake(card.bench.db), CARD)!
    expect(eventsOf(card.bench.db, SCOPE_WIDENED)).toEqual([{ paths: [FREE], admission: admissionEventId, detail: expect.stringContaining('neither R1') }])
    expect(card.widened()).toEqual([FREE])
  })

  it('a free path outside the touches beside surviving mutations records pass and only the mutations go to the tail', async () => {
    const card = new ReviewedCard()
    const findings = [MUTATION, outsideFinding(FREE)]
    expect(await card.round({ changed: [TOUCHED, FREE], review: { findings, survivingMutations: [MUTATION], outsideTouches: [markOf(FREE)] } })).toMatchObject({ verdict: 'pass', findings })
    expect(card.tails.map(tail => tail.findings)).toEqual([[MUTATION]])
    expect(card.widened()).toEqual([FREE])
  })

  it.each([OWNERS, R1, INSTRUCTIONS])('a path reserved to the owner keeps changes even when it is marked: %s', async (reserved) => {
    const card = new ReviewedCard()
    expect(await card.round({ changed: [TOUCHED, reserved], review: { findings: [outsideFinding(reserved)], outsideTouches: [markOf(reserved)] } })).toMatchObject({ verdict: 'changes' })
    expect(card.widened()).toEqual([])
  })

  it('a behaviour defect beside a free path outside the touches keeps changes', async () => {
    const card = new ReviewedCard()
    const findings = [DEFECT, outsideFinding(FREE)]
    expect(await card.round({ changed: [TOUCHED, FREE], review: { findings, outsideTouches: [markOf(FREE)] } })).toMatchObject({ verdict: 'changes', findings })
    expect(card.tails).toEqual([])
    expect(card.widened()).toEqual([FREE])
  })

  it('a reserved path reported under the mark of a free path keeps changes', async () => {
    const card = new ReviewedCard()
    expect(await card.round({ changed: [TOUCHED, FREE, R1], review: { findings: [outsideFinding(R1)], outsideTouches: [{ finding: outsideFinding(R1), path: FREE }] } })).toMatchObject({ verdict: 'changes' })
  })

  it('a marked path beside advice records pass', async () => {
    const card = new ReviewedCard()
    expect(await card.round({ changed: [TOUCHED, FREE], review: { findings: [DESCRIPTION, outsideFinding(FREE)], advice: [DESCRIPTION], outsideTouches: [markOf(FREE)] } })).toMatchObject({ verdict: 'pass' })
  })

  it('a path the review only notes is widened too, so the merge does not stop on it', async () => {
    const card = new ReviewedCard()
    expect(await card.round({ changed: [TOUCHED, FREE, OTHER_FREE, FOLLOWING_TEST], review: { verdict: 'pass', findings: [] } })).toMatchObject({ verdict: 'pass' })
    expect(card.widened()).toEqual([FREE, OTHER_FREE])
  })

  it('a path an unmarked finding names is not widened and keeps changes', async () => {
    const card = new ReviewedCard()
    expect(await card.round({ changed: [TOUCHED, FREE, OTHER_FREE], review: { findings: [`${FREE} holds a leftover mutation`] } })).toMatchObject({ verdict: 'changes' })
    expect(card.widened()).toEqual([OTHER_FREE])
  })

  it.each([
    { kind: 'a surviving mutation', marks: { survivingMutations: [FREE_FILE_MUTATION] } },
    { kind: 'a note on the pull request body', marks: { prBodyNotes: [FREE_FILE_MUTATION] } },
    { kind: 'advice', marks: { verdict: 'pass' as const, advice: [FREE_FILE_MUTATION] } },
  ])('a free path is widened when the finding that names it is $kind', async ({ marks }) => {
    const card = new ReviewedCard()
    expect(await card.round({ changed: [TOUCHED, FREE], review: { findings: [FREE_FILE_MUTATION], ...marks } })).toMatchObject({ verdict: 'pass', findings: [FREE_FILE_MUTATION] })
    expect(card.widened()).toEqual([FREE])
  })

  it('a mark clears a finding of a full review and of a re-review as well', async () => {
    const card = new ReviewedCard()
    expect(await card.round({ changed: [TOUCHED, INSTRUCTIONS, FREE], review: { findings: [DEFECT, outsideFinding(FREE)], outsideTouches: [markOf(FREE)] } })).toMatchObject({ verdict: 'changes', depth: 'full' })
    expect(card.widened()).toEqual([FREE])
    expect(await card.round({ head: sha('d'), changed: [TOUCHED, OTHER_FREE], review: { findings: [outsideFinding(OTHER_FREE)], outsideTouches: [markOf(OTHER_FREE)] } })).toMatchObject({ verdict: 'pass', depth: 'diff' })
    expect(card.widened()).toEqual([FREE, OTHER_FREE])
  })

  it('a changes verdict on the same findings is not carried over a finding that is marked now', async () => {
    const card = new ReviewedCard()
    const findings = [outsideFinding(FREE)]
    expect(await card.round({ changed: [TOUCHED, FREE], review: { findings } })).toMatchObject({ verdict: 'changes' })
    expect(await card.round({ head: sha('d'), changed: [TOUCHED, FREE], review: { findings, outsideTouches: [markOf(FREE)] } })).toMatchObject({ verdict: 'pass', findings })
  })

  it('a changes verdict is not carried over a finding that is marked now beside a surviving mutation', async () => {
    const card = new ReviewedCard()
    const review = { findings: [MUTATION, outsideFinding(FREE)], survivingMutations: [MUTATION] }
    expect(await card.round({ changed: [TOUCHED, FREE], review })).toMatchObject({ verdict: 'changes' })
    expect(await card.round({ head: sha('d'), changed: [TOUCHED, FREE], review: { ...review, outsideTouches: [markOf(FREE)] } })).toMatchObject({ verdict: 'pass', findings: review.findings })
    expect(card.tails.map(tail => tail.findings)).toEqual([[MUTATION]])
  })

  it('a pass verdict with an accepted mark is carried to the next head', async () => {
    const card = new ReviewedCard()
    const review = { findings: [outsideFinding(FREE)], outsideTouches: [markOf(FREE)] }
    await card.round({ changed: [TOUCHED, FREE], review })
    expect(await card.round({ head: sha('d'), changed: [TOUCHED, FREE], review })).toMatchObject({ verdict: 'pass', depth_why: expect.stringContaining('recorded again') })
  })

  it('a round whose defect was closed on the head records pass on the mark and the advice that are left', async () => {
    const card = new ReviewedCard()
    const changed = [TOUCHED, FREE]
    const prBody = (round: string): string => `${cardBody(PR)}\n${round}`
    await card.round({ changed, prBody: prBody('first'), review: { findings: [DEFECT] } })
    await card.round({ changed, prBody: prBody('second'), review: { findings: [OTHER_DEFECT] } })
    expect(await card.round({ changed, prBody: prBody('third'), review: { findings: [DEFECT, DESCRIPTION, outsideFinding(FREE)], advice: [DESCRIPTION], outsideTouches: [markOf(FREE)] } })).toMatchObject({ verdict: 'pass', findings: [DESCRIPTION, outsideFinding(FREE)] })
  })

  it('a repeated defect stops the rounds with a new marked finding beside it, and the stop names the defect alone', async () => {
    const card = new ReviewedCard()
    const changed = [TOUCHED, FREE]
    const cardDiff = (head: string): string => `the card diff at ${head}`
    await card.round({ cardDiff, changed, review: { findings: [DEFECT] } })
    expect(await card.round({ cardDiff, head: sha('d'), changed, review: { findings: [DEFECT, outsideFinding(FREE)], outsideTouches: [markOf(FREE)] } })).toMatchObject({ verdict: 'changes' })
    expect(eventsOf(card.bench.db, REVIEW_ROUNDS_SPENT)).toEqual([expect.objectContaining({ state: REPEAT_FINDINGS, findings: [DEFECT] })])
    expect(card.recuts.map(at => at.findings)).toEqual([[DEFECT]])
  })

  it('a changes verdict on the same findings is carried while a defect stands beside the mark', async () => {
    const card = new ReviewedCard()
    const review = { findings: [DEFECT, outsideFinding(FREE)], outsideTouches: [markOf(FREE)] }
    await card.round({ changed: [TOUCHED, FREE], review })
    expect(await card.round({ head: sha('d'), changed: [TOUCHED, FREE], review })).toMatchObject({ verdict: 'changes', depth_why: expect.stringContaining('recorded again') })
  })

  it('a mark on the finding of the bus itself clears nothing', async () => {
    const probe = new ReviewedCard()
    const { findings: [busFinding] } = await probe.round({ changed: [TOUCHED, FREE], unreached: [UNREACHED_MODULE], review: { verdict: 'pass', findings: [] } })
    expect(busFinding).toContain(UNREACHED_MODULE)
    const card = new ReviewedCard()
    expect(await card.round({ changed: [TOUCHED, FREE], unreached: [UNREACHED_MODULE], review: { findings: [busFinding!], outsideTouches: [{ finding: busFinding!, path: FREE }] } })).toMatchObject({ verdict: 'changes', findings: [busFinding] })
  })

  it('a card the bus holds no body for is not widened', async () => {
    const card = new ReviewedCard(false)
    expect(await card.round({ changed: [TOUCHED, FREE], review: { findings: [outsideFinding(FREE)], outsideTouches: [markOf(FREE)] } })).toMatchObject({ verdict: 'pass' })
    expect(eventsOf(card.bench.db, SCOPE_WIDENED)).toEqual([])
  })
})

describe('the widening the review writes', () => {
  it('is one event per head and admission, and no event for no path', () => {
    const { bench } = new ReviewedCard()
    const lease = { taskKey: 'review:1', queue: 'review', cardId: CARD, pr: PR, head: sha('c'), leaseGen: 1, actor: 'worker:review:w' }
    const drafts = (head: string, paths: string[]) => widenedByTheReview(reviewReadingsOnTheFake(bench.db), bench.clock.now().toISOString(), { ...lease, head }, paths)
    expect(drafts(sha('c'), [])).toEqual([])
    expect([drafts(sha('c'), [FREE]), drafts(sha('c'), [FREE]), drafts(sha('d'), [FREE])].flat().map(draft => BUS_CONTRACT.appendEvent(bench.db, draft))).toEqual([true, false, true])
  })
})

describe('the marks of a verdict', () => {
  const FINDING = outsideFinding(FREE)
  const bounds = { markable: [FREE], reserved: [R1] }

  it('are accepted only on a finding of the verdict whose every mark names a free path', () => {
    const accepted = (findings: string[], outsideTouches: OutsideTouchMark[]): OutsideTouchMark[] => acceptedMarks({ findings, outsideTouches }, bounds)
    expect(accepted([` ${FINDING}`], [{ finding: `${FINDING} `, path: FREE }])).toEqual([{ finding: `${FINDING} `, path: FREE }])
    expect(accepted([DEFECT], [markOf(FREE)])).toEqual([])
    expect(accepted([FINDING], [{ finding: FINDING, path: TOUCHED }])).toEqual([])
    expect(accepted([FINDING], [markOf(FREE), { finding: ` ${FINDING}`, path: R1 }])).toEqual([])
    expect(acceptedMarks({ findings: [FINDING], outsideTouches: [markOf(FREE)] })).toEqual([])
    expect(acceptedMarks({ findings: [FINDING] }, bounds)).toEqual([])
  })

  it('leave every other finding to count, and lift changes only when no other finding counts', () => {
    const outsideTouches = [{ finding: ` ${FINDING} `, path: FREE }]
    expect(findingsThatCount({ findings: [`${FINDING} `, DEFECT], outsideTouches })).toEqual([DEFECT])
    expect(mutationOnlyFindings({ findings: [FINDING, DEFECT], survivingMutations: [MUTATION], outsideTouches })).toBeNull()
    expect(mutationOnlyFindings({ findings: [FINDING, MUTATION], survivingMutations: [FINDING, MUTATION], outsideTouches })).toEqual([MUTATION])
    const judged = (findings: string[], advice?: string[]): string => notesNeverMakeChanges({ verdict: 'changes', findings, outsideTouches, ...(advice === undefined ? {} : { advice }) }).verdict
    expect(judged([FINDING])).toBe('pass')
    expect(judged([FINDING, ` ${DESCRIPTION}`], [`${DESCRIPTION} `])).toBe('pass')
    expect(judged([FINDING, DEFECT])).toBe('changes')
    expect(judged([])).toBe('changes')
    expect(judged([DESCRIPTION], [DESCRIPTION])).toBe('changes')
  })

  it('are read from the verdict file as findings with their paths, and any other shape is refused', () => {
    const file = (outsideTouches: unknown): string => JSON.stringify({ verdict: 'changes', findings: [FINDING], outsideTouches })
    expect(reviewOf(file([{ ...markOf(FREE), extra: 1 }]), 's').outsideTouches).toEqual([markOf(FREE)])
    expect(reviewOf(JSON.stringify({ verdict: 'changes', findings: [FINDING] }), 's')).not.toHaveProperty('outsideTouches')
    for (const refused of ['a', [FINDING], [null], [{ finding: FINDING }], [{ path: FREE }]])
      expect(() => reviewOf(file(refused), 's')).toThrow(/the review of session s does not fit its schema: outsideTouches/)
  })
})

describe('the plan and the prompt', () => {
  const lease = { taskKey: 'review:1', queue: 'review' as const, cardId: CARD, pr: PR, head: sha('c'), leaseGen: 1, actor: 'worker:review:w' }

  it('split the files outside the touches by the rule the launch and answer nodes widen by', () => {
    const plan = planReview(lease, null, sourcesOf([TOUCHED, FREE, FOLLOWING_TEST, FOLLOWING_DERIVED, OWNERS, R1]))
    expect(plan).toMatchObject({ touchFindings: [OWNERS, R1].map(file => expect.stringContaining(file)), touchNotes: [FREE, FOLLOWING_TEST, FOLLOWING_DERIVED].map(file => expect.stringContaining(file)) })
    expect(plan.outside).toEqual({ markable: [FREE, FOLLOWING_TEST], held: [FREE], reserved: [OWNERS, R1] })
  })

  it('leave a path the card already holds unmarkable, so the check of the widened paths stands', () => {
    expect(planReview(lease, null, sourcesOf([TOUCHED, FREE], [TOUCHED, FREE])).outside).toBeUndefined()
  })

  it('reserve every file when the record of the owner paths cannot be read', () => {
    const repository = mkdtempSync(path.join(tmpdir(), 'review-no-owner-record-'))
    const cwd = vi.spyOn(process, 'cwd').mockReturnValue(repository)
    try {
      expect(planReview(lease, null, sourcesOf([TOUCHED, FREE]))).toMatchObject({ touchFindings: [expect.stringContaining(FREE)], touchNotes: [], outside: { markable: [], held: [], reserved: [FREE] } })
    }
    finally {
      cwd.mockRestore()
      rmSync(repository, { recursive: true, force: true })
    }
  })

  it('hold no changeset of the card on a re-review, because it follows the touches', () => {
    expect(planReview(lease, { head: sha('a'), verdict: 'changes', findings: [] }, sourcesOf([TOUCHED, CHANGESET, FREE])).outside).toMatchObject({ held: [FREE], reserved: [] })
  })

  it('keep the review going when the touches of a re-review cannot be read', () => {
    const unreadable = { ...sourcesOf([TOUCHED, FREE]), scope: () => {
      throw new Error('no scope')
    } }
    expect(planReview(lease, { head: sha('a'), verdict: 'changes', findings: [] }, unreadable)).toMatchObject({ depth: 'diff', round: 'again' })
  })

  it('ask for the marks and state the bar', () => {
    const prompt = reviewPrompt(claudeClient, lease, planReview(lease, null, sourcesOf([TOUCHED, FREE])), '/tree', '/verdict.json')
    expect(prompt).toContain('"outsideTouches": [{"finding"')
    expect(prompt).toContain(`Note in the report, not as a finding and no reason for changes; the pull request names it: ${FREE} is outside the touches`)
    expect(prompt).toContain(REVIEW_BAR_LINE)
    expect(REVIEW_BAR_LINE).toContain('outsideTouches with its path')
  })
})
