import type { WitnessRow } from '../../core/repositories/witness-repository.js'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, describe, expect, it } from 'vitest'
import { parkingFileText } from '../../../src/card/parking.js'
import { textSha } from '../../../src/card/text-sha.js'
import { CARD_ADMITTED, CARD_CLOSED, CARD_STARTED, MAIN_ADVANCED, POLICY_DENIED, PR_OBSERVED, WITNESS_RECORDED } from '../../core/events/events.js'
import { Rejection } from '../../core/events/stored-event.js'
import { mergedCards } from '../../core/pr/pr-readings.js'
import { BusFakeStore, registerFakeQueueFunctions } from '../bus/bus-fake.js'
import { projectionsOnTheFake } from '../bus/merge-bench.js'
import { witnessRepositoryOnTheFake } from '../bus/witness-detection.js'

const TS = '2026-12-24T10:00:00.000Z'
const MAIN = 'a'.repeat(40)
const HEAD = 'b'.repeat(40)
const DENIED_HEAD = 'c'.repeat(40)
const OLD_BASE = 'd'.repeat(40)
const NEW_BASE = 'e'.repeat(40)
const [ON_NO_RECORD, ON_A_DENIED_BASE, ON_MAIN, NEVER_STARTED] = [11, 12, 13, 14] as const
const [OPEN_PR, DENIED_PR] = [111, 112] as const
const stores: BusFakeStore[] = []

afterEach(() => {
  for (const { db } of stores.splice(0))
    db.close()
})

type Appended = Pick<Parameters<BusFakeStore['append']>[0], 'type' | 'cardId' | 'pr' | 'head' | 'payload'>

function bodyOf(card: number): string {
  return parkingFileText({ card: `#${card} card-${card} [implement/netwatch/S/cheap/auto] · depends — · blocks —`, branch: `feat/card-${card}`, touches: [`${card}.txt`], continue: 'stop', who: 'shift', body: `Write ${card}.txt.` })
}

function shaOf(card: number): string {
  return textSha(bodyOf(card)).slice(0, 12)
}

function append(store: BusFakeStore, event: Appended): void {
  store.append({ ts: TS, actor: 'policy', dedupeKey: `${event.type}:${store.lastEventId()}`, legacy: false, ...event })
  store.reduce('pending', projectionsOnTheFake())
}

function admitted(store: BusFakeStore, card: number): void {
  append(store, { type: CARD_ADMITTED, cardId: card, pr: null, head: null, payload: { card: `#${card}`, lane: 'lane-1', text: bodyOf(card), textSha: textSha(bodyOf(card)), bodySha: shaOf(card) } })
}

function observed(store: BusFakeStore, card: number, pr: number, head: string): void {
  append(store, { type: PR_OBSERVED, cardId: card, pr, head, payload: { card_id: card, base: 'main', head, mergeable: 'clean', ci: 'green', auto_merge: false, draft: false, body_sha: 'f'.repeat(64) } })
}

function recorded(store: BusFakeStore, card: number, pr: number | null, head: string, base: string): void {
  append(store, { type: WITNESS_RECORDED, cardId: card, pr, head, payload: { head, base, cardBody: shaOf(card), verdict: 'red', detail: 'red' } })
}

function denied(store: BusFakeStore, base: string): void {
  append(store, { type: POLICY_DENIED, cardId: ON_A_DENIED_BASE, pr: DENIED_PR, head: DENIED_HEAD, payload: { command: 'merge', reason: 'witness', base, detail: 'denied' } })
}

function world(): BusFakeStore {
  const store = new BusFakeStore(new DatabaseSync(':memory:'), Rejection)
  stores.push(store)
  registerFakeQueueFunctions(Rejection, store.db, mergedCards)
  for (const card of [ON_NO_RECORD, ON_A_DENIED_BASE, ON_MAIN, NEVER_STARTED])
    admitted(store, card)
  append(store, { type: MAIN_ADVANCED, cardId: null, pr: null, head: null, payload: { sha: MAIN, ci: 'green', paths: [], pathsTruncated: false, touches_mechanics: false } })
  append(store, { type: CARD_STARTED, cardId: ON_MAIN, pr: null, head: null, payload: { session: 'session-13', branch: 'feat/card-13' } })
  observed(store, ON_NO_RECORD, OPEN_PR, HEAD)
  observed(store, ON_A_DENIED_BASE, DENIED_PR, DENIED_HEAD)
  recorded(store, ON_A_DENIED_BASE, DENIED_PR, DENIED_HEAD, OLD_BASE)
  denied(store, NEW_BASE)
  return store
}

function plain(rows: readonly WitnessRow[]): WitnessRow[] {
  return rows.map(row => ({ ...row }))
}

const everyCard = (): boolean => true

describe('the witness repository', () => {
  it('the witness repository reads the candidates on no record, on a denied base and on main', () => {
    const store = world()
    const repository = witnessRepositoryOnTheFake(store.db)

    expect(plain(repository.candidatesOnNoRecord())).toEqual([{ pr: OPEN_PR, card_id: ON_NO_RECORD, head: HEAD, card_body: shaOf(ON_NO_RECORD), witness_base: null }])
    expect(plain(repository.candidatesOnADeniedBase())).toEqual([{ pr: DENIED_PR, card_id: ON_A_DENIED_BASE, head: DENIED_HEAD, card_body: shaOf(ON_A_DENIED_BASE), witness_base: NEW_BASE }])
    expect(plain(repository.candidatesOnMain(everyCard))).toEqual([{ pr: null, card_id: ON_MAIN, head: MAIN, card_body: shaOf(ON_MAIN), witness_base: null, text: bodyOf(ON_MAIN) }])
  })

  it('a row leaves its set once the witness is recorded on it', () => {
    const store = world()
    const repository = witnessRepositoryOnTheFake(store.db)
    recorded(store, ON_NO_RECORD, OPEN_PR, HEAD, OLD_BASE)
    recorded(store, ON_A_DENIED_BASE, DENIED_PR, DENIED_HEAD, NEW_BASE)
    recorded(store, ON_MAIN, null, MAIN, MAIN)

    expect(repository.candidatesOnNoRecord()).toEqual([])
    expect(repository.candidatesOnADeniedBase()).toEqual([])
    expect(repository.candidatesOnMain(everyCard)).toEqual([])
  })

  it('only the latest denial of a head names the base, and a closed card is no candidate on main', () => {
    const store = world()
    const repository = witnessRepositoryOnTheFake(store.db)
    denied(store, OLD_BASE)
    append(store, { type: CARD_CLOSED, cardId: ON_MAIN, pr: null, head: MAIN, payload: { verification: 'run' } })

    expect(repository.candidatesOnADeniedBase()).toEqual([])
    expect(repository.candidatesOnMain(everyCard)).toEqual([])
  })

  it('the caller decides which cards on main are admitted, and sees their text', () => {
    const seen: unknown[] = []
    const refused = witnessRepositoryOnTheFake(world().db).candidatesOnMain((row) => {
      seen.push(row.text)
      return false
    })

    expect(refused).toEqual([])
    expect(seen).toEqual([bodyOf(ON_MAIN)])
  })

  it('opens witness tasks from the rows it read', () => {
    const repository = witnessRepositoryOnTheFake(world().db)

    expect(repository.openWitnesses(TS, repository.candidatesOnADeniedBase())).toEqual([expect.objectContaining({ queue: 'witness', cardId: ON_A_DENIED_BASE, pr: DENIED_PR, head: DENIED_HEAD, cardBody: shaOf(ON_A_DENIED_BASE), base: NEW_BASE })])
  })

  it('answers the events of a query and whether an open pull request stands on a head', () => {
    const repository = witnessRepositoryOnTheFake(world().db)

    expect(repository.events({ types: [POLICY_DENIED], card: ON_A_DENIED_BASE, head: DENIED_HEAD }).map(event => event.data?.base)).toEqual([NEW_BASE])
    expect(repository.anOpenPrOnTheHead(OPEN_PR, HEAD)).toBe(true)
    expect(repository.anOpenPrOnTheHead(OPEN_PR, DENIED_HEAD)).toBe(false)
    expect(repository.allTasks()).toEqual([])
  })
})
