import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { expect, it } from 'vitest'
import { registerCardFunctions } from '../../scripts/core/card/card-functions.js'
import { CARD_BLOCKS, ownerQuestionAnsweredOn } from '../../scripts/core/decisions/inbox.js'
import { CARD_WAITING, WITNESS_DOWNGRADE } from '../../scripts/core/events/events.js'
import { Rejection } from '../../scripts/core/events/stored-event.js'
import { BOARD_PAGE_BUS } from '../../scripts/tests/bus/board-on-fake.js'
import { busOnFakeStore, composeBusOnFakeStore } from '../../scripts/tests/bus/bus-fake.js'
import { cardBusOnTheFake, projectionsOnTheFake } from '../../scripts/tests/bus/merge-bench.js'
import { blocksJsonOfLine } from '../../src/card/grammar.js'
import { busReaderAt } from '../../src/commands/board/bus.js'
import { downgradeQuestion } from '../../src/commands/intake/downgrade-answer.js'

const { appendEvent, openBus, reduce } = busOnFakeStore(DatabaseSync, Rejection)
const composeBus = composeBusOnFakeStore({
  cardFunctions: db => registerCardFunctions(db, CARD_BLOCKS, blocksJsonOfLine),
  questionAnswered: (db, stop) => ownerQuestionAnsweredOn(cardBusOnTheFake(db), stop, () => []),
})
const NOW = new Date('2026-10-02T12:00:00.000Z')

it('a wait on a weakened witness shows the question of that witness, and one opened before the questions shows none', () => {
  const root = mkdtempSync(path.join(tmpdir(), 'construct-board-downgrade-'))
  const file = path.join(root, 'bus.db')
  const db = composeBus(openBus(file))
  const questions = ['W1', 'W2'].map(id => downgradeQuestion(1213, { id, old: `old ${id}`, weaker: `new ${id}`, unfit: false }))
  const asks = (card: number, actions: readonly string[], asked: object): void => {
    appendEvent(db, { ts: NOW.toISOString(), type: CARD_WAITING, actor: 'worker:intake:s1', cardId: card, pr: null, head: null, dedupeKey: `${CARD_WAITING}:${card}`, payload: { reason: WITNESS_DOWNGRADE, actions, ...asked }, legacy: false })
  }
  try {
    asks(1213, ['lower W1', 'lower W2'], { questions })
    asks(1214, ['lower W1'], {})
    reduce(db, 'pending', projectionsOnTheFake())
    const reading = busReaderAt(file, () => NOW)(BOARD_PAGE_BUS.board)
    const waits = reading.status === 'read' ? reading.facts.waits : []
    expect(waits.filter(({ card }) => card === 1213).map(({ question }) => question)).toEqual(questions)
    expect(waits.filter(({ card }) => card === 1214)).toEqual([expect.not.objectContaining({ question: expect.anything() })])
  }
  finally {
    db.close()
    rmSync(root, { recursive: true, force: true })
  }
})
