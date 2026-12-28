import { readFileSync } from 'node:fs'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, describe, expect, it } from 'vitest'
import { cardFolds, cardPrMerged } from '../../core/card/card-automaton.js'
import { foldsOver } from '../../core/card/card-wait-rows.js'
import { CARD_STOPPED, PR_OBSERVED, QUESTION_OWNER } from '../../core/events/events.js'
import { Rejection } from '../../core/events/stored-event.js'
import { prFolds } from '../../core/pr/pr-folds.js'
import { ofPr } from '../../core/pr/pr-readings.js'
import { decisionRepositoryOf } from '../../core/repositories/decision-repository.js'
import { DECISION_FOLDS } from '../../policy/decisions/index.js'
import { isFullSha, prOf } from '../../ports/identifier-shapes.js'
import { BusFakeStore, decisionEventReadsOnFakeStore } from '../bus/bus-fake.js'
import { recordDecision } from '../bus/decisions-on.js'
import { cardBusOnTheFake, projectionsOnTheFake } from '../bus/merge-bench.js'
import { contract } from '../bus/merge-detection.js'

const LINKED_CARD = 7101
const STOPPED_CARD = 7102
const PR = 41
const HEAD = 'a'.repeat(40)
const DECISION = 9101
const COMPOSITION = readFileSync(path.resolve(import.meta.dirname, '../../supervisor/composition.ts'), 'utf8')
const decisionReads = decisionEventReadsOnFakeStore(DatabaseSync, Rejection)
const cardFoldsAlone = cardFolds(contract, { stateOf: (db, pr) => ofPr(db, pr)?.state ?? null })

let opened: BusFakeStore | null = null

afterEach(() => {
  opened?.db.close()
  opened = null
})

function newBus(): BusFakeStore {
  opened = new BusFakeStore(new DatabaseSync(':memory:'), Rejection)
  return opened
}

function observed(bus: BusFakeStore): void {
  bus.append({ ts: '2026-11-19T10:00:00.000Z', type: PR_OBSERVED, actor: 'netwatch', cardId: LINKED_CARD, pr: PR, head: HEAD, dedupeKey: `${PR_OBSERVED}:${PR}:${HEAD}`, payload: { base: 'main', head: HEAD, mergeable: 'clean', ci: 'green', auto_merge: false, draft: false }, legacy: false })
}

function stoppedOnTheOwnerThenDecided(bus: BusFakeStore): void {
  bus.append({ ts: '2026-11-19T10:01:00.000Z', type: CARD_STOPPED, actor: 'worker:launch:launch-1', cardId: STOPPED_CARD, pr: null, head: null, dedupeKey: `${CARD_STOPPED}:${STOPPED_CARD}`, payload: { reason: QUESTION_OWNER, detail: 'may it?' }, legacy: false })
  recordDecision(bus.db, { ts: '2026-11-19T10:02:00.000Z', decisionId: DECISION, text: 'yes, it may', cards: [STOPPED_CARD] }, decisionReads)
}

function cardOf({ db }: BusFakeStore, cardId: number): { state: string | null, pr: number | null } | undefined {
  const row = db.prepare('SELECT state, pr FROM cards WHERE card_id = ?').get(cardId) as { state: string | null, pr: number | null } | undefined
  return row === undefined ? undefined : { ...row }
}

function bodyOf(name: string): string {
  const start = COMPOSITION.indexOf(`export function ${name}(`)
  expect(start, name).toBeGreaterThan(-1)
  return COMPOSITION.slice(start, COMPOSITION.indexOf('\n}\n', start))
}

describe('the card folds are sequenced by the composition, not written by the pr or decisions folds', () => {
  it('prFolds alone leaves the card unlinked on pr.observed', () => {
    const bus = newBus()
    observed(bus)
    const alone = prFolds({ transitions: { prMerged: cardPrMerged }, fields: { isFullSha, prOf }, cardOfBranch: () => null, links: cardBusOnTheFake, closed: () => {} })
    expect(bus.reduce('rebuild', { folds: [alone], incremental: [] })).toEqual({ applied: 1, rejected: 0 })
    expect(bus.db.prepare('SELECT card_id FROM prs WHERE pr = ?').get(PR)).toEqual({ card_id: LINKED_CARD })
    expect(cardOf(bus, LINKED_CARD)).toBeUndefined()
  })

  it('the decision folds alone leaves a QUESTION_OWNER stop unreleased', () => {
    const bus = newBus()
    stoppedOnTheOwnerThenDecided(bus)
    bus.reduce('rebuild', { folds: [cardFoldsAlone, foldsOver(DECISION_FOLDS, db => decisionRepositoryOf(db, decisionReads))], incremental: [] })
    expect(bus.db.prepare('SELECT decision_id FROM decisions').all().map(row => ({ ...row }))).toEqual([{ decision_id: DECISION }])
    expect(cardOf(bus, STOPPED_CARD)?.state).toBe('stopped')
  })

  it('busProjections links the card and releases the stop', () => {
    const bus = newBus()
    observed(bus)
    stoppedOnTheOwnerThenDecided(bus)
    bus.reduce('rebuild', projectionsOnTheFake())
    expect(cardOf(bus, LINKED_CARD)).toEqual({ state: 'in_review', pr: PR })
    expect(cardOf(bus, STOPPED_CARD)?.state).toBe('queued')
  })

  it('the composition sequences the link after the pr folds and the release after the decision folds, and busProjections takes both', () => {
    expect(bodyOf('busPrFolds')).toMatch(/return followedBy\(prFolds\(\{[\s\S]*\}\), busCardLinkFolds\(\)\)/)
    expect(bodyOf('busDecisionFolds')).toContain('return followedBy(decisionFoldsOfTheBus(), busCardReleaseFolds())')
    expect(bodyOf('busProjections')).toMatch(/folds: \[releasingTakeoverOnPush\(busPrFolds\(\),.*busDecisionFolds\(\), busCardFolds\(\)/)
  })
})
