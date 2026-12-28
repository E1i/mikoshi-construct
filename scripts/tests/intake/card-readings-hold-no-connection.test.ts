import type { BusEventDraft, BusEventRow } from '../../core/ports/bus-contract.js'
import type { CardBodyRepository, CurrentCardBody } from '../../core/repositories/card-body-repository.js'
import type { CardReadings } from '../../core/repositories/card-readings-repository.js'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { textSha } from '../../../src/card/text-sha.js'
import { witnessFieldsLine } from '../../../src/card/witness-fields.js'
import { runCard } from '../../cli/card.js'
import { WITNESS_FIELDS_BACKFILLED, WITNESS_RECORDED } from '../../core/events/events.js'
import { cardContract } from '../../intake/card-contract.js'
import { cardBodiesOf, cardBodyReaderOf, parkedDependsOf } from '../../intake/parking-reads.js'
import { backfillWitnessFields, witnessTableOf } from '../../intake/witness-fields-backfill.js'

const REPO_ROOT = path.resolve(import.meta.dirname, '../../..')
const GIVEN_A_REPOSITORY = ['scripts/intake/card-contract.ts', 'scripts/intake/parking-reads.ts', 'scripts/intake/witness-fields-backfill.ts', 'scripts/cli/card.ts']
const REPOSITORY = 'scripts/core/repositories/card-body-repository.ts'
const SQLITE_MODULE = 'node:sqlite'

const [CARD, PROSE_CARD, REFUSED_CARD, NO_CARD] = [90, 91, 92, 93] as const
const PR = 70
const HEAD = 'a'.repeat(40)
const OLD_HEAD = 'b'.repeat(40)
const NOW = '2026-12-25T09:00:00.000Z'
const BUS = '/construct/bus.db'
const BEAT = { ts: NOW, session: 's1', step: 'launch' } as unknown as CardReadings['lastHeartbeat'] extends (card: number) => infer Beat ? NonNullable<Beat> : never
const FIELD = { id: 'W1', run: 'pnpm exec vitest run tests/a.test.ts', test: null, head: 'pass', base: 'fail', proves: 'a holds' } as const

function admitted(id: number, tail: string): string {
  return `card: #${id} card-${id} [implement/netwatch/S/cheap/auto] · depends #5 · blocks —\nbranch: feat/${id}\ntouches: src/a.ts\ncontinue: stop\nwho: shift\n\nDo the thing.\n\n${tail}\n`
}

const TEXTS = new Map<number, string>([
  [CARD, admitted(CARD, witnessFieldsLine([FIELD]))],
  [PROSE_CARD, admitted(PROSE_CARD, 'Witnesses:\n- `pnpm exec vitest run tests/b.test.ts` exits 0; red on main')],
  [REFUSED_CARD, 'not a card\n'],
])

function bodyOf(cardId: number): CurrentCardBody | null {
  const text = TEXTS.get(cardId)
  return text === undefined ? null : { admissionEventId: 100 + cardId, text, textSha: textSha(text), lane: 'lane-1', state: 'queued' }
}

function witnessRow(id: number, head: string, verdict: string): BusEventRow {
  return { id, ts: NOW, type: WITNESS_RECORDED, actor: 'worker:witness', card_id: CARD, pr: PR, head, dedupe_key: `${id}`, payload: '{}', legacy: false, data: { verdict, detail: `event ${id}` } }
}

function inMemory(witnesses: readonly BusEventRow[] = []): { repository: CardBodyRepository, appended: BusEventDraft[] } {
  const appended: BusEventDraft[] = []
  const repository: CardBodyRepository = {
    currentBodyOf: bodyOf,
    textOf: cardId => TEXTS.get(cardId) ?? null,
    texts: () => [...TEXTS].map(([card, text]) => ({ card, text })),
    parkedDepends: () => new Map([[CARD, [5]]]),
    witnessesOn: (pr, head) => witnesses.filter(row => row.pr === pr && row.head === head),
    witnessFieldsBackfill: () => appended.at(-1)?.payload as Record<string, unknown> | undefined ?? null,
    append: event => appended.push(event) > 0,
  }
  return { repository, appended }
}

describe('the readers of the body of a card are given a repository', () => {
  it('no reader of the body of a card imports node:sqlite', () => {
    const namesSqlite = (file: string): boolean => readFileSync(path.join(REPO_ROOT, file), 'utf8').includes(SQLITE_MODULE)
    expect(namesSqlite(REPOSITORY)).toBe(true)
    expect(GIVEN_A_REPOSITORY.filter(namesSqlite)).toEqual([])
  })

  it('the fields of a card are read through a repository that has no database behind it', () => {
    const { repository } = inMemory()
    const asked: number[] = []
    const read = (cardId: number): ReturnType<typeof cardContract> => cardContract(repository, { lastHeartbeat: card => asked.push(card) > 0 ? BEAT : null }, cardId)

    expect(read(CARD)).toMatchObject({ id: CARD, name: `card-${CARD}`, branch: `feat/${CARD}`, touches: ['src/a.ts'], depends: [5], admissionEventId: 100 + CARD, text: TEXTS.get(CARD), textSha: textSha(TEXTS.get(CARD)!), lane: 'lane-1', state: 'queued', lastHeartbeat: BEAT })
    expect([read(REFUSED_CARD), read(NO_CARD)]).toEqual([null, null])
    expect(asked).toEqual([CARD])
  })

  it('the parking reads ask the repository of the bus file, and answer nothing when there is no file', () => {
    const { repository } = inMemory()
    expect(cardBodyReaderOf((_absent, read) => read(repository))(CARD)).toBe(TEXTS.get(CARD))
    expect(cardBodiesOf((_absent, read) => read(repository)).map(body => body.card)).toEqual([...TEXTS.keys()])
    expect([...parkedDependsOf((_absent, read) => read(repository))]).toEqual([[CARD, [5]]])
    expect([cardBodyReaderOf(absent => absent)(CARD), cardBodiesOf(absent => absent), parkedDependsOf(absent => absent).size]).toEqual([null, [], 0])
  })

  it('the backfill is appended once, under its own type and key', () => {
    const { repository, appended } = inMemory()
    const first = backfillWitnessFields(repository, NOW)
    expect(first.recorded).toBe(true)
    expect(Object.keys(first.backfill.cards)).toEqual([String(PROSE_CARD)])
    expect(backfillWitnessFields(repository, NOW)).toEqual({ recorded: false, backfill: first.backfill })
    expect(appended).toEqual([{ ts: NOW, type: WITNESS_FIELDS_BACKFILLED, actor: 'worker:witness-backfill:by-hand', cardId: null, pr: null, head: null, dedupeKey: WITNESS_FIELDS_BACKFILLED, payload: first.backfill, legacy: false }])
  })

  it('the witness table carries the last witness recorded on the head the pull request has now', () => {
    const { repository } = inMemory([witnessRow(1, HEAD, 'red'), witnessRow(2, HEAD, 'green'), witnessRow(3, OLD_HEAD, 'red')])
    const card = cardContract(repository, { lastHeartbeat: () => null }, CARD)
    expect(witnessTableOf(repository, card, PR, () => HEAD, null)).toEqual({ witnesses: [FIELD], runs: [], record: { verdict: 'green', detail: 'event 2' } })
    expect(witnessTableOf(repository, card, PR, () => null, null)?.record).toBeNull()
    expect(witnessTableOf(repository, card, null, () => HEAD, null)?.record).toBeNull()
    expect(witnessTableOf(repository, null, PR, () => HEAD, null)).toBeNull()
  })

  it('the card command prints a card from readings that have no database behind them', () => {
    const readings: CardReadings = {
      currentBodyOf: bodyOf,
      lastHeartbeat: () => BEAT,
      chain: { admittedText: card => ({ admission: 100 + card, text: TEXTS.get(card)! }), versionsFrom: admission => [admission], mergesOf: (_card, prs) => [...prs], lastVerdict: () => null, lastVerification: () => null },
      pullRequestsOf: () => [PR],
    }
    const out: string[] = []
    const run = (request: Parameters<typeof runCard>[0]): number => runCard(request, { bus: BUS, readings: (busPath, absent, read) => busPath === BUS ? read(readings) : absent, out: text => out.push(text), err: () => {} })

    expect(run({ kind: 'md', card: CARD })).toBe(0)
    expect(out.pop()).toBe(TEXTS.get(CARD))
    expect(run({ kind: 'contract', card: CARD, contract: 'start' })).toBe(0)
    expect(JSON.parse(out.pop()!)).toMatchObject({ id: CARD, lastHeartbeat: BEAT })
    expect(run({ kind: 'chain', card: CARD })).toBe(0)
    expect(JSON.parse(out.pop()!)).toMatchObject({ card: CARD, versions: [100 + CARD] })
    expect(run({ kind: 'md', card: NO_CARD })).toBe(1)
  })
})
