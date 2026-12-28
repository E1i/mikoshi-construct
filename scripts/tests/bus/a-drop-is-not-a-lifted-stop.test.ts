import type { MergeBench } from './merge-bench.js'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, describe, expect, it } from 'vitest'
import { CARD_ADMITTED, CARD_CLOSED, CARD_DROPPED, CARD_STOPPED, PR_CLOSED, PR_OBSERVED } from '../../core/events/events.js'
import { Rejection } from '../../core/events/stored-event.js'
import { stoppedCardQuestion } from '../../core/ports/bus-questions.js'
import { LIFTED_ADMISSION } from '../../supervisor/derive-queues.js'
import { busOnFakeStore, LAUNCH_STOP_WITH_NO_PULL_REQUEST, windowRequestBusOnFakeStore } from './bus-fake.js'
import { BUS_CONTRACT, cardBusOnTheFake, eventsOf, LAUNCH_BUS, mergeBench } from './merge-bench.js'

const { closeOwnerWait } = windowRequestBusOnFakeStore(Rejection, { contract: BUS_CONTRACT, cardBusOf: cardBusOnTheFake, launch: LAUNCH_BUS }).ownerWaits
const openOwnerWait = LAUNCH_BUS.ownerWait
const { appendEvent } = busOnFakeStore(DatabaseSync, Rejection)

const CARD = 1886
const PR = 1586

const benches: MergeBench[] = []

afterEach(() => {
  for (const made of benches.splice(0))
    made.close()
})

function at(made: MergeBench): string {
  return made.clock.now().toISOString()
}

function stoppedOnAQuestionThatIsAsked(): { made: MergeBench, wait: string } {
  const made = mergeBench()
  benches.push(made)
  appendEvent(made.db, { ts: at(made), type: CARD_ADMITTED, actor: 'worker:intake:window', cardId: CARD, pr: null, head: null, dedupeKey: `${CARD_ADMITTED}:${CARD}`, payload: { lane: 'lane-a', decision: 'auto', contour: 'cheap', depends: [], admission: `admission-${CARD}` }, legacy: false })
  appendEvent(made.db, { ts: at(made), type: CARD_STOPPED, actor: 'worker:launch:launch-1', cardId: CARD, pr: null, head: null, dedupeKey: `${LAUNCH_STOP_WITH_NO_PULL_REQUEST}${CARD}`, payload: { reason: 'question.agent', detail: `card #${CARD} asks`, widen: [] }, legacy: false })
  const wait = openOwnerWait(made.db, at(made), 'worker:launch:launch-1', { need: 'decision', question: stoppedCardQuestion(CARD, `card #${CARD} asks`), command: `pnpm decide ${CARD}`, card: CARD })
  made.tick()
  return { made, wait }
}

function admissions(made: MergeBench): unknown[] {
  return eventsOf(made.db, CARD_ADMITTED).map(payload => payload.admission)
}

describe('a card that ended after its question stop is not re-admitted as lifted', () => {
  it('a card dropped after a question stop gets no lifted card.admitted when the drop closes its wait', () => {
    const { made } = stoppedOnAQuestionThatIsAsked()
    appendEvent(made.db, { ts: at(made), type: CARD_DROPPED, actor: 'worker:intake:window', cardId: CARD, pr: null, head: null, dedupeKey: `${CARD_DROPPED}:${CARD}`, payload: { lane: 'dropped', reason: 'superseded' }, legacy: false })
    made.tick()
    made.tick()

    expect(admissions(made)).toEqual([`admission-${CARD}`])
  })

  it('a card closed after a question stop gets no lifted card.admitted', () => {
    const { made } = stoppedOnAQuestionThatIsAsked()
    appendEvent(made.db, { ts: at(made), type: CARD_CLOSED, actor: 'worker:close:s1', cardId: CARD, pr: null, head: null, dedupeKey: `${CARD_CLOSED}:${CARD}`, payload: { verification: 'measurement', report: 'report.md' }, legacy: false })
    made.tick()
    made.tick()

    expect(admissions(made)).toEqual([`admission-${CARD}`])
  })

  it('a card merged after a question stop gets no lifted card.admitted when its question closes', () => {
    const { made, wait } = stoppedOnAQuestionThatIsAsked()
    const head = 'a'.repeat(40)
    appendEvent(made.db, { ts: at(made), type: PR_OBSERVED, actor: 'netwatch', cardId: CARD, pr: PR, head, dedupeKey: `${PR_OBSERVED}:${PR}:${head}`, payload: { card_id: CARD, base: 'main', head, mergeable: 'clean', ci: 'green', auto_merge: false, draft: false }, legacy: false })
    appendEvent(made.db, { ts: at(made), type: PR_CLOSED, actor: 'netwatch', cardId: CARD, pr: PR, head, dedupeKey: `${PR_CLOSED}:${PR}`, payload: { merged: true }, legacy: false })
    closeOwnerWait(made.db, at(made), 'owner', wait, 'go on', 1)
    made.tick()
    made.tick()

    expect(admissions(made)).toEqual([`admission-${CARD}`])
  })

  it('the positive control: closing the question of a card still in work lifts it', () => {
    const { made, wait } = stoppedOnAQuestionThatIsAsked()
    const stop = (made.db.prepare(`SELECT max(id) AS id FROM events WHERE type = '${CARD_STOPPED}'`).get() as { id: number }).id
    closeOwnerWait(made.db, at(made), 'owner', wait, 'go on', 1)
    made.tick()
    made.tick()

    expect(admissions(made)).toContain(`${LIFTED_ADMISSION}:${stop}`)
  })
})
