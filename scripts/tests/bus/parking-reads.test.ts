import { existsSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, describe, expect, it } from 'vitest'
import { textSha } from '../../../src/card/text-sha.js'
import { CARD_ADMITTED, CARD_DROPPED } from '../../core/events/events.js'
import { Rejection } from '../../core/events/stored-event.js'
import { cardBodiesOn, cardBodyReadsOf } from '../../core/repositories/card-body-repository.js'
import { cardBodiesOf, cardBodyReaderOf, parkedDependsOf } from '../../intake/parking-reads.js'
import { busOnFakeStore, readOnlyPortOnFakeStore } from './bus-fake.js'
import { BUS_CONTRACT, projectionsOnTheFake } from './merge-bench.js'

const busPortAt = readOnlyPortOnFakeStore(existsSync, BUS_CONTRACT.openReadOnly)
const { appendEvent, openBus, reduce } = busOnFakeStore(DatabaseSync, Rejection)

const roots: string[] = []

afterEach(() => {
  for (const root of roots.splice(0))
    rmSync(root, { recursive: true, force: true })
})

function cardText(id: number, depends: number[]): string {
  return `card: #${id} task-${id} [implement/ghosts/S/cheap/owner] · depends ${depends.length === 0 ? '—' : depends.map(each => `#${each}`).join(', ')} · blocks —\nbranch: feat/${id}\ntouches: scripts/${id}/**\nwho: shift\n\ndo ${id}\n`
}

function busWith(cards: { id: number, depends: number[] }[], dropped: number[]): string {
  const root = mkdtempSync(path.join(tmpdir(), 'bus-parking-reads-'))
  roots.push(root)
  const bus = path.join(root, 'bus.db')
  const db = openBus(bus)
  try {
    for (const { id, depends } of cards) {
      const text = cardText(id, depends)
      appendEvent(db, { ts: '2026-10-13T00:00:00.000Z', type: CARD_ADMITTED, actor: 'worker:intake:test', cardId: id, pr: null, head: null, dedupeKey: `${CARD_ADMITTED}:${id}`, payload: { lane: 'lane-1', depends, text, textSha: textSha(text) }, legacy: false })
    }
    for (const id of dropped)
      appendEvent(db, { ts: '2026-10-13T00:01:00.000Z', type: CARD_DROPPED, actor: 'worker:intake:test', cardId: id, pr: null, head: null, dedupeKey: `${CARD_DROPPED}:${id}`, payload: { lane: 'dropped' }, legacy: false })
    reduce(db, 'pending', projectionsOnTheFake())
  }
  finally {
    db.close()
  }
  return bus
}

describe('the parking reads over the bus projection card_bodies', () => {
  it('reads every admitted body and the depends of the cards neither closed nor dropped', () => {
    const bus = busWith([{ id: 5, depends: [] }, { id: 7, depends: [5] }, { id: 9, depends: [] }], [9])
    const db = openBus(bus)
    try {
      expect(cardBodiesOf((_absent, read) => read(cardBodyReadsOf(db))).map(body => body.card)).toEqual([5, 7, 9])
    }
    finally {
      db.close()
    }
    expect(cardBodyReaderOf(cardBodiesOn(busPortAt(bus)))(7)).toBe(cardText(7, [5]))
    expect([...parkedDependsOf(cardBodiesOn(busPortAt(bus)))]).toEqual([[5, []], [7, [5]]])
  })

  it('reads nothing and creates no file when there is no bus', () => {
    const root = mkdtempSync(path.join(tmpdir(), 'bus-parking-reads-'))
    roots.push(root)
    expect(cardBodyReaderOf(cardBodiesOn(busPortAt(path.join(root, 'bus.db'))))(7)).toBeNull()
    expect(parkedDependsOf(cardBodiesOn(busPortAt(path.join(root, 'bus.db')))).size).toBe(0)
  })

  it('the forms over the injected read-only bus port read the admitted bodies and the depends of the open cards', () => {
    const bus = busWith([{ id: 5, depends: [] }, { id: 7, depends: [5] }, { id: 9, depends: [] }], [9])
    const port = cardBodiesOn(busPortAt(bus))
    expect(cardBodyReaderOf(port)(7)).toBe(cardText(7, [5]))
    expect(cardBodyReaderOf(port)(11)).toBeNull()
    expect(cardBodiesOf(port)).toEqual([5, 7, 9].map(id => ({ card: id, text: cardText(id, id === 7 ? [5] : []) })))
    expect([...parkedDependsOf(port)]).toEqual([[5, []], [7, [5]]])
  })

  it('the read-only bus port over no bus answers the absent value and creates no file', () => {
    const root = mkdtempSync(path.join(tmpdir(), 'bus-parking-reads-'))
    roots.push(root)
    const port = cardBodiesOn(busPortAt(path.join(root, 'bus.db')))
    expect(cardBodyReaderOf(port)(7)).toBeNull()
    expect(cardBodiesOf(port)).toEqual([])
    expect(parkedDependsOf(port).size).toBe(0)
    expect(existsSync(path.join(root, 'bus.db'))).toBe(false)
  })

  it('the read-only bus port opens the bus read-only and closes it after each read', () => {
    const bus = busWith([{ id: 5, depends: [] }], [])
    const port = busPortAt(bus)
    let held: DatabaseSync | undefined
    expect(port(null, (db) => {
      held = db
      return db.isOpen
    })).toBe(true)
    expect(held?.isOpen).toBe(false)
    expect(() => port(null, db => db.exec('DELETE FROM card_bodies'))).toThrow(/readonly/i)
    expect(cardBodyReaderOf(cardBodiesOn(port))(5)).toBe(cardText(5, []))
  })
})
