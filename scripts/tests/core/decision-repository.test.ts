import type { DecisionPort, DecisionRepository } from '../../core/repositories/decision-repository.js'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, describe, expect, it } from 'vitest'
import { Rejection } from '../../core/events/stored-event.js'
import { decisionJournalOf, decisionReadsOf, decisionRepositoryOf } from '../../core/repositories/decision-repository.js'
import { BusFakeStore, decisionEventReadsOnFakeStore } from '../bus/bus-fake.js'
import { projectionsOnTheFake } from '../bus/merge-bench.js'

const PORT = decisionEventReadsOnFakeStore(DatabaseSync, Rejection)
const AT = '2026-12-25T10:00:00.000Z'
const UNTIL = '2026-12-26T10:00Z'
const CARD = 3158
const OTHER_CARD = 3159

const opened: BusFakeStore[] = []

afterEach(() => {
  for (const store of opened.splice(0))
    store.db.close()
})

function bench(port: DecisionPort = PORT): { store: BusFakeStore, decisions: DecisionRepository, reduce: () => void } {
  const store = new BusFakeStore(new DatabaseSync(':memory:'), Rejection)
  opened.push(store)
  return { store, decisions: decisionRepositoryOf(store.db, port), reduce: () => void store.reduce('pending', projectionsOnTheFake()) }
}

function eventIdOf(store: BusFakeStore, key: string): number {
  return store.byKey(key)!.id
}

describe('the repository of the decisions', () => {
  it('the decision repository answers the decisions in force without handing out the connection', () => {
    const { store, decisions, reduce } = bench()
    decisions.record({ ts: AT, decisionId: 1, text: 'the first.', cards: [] })
    decisions.record({ ts: AT, decisionId: 2, text: `the second. · until ${UNTIL}`, cards: [CARD], supersedes: [1] })
    reduce()

    expect(decisions.inForce()).toEqual([{ decisionId: 2, text: `the second. · until ${UNTIL}`, cards: [CARD], source: 'owner', until: UNTIL }])
    expect(Object.values(decisions)).not.toContain(store.db)
    expect(Object.values(decisionReadsOf(store.db))).not.toContain(store.db)
  })

  it('the journal of the decisions holds everything but the writes into the table, which only the folds are given', () => {
    const { store, decisions } = bench()
    const journal = Object.keys(decisionJournalOf(store.db, PORT))
    expect(Object.keys(decisions).filter(operation => !journal.includes(operation)).sort()).toEqual(['insert', 'putInForce', 'remove'])
  })

  it('a decision is recorded once under its number', () => {
    const { decisions } = bench()
    expect(decisions.record({ ts: AT, decisionId: 1, text: 'the first.', cards: [] })).toBe(true)
    expect(decisions.record({ ts: AT, decisionId: 1, text: 'the same number.', cards: [] })).toBe(false)
    expect(decisions.recordedByTheOwner().map(event => event.dedupe_key)).toEqual(['decision.recorded:1'])
  })

  it('the event of a decision names what it supersedes only when it supersedes something', () => {
    const { store, decisions } = bench()
    decisions.record({ ts: AT, decisionId: 1, text: 'the first.', cards: [], supersedes: [] })
    decisions.record({ ts: AT, decisionId: 2, text: 'the second.', cards: [CARD], supersedes: [1] })

    const payloadOf = (id: number): unknown => store.events({ types: ['decision.recorded'] }).map(event => event.data).find(data => data?.decision_id === id)
    expect(payloadOf(1)).toEqual({ decision_id: 1, text: 'the first.', scope: [], source: 'owner' })
    expect(payloadOf(2)).toEqual({ decision_id: 2, text: 'the second.', scope: [CARD], source: 'owner', supersedes: [1] })
  })

  it('the release and the standing mark are kept in the event and in the row', () => {
    const { store, decisions, reduce } = bench()
    decisions.record({ ts: AT, decisionId: 1, text: 'for the release.', cards: [], release: 'factory-0.54.0' })
    decisions.record({ ts: AT, decisionId: 2, text: 'a rule.', cards: [], standing: true })
    reduce()

    expect(store.events({ types: ['decision.recorded'] }).map(event => event.data)).toEqual([
      { decision_id: 1, text: 'for the release.', scope: [], source: 'owner', release: 'factory-0.54.0' },
      { decision_id: 2, text: 'a rule.', scope: [], source: 'owner', standing: true },
    ])
    expect(decisions.rows().map(({ release, standing }) => [release, standing])).toEqual([['factory-0.54.0', false], [null, true]])
    expect(decisions.inForce().map(row => row.release)).toEqual(['factory-0.54.0', undefined])
  })

  it('the open and the closed releases are the plans in those states', () => {
    const asked: string[] = []
    const { decisions } = bench({
      ...PORT,
      plansInState: (_db, state) => {
        asked.push(state)
        return [`a plan ${state}`]
      },
    })
    expect([decisions.openReleases(), decisions.closedReleases()]).toEqual([['a plan open'], ['a plan closed']])
    expect(asked).toEqual(['open', 'closed'])
  })

  it('the expiry and the start of the projection are events of the netwatch', () => {
    const { store, decisions, reduce } = bench()
    decisions.record({ ts: AT, decisionId: 1, text: 'the first.', cards: [] })
    expect(decisions.projectedBefore()).toBe(false)
    expect([decisions.startProjecting(AT), decisions.startProjecting(AT)]).toEqual([true, false])
    expect(decisions.projectedBefore()).toBe(true)
    expect([decisions.expire(AT, 1, 'cards'), decisions.expire(AT, 1, 'cards')]).toEqual([true, false])
    reduce()

    const expired = eventIdOf(store, 'decision.expired:1:cards')
    expect(store.byKey('decision.expired:1:cards')!.data).toEqual({ decision_id: 1, reason: 'cards' })
    expect([decisions.expiredNumbers(), decisions.expiredNumbers(expired), decisions.expiredNumbers(expired + 1)]).toEqual([[1], [], [1]])
    expect(decisions.inForce()).toEqual([])
    expect([`decision.expired:1:cards`, 'decisions.projected'].map(key => decisions.actorOf(eventIdOf(store, key)))).toEqual([decisions.netwatch, decisions.netwatch])
  })

  it('a removed decision leaves no row, and its event stays in the journal', () => {
    const { decisions, reduce } = bench()
    decisions.record({ ts: AT, decisionId: 1, text: 'the first.', cards: [] })
    decisions.record({ ts: AT, decisionId: 2, text: 'the second.', cards: [CARD] })
    decisions.record({ ts: AT, decisionId: 3, text: 'the third.', cards: [CARD], supersedes: [1] })
    reduce()
    decisions.remove(2)

    expect(decisions.numbers()).toEqual([3])
    expect([decisions.holds(2), decisions.holds(3)]).toEqual([false, true])
    expect(decisions.rows()).toEqual([{ decisionId: 3, text: 'the third.', cards: [CARD], until: null, release: null, standing: false, source: 'owner', supersedes: [1], ts: AT }])
    expect(decisions.recordedByTheOwner().map(event => event.dedupe_key)).toEqual([1, 2, 3].map(id => `decision.recorded:${id}`))
  })

  it('an entry put in force again replaces the words of its number', () => {
    const { store, decisions, reduce } = bench()
    decisions.record({ ts: AT, decisionId: 1, text: 'the first.', cards: [] })
    reduce()
    decisions.putInForce({ decisionId: 1, text: 'reworded.', cards: [CARD], source: 'a file', eventId: eventIdOf(store, 'decision.recorded:1'), until: UNTIL })

    expect(decisions.inForce()).toEqual([{ decisionId: 1, text: 'reworded.', cards: [CARD], source: 'a file', until: UNTIL }])
  })

  it('a decision is found after an event by its number, by its card and by its own event', () => {
    const { store, decisions, reduce } = bench()
    decisions.record({ ts: AT, decisionId: 1, text: 'about the card.', cards: [CARD] })
    reduce()
    const recorded = eventIdOf(store, 'decision.recorded:1')

    expect([decisions.recordedAfter(1, recorded - 1), decisions.recordedAfter(1, recorded), decisions.recordedAfter(2, recorded - 1)]).toEqual([true, false, false])
    expect([decisions.decidedOnTheCardAfter(recorded - 1, CARD), decisions.decidedOnTheCardAfter(recorded, CARD), decisions.decidedOnTheCardAfter(recorded - 1, OTHER_CARD)]).toEqual([true, false, false])
    expect(decisions.ofEvent(recorded)).toEqual([{ decisionId: 1, text: 'about the card.', scope: `[${CARD}]` }])
    expect(decisions.ofEvent(recorded + 1)).toEqual([])
  })

  it('a decision that left the table still answers for its card from the journal, and a word that is no decision answers nothing', () => {
    const { store, decisions, reduce } = bench()
    store.append({ ts: AT, type: 'decision.recorded', actor: 'owner', cardId: null, pr: null, head: null, dedupeKey: 'decision.recorded:broken', payload: `not json ${OTHER_CARD}`, legacy: false })
    decisions.record({ ts: AT, decisionId: 1, text: `about the card, not #${OTHER_CARD}.`, cards: [CARD] })
    reduce()
    const recorded = eventIdOf(store, 'decision.recorded:1')
    decisions.remove(1)

    expect([decisions.decidedOnTheCardAfter(recorded - 1, CARD), decisions.decidedOnTheCardAfter(recorded, CARD), decisions.decidedOnTheCardAfter(0, OTHER_CARD)]).toEqual([true, false, false])
  })

  it('the port is asked on the connection of the repository', () => {
    const asked: unknown[] = []
    const { store, decisions } = bench({
      ...PORT,
      waitIdsAmong: (db, ids) => {
        asked.push(db)
        return [...ids]
      },
      cardStates: (db, cardIds) => {
        asked.push(db)
        return new Map(cardIds.map(card => [card, 'merged']))
      },
      reducePending: db => void asked.push(db),
    })

    expect(decisions.waitIdsAmong(['Q1'])).toEqual(['Q1'])
    expect(decisions.cardStates([CARD])).toEqual(new Map([[CARD, 'merged']]))
    expect([decisions.cardEnded('merged'), decisions.cardEnded('queued')]).toEqual([true, false])
    decisions.reducePending({ folds: [], incremental: [] })
    expect(asked.map(db => db === store.db)).toEqual([true, true, true])
  })
})
