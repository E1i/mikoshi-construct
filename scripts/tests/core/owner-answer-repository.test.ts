import type { OwnerAnswerRepository } from '../../core/repositories/owner-answer-repository.js'
import type { MergeBench } from '../bus/merge-bench.js'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, describe, expect, it } from 'vitest'
import { ownerMoveCommand } from '../../core/owner-commands.js'
import { ownerAnswerRepositoryOf } from '../../core/repositories/owner-answer-repository.js'
import { Rejection } from '../../core/stored-event.js'
import { busOnFakeStore, openOwnerWaitOnFakeStore } from '../bus/bus-fake.js'
import { cardBusOnTheFake, mergeBench, projectionsOnTheFake } from '../bus/merge-bench.js'

const openOwnerWait = openOwnerWaitOnFakeStore(Rejection)
const { reduce } = busOnFakeStore(DatabaseSync, Rejection)
const CARD = 3161
const OTHER_CARD = 3162
const PR = 2645
const AT = '2026-12-25T10:00:00.000Z'
const MERGE_EVENT = 77

const benches: MergeBench[] = []

afterEach(() => {
  for (const bench of benches.splice(0))
    bench.close()
})

function opened(): { bench: MergeBench, repository: OwnerAnswerRepository } {
  const bench = mergeBench()
  benches.push(bench)
  const prs = { mergedAt: (db: DatabaseSync, cardId: number) => db === bench.db && cardId === CARD ? [MERGE_EVENT] : [] }
  return { bench, repository: ownerAnswerRepositoryOf(bench.db, { cardBusOf: cardBusOnTheFake, prs }) }
}

function waitOn(bench: MergeBench, card: number, text: string, command?: string): string {
  const id = openOwnerWait(bench.db, AT, 'policy', { need: command === undefined ? 'decision' : 'command', text, card, pr: PR, ...(command === undefined ? {} : { command }), lift: { on: ['owner-answer'] } })
  reduce(bench.db, 'pending', projectionsOnTheFake())
  return id
}

describe('the repository of the owner answers', () => {
  it('the owner answer repository answers the open waits without handing out the connection', () => {
    const { bench, repository } = opened()
    const first = waitOn(bench, CARD, 'the first question')
    const second = waitOn(bench, CARD, 'the second question')
    waitOn(bench, OTHER_CARD, 'the question of another card')

    expect(repository.openWaitsOfCard(CARD).map(wait => wait.id)).toEqual([first, second])
    expect(repository.openWaitOf(first)).toMatchObject({ id: first, state: 'open', card_id: CARD })
    expect(Object.values(repository)).not.toContain(bench.db)
  })

  it('a closed wait and an unknown wait are no open wait', () => {
    const { bench, repository } = opened()
    const wait = waitOn(bench, CARD, 'the question')
    expect([repository.openWaitOf(wait)?.id, repository.openWaitsOfCard(CARD).length]).toEqual([wait, 1])
    bench.db.prepare(`UPDATE owner_waits SET state = 'closed' WHERE id = ?`).run(wait)

    expect([repository.openWaitOf(wait), repository.openWaitOf('Q999')]).toEqual([null, null])
    expect(repository.openWaitsOfCard(CARD)).toEqual([])
  })

  it('the move a wait asks for is read from the command it was opened with', () => {
    const { bench, repository } = opened()
    const asked = waitOn(bench, CARD, 'the card waits for its stop', ownerMoveCommand('stop', CARD))
    const plain = waitOn(bench, CARD, 'the question')

    expect(repository.askedMoveOf(asked)).toMatchObject({ move: 'stop', request: { kind: 'owner.stop', card: CARD } })
    expect([repository.askedMoveOf(plain), repository.askedMoveOf('Q999')]).toEqual([null, null])
  })

  it('the merges of a card are read through the port on the connection of the repository', () => {
    const { repository } = opened()
    expect([repository.mergedAt(CARD), repository.mergedAt(OTHER_CARD)]).toEqual([[MERGE_EVENT], []])
  })
})
