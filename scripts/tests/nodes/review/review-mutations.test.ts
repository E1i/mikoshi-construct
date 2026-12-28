/* eslint-disable test/prefer-lowercase-title */
import type { ReviewPlanner } from '../../../nodes/review/review-depth.js'
import type { Review } from '../../../nodes/review/reviewer.js'
import type { OutsideTouchMark } from '../../../nodes/review/tail-card.js'
import type { MergeBench } from '../../bus/merge-bench.js'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { parkingFileText, parseParkingFile } from '../../../../src/card/parking.js'
import { textSha } from '../../../../src/card/text-sha.js'
import { readAttachRecord } from '../../../../src/commands/attach/record.js'
import { admittedRecord } from '../../../../src/commands/intake/index.js'
import { appendCardEvent } from '../../../core/card/card-bodies.js'
import { BOARD_ALARM, REVIEW_RECORDED } from '../../../core/events/events.js'
import { Rejection } from '../../../core/events/stored-event.js'
import { all as pullRequests } from '../../../core/pr/pr-readings.js'
import { busVisualSources, provenWitnesses } from '../../../nodes/review/depth-sources.js'
import { planReview } from '../../../nodes/review/review-depth.js'
import { recordLeftovers, ReviewExecutor } from '../../../nodes/review/review-executor.js'
import { decisionsOnTheCard } from '../../../nodes/review/review-worker.js'
import { roundLimitQuestion } from '../../../nodes/review/round-limit-question.js'
import { classify } from '../../../policy/morse/rules.js'
import { requiredCheckOf } from '../../../ports/snapshot.js'
import { SILENT_MS } from '../../../supervisor/liveness-sites.js'
import { reviewExecutorBusOnFakeStore, ReviewWorkerOnFakeStore } from '../../bus/bus-fake.js'
import { cardBody, sha } from '../../bus/github-fake.js'
import { BUS_CONTRACT, cardTransitionsOnTheFake, eventsOf, liveBench } from '../../bus/merge-bench.js'
import { reviewReaderOnTheFake, reviewReadingsOnTheFake } from '../../bus/review-detection.js'

const REVIEW_BUS = reviewExecutorBusOnFakeStore(Rejection, BUS_CONTRACT)
const REVIEW = { rejection: Rejection, bus: REVIEW_BUS, executor: ReviewExecutor, cards: cardTransitionsOnTheFake(), pullRequests, requiredCheck: () => requiredCheckOf(readAttachRecord), decisionsOnTheCard, textSha }

const PR = 979
const CARD = 1079
const TOUCHED = 'src/atlas/index.ts'
const FREE = 'src/foo.ts'
const OTHER_FREE = 'src/bar.ts'
const FREE_BUT_NOT_HELD = 'scripts/tests/other/unrelated.test.ts'
const RESERVED = 'eslint.config.mjs'
const DEFECT = `${TOUCHED}:12 drops the second row`
const OTHER_DEFECT = `${TOUCHED}:40 opens the page before the engram is written`
const DEFECT_IN_FREE = `${FREE}:3 swallows the error`
const OTHER_DEFECT_IN_FREE = `${FREE}:8 returns before the write`
const FREE_FILE_MUTATION = `${FREE}:9 flipping the comparison survives the suite`
const ADVICE = 'the pull request description names no count line'
const RULES_VERSION_ON_THE_BUS = 5

const outsideFinding = (file: string): string => `${file} lies outside the touches of the card`
const markOf = (file: string): OutsideTouchMark => ({ finding: outsideFinding(file), path: file })

const benches: MergeBench[] = []

afterEach(() => {
  for (const bench of benches.splice(0))
    bench.close()
})

function openedBench(): MergeBench {
  const bench = liveBench()
  benches.push(bench)
  return bench
}

function admit(bench: MergeBench): void {
  const text = parkingFileText({ card: `#${CARD} a-card [implement/construct/S/cheap/auto] · depends — · blocks —`, branch: `feat/card-${CARD}`, touches: [TOUCHED], continue: 'stop', who: 'shift', body: 'Make it right.' })
  const parsed = parseParkingFile(`${CARD}.md`, text)
  if (parsed.kind === 'refused')
    throw new Error(parsed.reason)
  appendCardEvent(BUS_CONTRACT, bench.db, 'worker:intake:test', admittedRecord({ id: CARD, file: `${CARD}.md`, line: parsed.parked.task.card.line, who: parsed.parked.who, unclear: [], corrections: [], seam: [], risk: [], slices: [], text }, 'auto', bench.clock.now()))
  bench.tick()
}

interface Round {
  review: Pick<Review, 'findings'> & Partial<Review>
  outside?: string[]
  head?: string
  bodyNote?: string
  cardDiff?: (head: string) => string
}

class ReviewedCard {
  private readonly bench = openedBench()

  constructor() {
    admit(this.bench)
  }

  async round({ review, outside = [], head = sha('c'), bodyNote = '', cardDiff = () => 'one card diff' }: Round): Promise<Record<string, unknown>> {
    const { bench } = this
    const files = [TOUCHED, ...outside]
    const plan: ReviewPlanner = (lease, earlier) => planReview(lease, earlier, {
      base: () => sha('b'),
      changed: () => files,
      predict: () => ({ prediction: classify(files.map(file => ({ path: file, status: 'M' as const, additions: 1, deletions: 0 }))), files, added: [] }),
      scope: () => ({ touches: [TOUCHED], creates: [], runs: [] }),
    })
    const worker = new ReviewWorkerOnFakeStore(REVIEW, {
      silentMs: SILENT_MS,
      isolation: () => ({ level: 'full', mechanism: 'claude-code-sandbox', gaps: [] }),
      db: bench.db,
      gitHub: bench.gitHub.client,
      publish: bench.gitHub.publish,
      reviewer: async () => ({ verdict: 'changes', session: 'reviewer-1', ...review }),
      plan,
      clock: bench.clock.now,
      session: 'worker-1',
      tail: { file: () => null },
      recut: { recut: () => ({ kind: 'parked', pr: PR, card: CARD }) },
      cardDiff,
      dripSources: { changed: () => files, files: () => files },
      reach: () => ({ added: [], files: () => [], read: () => null }),
    })
    bench.gitHub.open({ number: PR, head, ref: `feat/card-${CARD}`, body: `${cardBody(PR)}\n${bodyNote}` })
    bench.tick()
    expect(await worker.step()).toMatchObject({ kind: 'recorded' })
    bench.tick()
    return eventsOf(bench.db, REVIEW_RECORDED).at(-1)!
  }

  widened(): string[] {
    return reviewReadingsOnTheFake(this.bench.db).widenedOnTheLatestAdmission(CARD)
  }
}

describe('the paths a review widens', () => {
  it('M1 a held file that only a marked finding names is widened beside the marked one', async () => {
    const card = new ReviewedCard()
    const finding = `${FREE} lies outside the touches of the card, as ${OTHER_FREE} does`
    expect(await card.round({ outside: [FREE, OTHER_FREE], review: { findings: [finding], outsideTouches: [{ finding, path: FREE }] } })).toMatchObject({ verdict: 'pass', findings: [finding] })
    expect(card.widened()).toEqual([FREE, OTHER_FREE])
  })

  it('M2 a surviving mutation reported with spaces around it does not hold back the file it names', async () => {
    const card = new ReviewedCard()
    expect(await card.round({ outside: [FREE], review: { findings: [` ${FREE_FILE_MUTATION} `], survivingMutations: [FREE_FILE_MUTATION] } })).toMatchObject({ verdict: 'pass' })
    expect(card.widened()).toEqual([FREE])
  })

  it('M5 an accepted mark widens a path the plan does not hold', async () => {
    const card = new ReviewedCard()
    expect(await card.round({ outside: [FREE_BUT_NOT_HELD], review: { findings: [outsideFinding(FREE_BUT_NOT_HELD)], outsideTouches: [markOf(FREE_BUT_NOT_HELD)] } })).toMatchObject({ verdict: 'pass' })
    expect(card.widened()).toEqual([FREE_BUT_NOT_HELD])
  })

  it('M6 a file is not widened when the reviewer still names it in a finding the verdict leaves out as closed', async () => {
    const card = new ReviewedCard()
    await card.round({ outside: [FREE], bodyNote: 'first', review: { findings: [DEFECT_IN_FREE] } })
    await card.round({ outside: [FREE], bodyNote: 'second', review: { findings: [OTHER_DEFECT_IN_FREE] } })
    expect(await card.round({ outside: [FREE], bodyNote: 'third', review: { findings: [DEFECT_IN_FREE] } })).toMatchObject({ verdict: 'pass', findings: [] })
    expect(card.widened()).toEqual([])
  })
})

describe('the verdict an earlier verdict leaves', () => {
  it('M3 changes are not carried over a reading that passes on a mark and advice', async () => {
    const card = new ReviewedCard()
    const review = { findings: [ADVICE, outsideFinding(FREE)], advice: [ADVICE] }
    expect(await card.round({ outside: [FREE], review })).toMatchObject({ verdict: 'changes' })
    expect(await card.round({ outside: [FREE], head: sha('d'), review: { ...review, outsideTouches: [markOf(FREE)] } })).toMatchObject({ verdict: 'pass', findings: review.findings })
  })

  it('M4 changes are carried over a reading that passes with no mark', async () => {
    const card = new ReviewedCard()
    expect(await card.round({ review: { findings: [DEFECT] } })).toMatchObject({ verdict: 'changes' })
    expect(await card.round({ head: sha('d'), review: { verdict: 'pass', findings: [DEFECT] } })).toMatchObject({ verdict: 'changes', findings: [DEFECT], merge_only_since: sha('c') })
  })

  it('M7 changes are carried over a reading that passes on a mark the bus refused', async () => {
    const card = new ReviewedCard()
    const findings = [outsideFinding(RESERVED)]
    expect(await card.round({ outside: [RESERVED], review: { findings } })).toMatchObject({ verdict: 'changes' })
    expect(await card.round({ outside: [RESERVED], head: sha('d'), review: { verdict: 'pass', findings, outsideTouches: [markOf(RESERVED)] } })).toMatchObject({ verdict: 'changes', findings })
  })

  it('M8 a verdict is recorded under version 5 of the review rules', async () => {
    expect(await new ReviewedCard().round({ review: { verdict: 'pass', findings: [] } })).toMatchObject({ verdict: 'pass', rules_version: RULES_VERSION_ON_THE_BUS })
  })

  it('M9 the verdict carried is the newest earlier one, so an older pass on the same findings lifts nothing', async () => {
    const card = new ReviewedCard()
    expect(await card.round({ review: { verdict: 'pass', findings: [ADVICE] } })).toMatchObject({ verdict: 'pass' })
    expect(await card.round({ head: sha('d'), review: { findings: [DEFECT] } })).toMatchObject({ verdict: 'changes' })
    expect(await card.round({ head: sha('e'), review: { findings: [ADVICE] } })).toMatchObject({ verdict: 'changes', findings: [DEFECT, ADVICE] })
  })

  it('M11 a finding closed on earlier heads counts again on a new head', async () => {
    const card = new ReviewedCard()
    const cardDiff = (head: string): string => `the card diff at ${head}`
    await card.round({ cardDiff, review: { findings: [DEFECT] } })
    await card.round({ cardDiff, head: sha('d'), review: { findings: [OTHER_DEFECT] } })
    expect(await card.round({ cardDiff, head: sha('e'), review: { findings: [DEFECT] } })).toMatchObject({ verdict: 'changes', findings: [DEFECT] })
  })
})

describe('the alarm for a review tree that is left', () => {
  it('M10 stands in the journal of the bus, not among the legacy events', () => {
    const { db, clock } = openedBench()
    const reviews = reviewReadingsOnTheFake(db)
    recordLeftovers(reviews, 'worker:review:worker-1', clock.now().toISOString(), [{ path: '/trees/left', left: 'the tree is locked' }])
    expect(REVIEW_BUS.events(db, { types: [BOARD_ALARM], legacy: false }).map(event => event.data)).toEqual([{ reason: reviews.treeLeft, path: '/trees/left', detail: 'the tree is locked' }])
  })
})

describe('the sources of the review depth', () => {
  const WITNESS = { id: 'W1', run: 'pnpm exec vitest run a.test.ts', test: 'lists the processes [needs ps]' }
  const CARD_TEXT = `witnesses: ${JSON.stringify([WITNESS])}`
  const lease = { taskKey: 'review:1', queue: 'review' as const, cardId: CARD, pr: PR, head: sha('c'), leaseGen: 1, actor: 'worker:review:w' }
  const greenEverywhere = { witnessGreenOnHead: () => true }

  it('M12 the only witness of a card is proven when it is green on the head', () => {
    expect(provenWitnesses(greenEverywhere, lease, CARD_TEXT, () => null)).toEqual([WITNESS])
  })

  it('M13 a lease with no head proves no witness, whatever the bus says of the witness', () => {
    expect(provenWitnesses(greenEverywhere, { ...lease, head: null }, CARD_TEXT, () => null)).toEqual([])
  })

  it('M14 the geometry witness is not green when there is no bus to read', () => {
    const noBus = path.join(import.meta.dirname, 'no-such-bus.db')
    expect(busVisualSources(reviewReaderOnTheFake(noBus), () => '/tree', '/repo', () => CARD_TEXT).geometryGreen(lease)).toBe(false)
  })
})

describe('the question at the round limit', () => {
  it('M15 names the first finding without the spaces around it', () => {
    const { why } = roundLimitQuestion({ cardId: CARD, pr: PR, head: sha('c'), line: 'the limit is reached', blocking: [` ${DEFECT}\n`], repeats: false, offersACut: false })
    expect(why).toBe(`The findings of the review block the merge and offer no cut; 1 open, the first: ${DEFECT}`)
  })
})
