import type { BusEventDraft } from '../../core/ports/bus-contract.js'
import type { CardBodyPort } from '../../core/repositories/card-body-repository.js'
import type { CardReadingsPort } from '../../core/repositories/card-readings-repository.js'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, describe, expect, it } from 'vitest'
import { textSha } from '../../../src/card/text-sha.js'
import { CARD_ADMITTED, CARD_DROPPED, WITNESS_FIELDS_BACKFILLED, WITNESS_RECORDED } from '../../core/events/events.js'
import { Rejection } from '../../core/events/stored-event.js'
import { cardBodiesOn, cardBodyRepositoryOf } from '../../core/repositories/card-body-repository.js'
import { cardReadingsAt } from '../../core/repositories/card-readings-repository.js'
import { BusFakeStore, busOnFakeStore } from '../bus/bus-fake.js'
import { BUS_CONTRACT, projectionsOnTheFake } from '../bus/merge-bench.js'

const { appendEvent, openBus, reduce } = busOnFakeStore(DatabaseSync, Rejection)

const TS = '2026-12-25T09:00:00.000Z'
const [FIRST, SECOND, DROPPED, NO_CARD] = [5, 7, 9, 11] as const
const PR = 70
const HEAD = 'a'.repeat(40)
const OLD_HEAD = 'b'.repeat(40)
const PORT: CardBodyPort = {
  appendEvent,
  latest: BUS_CONTRACT.latest,
  ofPr: (db, pr, query) => new BusFakeStore(db, Rejection).events({ ...query, pr }),
}
const CHAIN: CardReadingsPort['chain'] = { ...PORT, byId: BUS_CONTRACT.byId, ofCard: BUS_CONTRACT.ofCard }
const opened: DatabaseSync[] = []
const roots: string[] = []

afterEach(() => {
  for (const db of opened.splice(0).filter(each => each.isOpen))
    db.close()
  for (const root of roots.splice(0))
    rmSync(root, { recursive: true, force: true })
})

function newBus(): { file: string, db: DatabaseSync } {
  const root = mkdtempSync(path.join(tmpdir(), 'card-body-repository-'))
  roots.push(root)
  const file = path.join(root, 'bus.db')
  const db = openBus(file)
  opened.push(db)
  return { file, db }
}

function cardText(id: number, depends: string, prose: string): string {
  return `card: #${id} card-${id} [implement/ghosts/S/cheap/owner] · depends ${depends} · blocks —\nbranch: feat/${id}\ntouches: scripts/${id}/**\nwho: shift\n\n${prose}\n`
}

function put(db: DatabaseSync, type: string, dedupeKey: string, fields: Partial<BusEventDraft>): void {
  appendEvent(db, { ts: TS, type, actor: 'worker:intake:test', cardId: null, pr: null, head: null, dedupeKey, payload: {}, legacy: false, ...fields })
}

function admit(db: DatabaseSync, id: number, text: string): void {
  put(db, CARD_ADMITTED, `${CARD_ADMITTED}:${id}:${textSha(text)}`, { cardId: id, payload: { lane: 'lane-1', text, textSha: textSha(text) } })
  reduce(db, 'pending', projectionsOnTheFake())
}

describe('the card body repository', () => {
  it('the card body repository answers the latest body of a card without handing out the connection', () => {
    const { db } = newBus()
    const [before, after] = [cardText(FIRST, '—', 'before'), cardText(FIRST, '—', 'after')]
    admit(db, FIRST, before)
    const repository = cardBodyRepositoryOf(db, PORT)
    const admission = repository.currentBodyOf(FIRST)!.admissionEventId
    admit(db, FIRST, after)

    expect(repository.textOf(FIRST)).toBe(after)
    expect(repository.currentBodyOf(FIRST)).toEqual({ admissionEventId: expect.any(Number), text: after, textSha: textSha(after), lane: 'lane-1', state: 'queued' })
    expect(repository.currentBodyOf(FIRST)!.admissionEventId).toBeGreaterThan(admission)
    expect([repository.textOf(NO_CARD), repository.currentBodyOf(NO_CARD)]).toEqual([null, null])
    expect(Object.values(repository).filter(value => typeof value !== 'function')).toEqual([])
  })

  it('every body is answered in the order of the cards, and only a card neither closed nor dropped has its depends read', () => {
    const { db } = newBus()
    for (const [id, depends] of [[DROPPED, '—'], [SECOND, `#${FIRST}`], [FIRST, '—']] as const)
      admit(db, id, cardText(id, depends, 'do'))
    put(db, CARD_DROPPED, `${CARD_DROPPED}:${DROPPED}`, { cardId: DROPPED, payload: { lane: 'dropped' } })
    reduce(db, 'pending', projectionsOnTheFake())
    const repository = cardBodyRepositoryOf(db, PORT)

    expect(repository.texts()).toEqual([[FIRST, '—'], [SECOND, `#${FIRST}`], [DROPPED, '—']].map(([id, depends]) => ({ card: id, text: cardText(id as number, depends as string, 'do') })))
    expect([...repository.parkedDepends()]).toEqual([[FIRST, []], [SECOND, [FIRST]]])
  })

  it('the witnesses of a head are the ones recorded on that pull request and that head', () => {
    const { db } = newBus()
    put(db, WITNESS_RECORDED, 'old head', { cardId: FIRST, pr: PR, head: OLD_HEAD, payload: { verdict: 'red' } })
    put(db, WITNESS_RECORDED, 'this head', { cardId: FIRST, pr: PR, head: HEAD, payload: { verdict: 'green' } })
    put(db, WITNESS_RECORDED, 'another pull request', { cardId: SECOND, pr: PR + 1, head: HEAD, payload: { verdict: 'red' } })
    expect(cardBodyRepositoryOf(db, PORT).witnessesOn(PR, HEAD).map(row => [row.dedupe_key, row.data?.verdict])).toEqual([['this head', 'green']])
  })

  it('the backfill of the witness fields is answered once it is appended', () => {
    const { db } = newBus()
    const repository = cardBodyRepositoryOf(db, PORT)
    const payload = { cards: {}, unparsed: [] }
    expect(repository.witnessFieldsBackfill()).toBeNull()
    expect(repository.append({ ts: TS, type: WITNESS_FIELDS_BACKFILLED, actor: 'worker:witness-backfill:test', cardId: null, pr: null, head: null, dedupeKey: WITNESS_FIELDS_BACKFILLED, payload, legacy: false })).toBe(true)
    expect(repository.witnessFieldsBackfill()).toEqual(payload)
  })

  it('the bodies on a bus port are read through the port, and an absent bus answers the absent value', () => {
    const { db } = newBus()
    admit(db, FIRST, cardText(FIRST, '—', 'do'))
    expect(cardBodiesOn((_absent, read) => read(db))<string | null>(null, bodies => bodies.textOf(FIRST))).toBe(cardText(FIRST, '—', 'do'))
    expect(cardBodiesOn(absent => absent)<string | null>('absent', bodies => bodies.textOf(FIRST))).toBe('absent')
  })

  it('the readings of the card command open the bus once, close it after the read, and answer nothing for a file that is not there or holds no bodies', () => {
    const { file, db } = newBus()
    admit(db, FIRST, cardText(FIRST, '—', 'do'))
    const connections: DatabaseSync[] = []
    const openRecorded = (open: () => DatabaseSync): DatabaseSync => {
      const connection = open()
      connections.push(connection)
      return connection
    }
    const port: CardReadingsPort = { openReadOnly: busPath => openRecorded(() => BUS_CONTRACT.openReadOnly(busPath)), chain: CHAIN, cardReads: () => ({ lastHeartbeat: () => null }) }

    expect(cardReadingsAt(port)(file, null, card => [card.currentBodyOf(FIRST)?.text, card.lastHeartbeat(FIRST), card.pullRequestsOf(FIRST), card.chain.admittedText(FIRST)?.text] as unknown)).toEqual([cardText(FIRST, '—', 'do'), null, [], cardText(FIRST, '—', 'do')])
    expect(() => cardReadingsAt(port)(file, null, () => {
      throw new Error('the reader fails')
    })).toThrow('the reader fails')
    expect(cardReadingsAt(port)(`${file}.absent`, 'absent', () => 'read')).toBe('absent')
    expect(connections.map(connection => connection.isOpen)).toEqual([false, false])
    expect(cardReadingsAt({ ...port, openReadOnly: () => openRecorded(() => new DatabaseSync(':memory:')) })(file, 'absent', () => 'read')).toBe('absent')
    expect(connections.at(-1)!.isOpen).toBe(false)
  })
})
