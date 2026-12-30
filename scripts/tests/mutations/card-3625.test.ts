/* eslint-disable test/prefer-lowercase-title -- card #3625 asks each title to be the id of its mutation */
import type { CardBusEvent } from '../../core/card/card-reads.js'
import type { WaitRows } from '../../core/card/card-wait-rows.js'
import type { StoredEvent } from '../../core/events/stored-event.js'
import type { BusContract } from '../../core/ports/bus-contract.js'
import type { TwinTree } from '../../policy/touch-scope.js'
import type { OwnerWaitParts } from '../../supervisor/card-waits.js'
import { DatabaseSync } from 'node:sqlite'
import { expect, it, vi } from 'vitest'
import { cardSessionsIn, payloadObjectOf } from '../../core/card/card-bodies.js'
import { busGlanceOf, stateEventsOfCardsIn } from '../../core/card/card-reads.js'
import { CARD_STARTED, CARD_WAITING, OWNER_WAIT_CLOSED, OWNER_WAIT_OPENED, SESSION_HEARTBEAT, WITNESS_DOWNGRADE } from '../../core/events/events.js'
import { CLOSED_WAIT } from '../../core/events/stored-event.js'
import { GENERATED_FILES } from '../../core/layout/generated-files.js'
import { allowancesOf } from '../../policy/derived-files.js'
import { refusedTwinAnswer } from '../../policy/touch-scope.js'
import { OWNER_WAIT_FOLDS, ownersAuthorityOver } from '../../supervisor/card-waits.js'

const TS = '1970-01-01T00:00:00.000Z'
const LATER = '1970-01-02T00:00:00.000Z'
const CARD = 7
const EVENT = 20
const NO_CONNECTION = {} as DatabaseSync
const NO_SCOPE = { touches: [], creates: [] }
const TWIN = GENERATED_FILES.moduleFiles.path

function event(type: string, payload: unknown = {}): StoredEvent {
  return { id: EVENT, ts: TS, type, card_id: CARD, pr: null, head: null, dedupe_key: `${type}:${EVENT}`, payload: JSON.stringify(payload) }
}

function busHolding(rows: readonly { type: string, data: Record<string, unknown> }[]): BusContract {
  const ofCard = (_db: DatabaseSync, _card: number, { types }: { types: readonly string[] }) => rows.filter(row => types.includes(row.type))
  return { ofCard } as unknown as BusContract
}

function ownerParts(waits: Partial<WaitRows>, eventsOf: OwnerWaitParts['eventsOf'] = () => []): OwnerWaitParts {
  return {
    waits: waits as WaitRows,
    foldDecision: () => {},
    answersOfTheDecisions: () => [],
    closeWaitsOfAnEndedCard: () => {},
    eventsOf,
    latestIdOf: () => null,
    endAfterTheWaitOpened: () => null,
    waitClosedBefore: () => true,
  }
}

function twinTree(reading: TwinTree['reading']) {
  return { drop: vi.fn<TwinTree['drop']>(), reading, write: vi.fn<TwinTree['write']>() }
}

function allowedWithoutACard(cardId: null | undefined): string[] {
  const scopeNamingNoCard = [cardId] as unknown as number[]
  return allowancesOf([{ text: 'gate:bus (1 → 2)', cards: scopeNamingNoCard, owner: true }], cardId)
}

it('M24f134692c2d25fb3633de38ca9b5766cab60d295f6264c87b4c5c39d6b61e2a', () => {
  expect(() => payloadObjectOf(event(CARD_WAITING, ['a list']))).toThrow('payload is not a JSON object')
})

it('M2db4d8734c45b59dd05d1b1ce688dc60bd5e53b9bb1624b51d24f0dd22ed0b79', () => {
  const bus = busHolding([
    { type: CARD_STARTED, data: { session: 'carried' } },
    { type: SESSION_HEARTBEAT, data: { step: 'answer', session: 'stopped-round' } },
  ])

  expect(cardSessionsIn(bus, NO_CONNECTION, CARD)).toEqual(['stopped-round', 'carried'])
})

it('M3a81450ccb044a64319a4ae299da54e5f4fb8b52ade821158edfcaecadda1158', () => {
  const prepare = vi.fn<DatabaseSync['prepare']>(() => ({ all: () => [] }) as unknown as ReturnType<DatabaseSync['prepare']>)

  expect(stateEventsOfCardsIn({ prepare } as unknown as DatabaseSync, [])).toEqual(new Map())
  expect(prepare).not.toHaveBeenCalled()
})

it('M5194542ecc3a85f752bf5ef9268ed79c3a80ea235bbea596cb05041dd3705332', () => {
  const db = new DatabaseSync(':memory:')
  try {
    db.exec(`
      CREATE TABLE events (id INTEGER PRIMARY KEY, ts TEXT, type TEXT, payload TEXT, legacy INTEGER);
      CREATE TABLE owner_waits (id TEXT PRIMARY KEY, state TEXT);
      INSERT INTO events VALUES (1, '${TS}', '${CARD_STARTED}', '{}', 0), (2, '${LATER}', '${CARD_STARTED}', '{}', 1);
    `)

    expect(busGlanceOf(db, (alias, columns, condition) => `SELECT ${columns} FROM events AS ${alias} WHERE ${condition}`)).toEqual({ newest: TS, waits: 0 })
  }
  finally {
    db.close()
  }
})

it('M188033a9d63a8619717ff556879a4a1bce539f171749eff859227b3745213a8d', () => {
  const tree = twinTree(() => ({ current: () => '{}', base: () => '{}', rerun: () => ({ kind: 'failed', why: 'the generator fell' }) }))

  expect(refusedTwinAnswer([TWIN], NO_SCOPE, tree, [])).toMatchObject({ kind: 'window', twins: [TWIN], detail: expect.stringContaining('the generator fell') })
  expect(tree.write).not.toHaveBeenCalled()
})

it('M683df90871f74642783934d048f93eccc8682ff731ca7991fe2402ac5c28a6c5', () => {
  expect(refusedTwinAnswer(['README.md'], NO_SCOPE, twinTree(() => null), [])).toEqual({ kind: 'owner' })
})

it('M3a8f17acf21e6d32f2ddac1959ebd9bc90a5ab33b5bf097a0918b7b9559270c1', () => {
  expect(['eslint.config.mjs', 'docs/cli.md'].map(ownersAuthorityOver)).toEqual([true, false])
})

it('Maaac0e782057e97864c7e0e0bb74728add60bfaf64b08438c28d3bc3a8c05a4b', () => {
  expect(allowedWithoutACard(null)).toEqual([])
})

it('Mc592a5336c97f1b3c358241c409d2bd80bede0af9b6eb35ccdd2fd8f18f751d6', () => {
  expect(allowedWithoutACard(undefined)).toEqual([])
})

it('Mcc962b64b68cb98bb46167b49b51ba738a3bf488f5cbab94d9388626f5e98d4d', () => {
  const key = `${OWNER_WAIT_OPENED}:Q1`
  const eventsOf = vi.fn<OwnerWaitParts['eventsOf']>(() => [{ id: 11 } as CardBusEvent])
  const close = vi.fn<WaitRows['close']>()
  OWNER_WAIT_FOLDS[OWNER_WAIT_CLOSED]!(ownerParts({ stateOf: () => CLOSED_WAIT, close }, eventsOf), event(OWNER_WAIT_CLOSED, { id: 'Q1', answer: 'yes' }))

  expect(eventsOf).toHaveBeenCalledExactlyOnceWith({ types: [OWNER_WAIT_OPENED], keys: [key], limit: 1 })
  expect(close).toHaveBeenCalledExactlyOnceWith('Q1', { answer: 'yes', event: EVENT })
})

it('M4c1540c717dc539388e67f9f7b5fd740cbed7a1c7e971594ce3c6a815385834a', () => {
  const parts = ownerParts({ standingBeside: () => ({ id: 'W5', sameId: false }) })

  expect(() => OWNER_WAIT_FOLDS[CARD_WAITING]!(parts, event(CARD_WAITING, { reason: WITNESS_DOWNGRADE, actions: ['drop W1'] }))).toThrow('W20 is refused: the same reason is already open on card #7 as W5')
})
