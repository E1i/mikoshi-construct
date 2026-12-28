import type { DatabaseSync as Connection } from 'node:sqlite'
import type { BusEventDraft } from '../../core/ports/bus-contract.js'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, describe, expect, it } from 'vitest'
import { textSha } from '../../../src/card/text-sha.js'
import { BUS_PULSE, CARD_ADMITTED, CARD_VERIFIED, MAIN_ADVANCED, PR_CLOSED, PR_OBSERVED, REVIEW_RECORDED } from '../../core/events/events.js'
import { Rejection } from '../../core/events/stored-event.js'
import { all as pullRequests } from '../../core/pr/pr-readings.js'
import { pullRequestObservationRepositoryOf } from '../../core/repositories/pull-request-observation-repository.js'
import { busOnFakeStore, netWatchBusOnFakeStore } from '../bus/bus-fake.js'
import { projectionsOnTheFake } from '../bus/merge-bench.js'

const { reduce } = busOnFakeStore(DatabaseSync, Rejection)
const BUS = netWatchBusOnFakeStore(DatabaseSync, Rejection, pullRequests)
const CARD = 7
const PR = 40
const OTHER_PR = 41
const HEAD = 'a'.repeat(40)
const MAIN = 'b'.repeat(40)
const TS = '2026-12-25T10:00:00.000Z'
const TEXT = 'card: #7 seven [implement/netwatch/S/cheap/auto] · depends — · blocks —\nbranch: feat/7\ntouches: scripts/7/**\nwho: shift\n\ndo it\n'
const connections: Connection[] = []

afterEach(() => {
  for (const db of connections.splice(0))
    db.close()
})

function opened(): Connection {
  const db = BUS.open(':memory:')
  connections.push(db)
  return db
}

function draft(type: string, key: string, fields: Partial<BusEventDraft> = {}): BusEventDraft {
  return { ts: TS, type, actor: 'netwatch', cardId: null, pr: null, head: null, dedupeKey: key, payload: {}, legacy: false, ...fields }
}

function observed(pr: number, key: string): BusEventDraft {
  return draft(PR_OBSERVED, key, { pr, head: HEAD, payload: { base: 'main', head: HEAD, mergeable: 'clean', ci: 'green', auto_merge: false, draft: false } })
}

function idOf(db: Connection, key: string): number {
  return Number(db.prepare('SELECT id FROM events WHERE dedupe_key = ?').get(key)!.id)
}

function count(db: Connection): number {
  return Number(db.prepare('SELECT count(*) AS n FROM events').get()!.n)
}

describe('the pull request observation repository', () => {
  it('the pull request observation repository answers the last observation without handing out the connection', () => {
    const db = opened()
    const repository = pullRequestObservationRepositoryOf(db, BUS)
    expect(repository.lastObservation(PR)).toBeNull()
    repository.append(observed(PR, 'first'))
    repository.append(observed(PR, 'second'))
    repository.append(observed(OTHER_PR, 'other'))

    expect(repository.lastObservation(PR)).toMatchObject({ id: idOf(db, 'second'), dedupeKey: 'second', event: { head: HEAD } })
    expect(Object.values(repository)).not.toContain(db)
    expect(Object.values(repository).every(member => typeof member === 'function')).toBe(true)
  })

  it('the known open pull requests, the last main and the reopening follow the events', () => {
    const db = opened()
    const repository = pullRequestObservationRepositoryOf(db, BUS)
    expect([repository.knownOpenPrs(), repository.lastMainSha(), repository.reopeningOf(PR)]).toEqual([[], null, null])
    repository.append(observed(PR, 'first'))
    repository.append(observed(OTHER_PR, 'other'))
    repository.append(draft(PR_CLOSED, 'closed', { pr: PR, payload: { merged: false } }))
    repository.append(draft(MAIN_ADVANCED, 'main', { payload: { sha: MAIN, touches_mechanics: false } }))

    expect([repository.knownOpenPrs(), repository.lastMainSha(), repository.reopeningOf(PR)]).toEqual([[OTHER_PR], MAIN, null])
    repository.append(observed(PR, 'reopened'))
    expect([repository.knownOpenPrs(), repository.reopeningOf(PR)]).toEqual([[PR, OTHER_PR], idOf(db, 'reopened')])
  })

  it('the shas not yet released are asked on the connection the repository was bound to', () => {
    const db = opened()
    const asked: Connection[] = []
    const unreleasedMainShas = (on: Connection): string[] => {
      asked.push(on)
      return [MAIN]
    }
    expect(pullRequestObservationRepositoryOf(db, { ...BUS, unreleasedMainShas }).unreleasedMainShas()).toEqual([MAIN])
    expect(asked).toEqual([db])
  })

  it('a snapshot counts only the events it added, and its pulse carries that count', () => {
    const db = opened()
    const repository = pullRequestObservationRepositoryOf(db, BUS)
    repository.append(observed(PR, 'first'))
    const written = repository.appendSnapshot(() => [observed(PR, 'first'), observed(OTHER_PR, 'other')], appended => draft(BUS_PULSE, 'pulse', { payload: { written: appended } }))

    expect(written).toBe(1)
    expect(JSON.parse(String(db.prepare('SELECT payload FROM events WHERE dedupe_key = ?').get('pulse')!.payload))).toEqual({ written: 1 })
  })

  it('a snapshot that fails part way leaves none of its events', () => {
    const db = opened()
    const repository = pullRequestObservationRepositoryOf(db, BUS)
    expect(() => repository.appendSnapshot(() => [observed(PR, 'first')], () => {
      throw new Error('no pulse')
    })).toThrow('no pulse')
    expect(count(db)).toBe(0)
  })

  it('the chain reads answer the admitted text, its versions, the merges, the verdict and the verification of a card', () => {
    const db = opened()
    const repository = pullRequestObservationRepositoryOf(db, BUS)
    expect([repository.admittedText(CARD), repository.lastVerdict(CARD), repository.lastVerification(CARD)]).toEqual([null, null, null])
    const admitted = (key: string, previous: Record<string, unknown>): BusEventDraft => draft(CARD_ADMITTED, key, { cardId: CARD, payload: { card: TEXT.split('\n')[0]!.slice('card: '.length), lane: 'lane-1', depends: [], text: TEXT, textSha: textSha(TEXT), ...previous } })
    repository.append(admitted('first', {}))
    const first = idOf(db, 'first')
    repository.append(admitted('second', { prevAdmissionId: first }))
    const second = idOf(db, 'second')
    reduce(db, 'pending', projectionsOnTheFake())
    repository.append(draft(PR_CLOSED, 'by card', { cardId: CARD, pr: PR, payload: { merged: true } }))
    repository.append(draft(PR_CLOSED, 'by pr', { pr: OTHER_PR, payload: { merged: 1 } }))
    repository.append(draft(PR_CLOSED, 'not merged', { cardId: CARD, pr: PR, payload: { merged: false } }))
    repository.append(draft(REVIEW_RECORDED, 'review', { cardId: CARD, pr: PR, head: HEAD, payload: { verdict: 'pass' } }))
    repository.append(draft(CARD_VERIFIED, 'verified', { cardId: CARD, payload: { verification: 'run' } }))

    expect(repository.admittedText(CARD)).toEqual({ admission: second, text: TEXT })
    expect(repository.versionsFrom(second)).toEqual([second, first])
    expect(repository.mergesOf(CARD, [])).toEqual([idOf(db, 'by card')])
    expect(repository.mergesOf(CARD, [OTHER_PR])).toEqual([idOf(db, 'by card'), idOf(db, 'by pr')])
    expect(repository.lastVerdict(CARD)).toEqual({ event: idOf(db, 'review'), verdict: 'pass' })
    expect(repository.lastVerification(CARD)).toBe(idOf(db, 'verified'))
  })

  it('versions that name each other are read once', () => {
    const db = opened()
    const repository = pullRequestObservationRepositoryOf(db, BUS)
    repository.append(draft(CARD_ADMITTED, 'first', { cardId: CARD, payload: { prevAdmissionId: 2 } }))
    repository.append(draft(CARD_ADMITTED, 'second', { cardId: CARD, payload: { prevAdmissionId: 1 } }))
    expect(repository.versionsFrom(2)).toEqual([2, 1])
  })
})
