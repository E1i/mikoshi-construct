/* eslint-disable test/prefer-lowercase-title -- card #3407 asks each title to be the id of its mutation */
import type { WaitRows } from '../../core/card/card-wait-rows.js'
import type { StoredEvent } from '../../core/events/stored-event.js'
import type { OwnerWaitParts } from '../../supervisor/card-waits.js'
import { expect, it } from 'vitest'
import { downgradeAskedOn } from '../../../src/card/downgrade-asked.js'
import { ownerPathsOf } from '../../../src/card/owner-paths.js'
import { CARD_WAITING, WITNESS_DOWNGRADE } from '../../core/events/events.js'
import { OWNER_WAIT_FOLDS } from '../../supervisor/card-waits.js'

const CARD = 7
const EVENT = 20
const KINDS_TABLE = ['| kind | paths |', '| --- | --- |', '| lint | `eslint.config.mjs` |', '| flows | `.github/workflows/**` |']
const KINDS_GLOBS = ['eslint.config.mjs', '.github/workflows/**']

function foldADowngradeWhoseActionsAllStand(): void {
  const standingAs: Record<string, string> = { 'W20.1': 'W5.1', 'W20.2': 'W5.2' }
  const waits: Partial<WaitRows> = { standingBeside: ({ id }) => ({ id: standingAs[id]!, sameId: false }) }
  const parts: OwnerWaitParts = {
    waits: waits as WaitRows,
    foldDecision: () => {},
    answersOfTheDecisions: () => [],
    closeWaitsOfAnEndedCard: () => {},
    eventsOf: () => [],
    latestIdOf: () => null,
    endAfterTheWaitOpened: () => null,
    waitClosedBefore: () => false,
  }
  const questions = ['drop W1', 'drop W2'].map((text, at) => ({
    contract: 1,
    id: `${at + 1}`,
    kind: 'dropped-witness',
    card: CARD,
    text,
    paths: [],
    options: [{ label: 'drop', effect: 'the witness goes' }, { label: 'keep', effect: 'the witness stays' }],
    recommended: 1,
    why: 'The witness proves nothing.',
    decision: null,
  }))
  const waiting: StoredEvent = { id: EVENT, ts: '1970-01-01T00:00:00.000Z', type: CARD_WAITING, card_id: CARD, pr: null, head: null, dedupe_key: `${CARD_WAITING}:${EVENT}`, payload: JSON.stringify({ reason: WITNESS_DOWNGRADE, actions: ['drop W1', 'drop W2'], questions }) }
  OWNER_WAIT_FOLDS[CARD_WAITING]!(parts, waiting)
}

function askedBy(data: Record<string, unknown>) {
  return downgradeAskedOn(() => [{ data }], `W${EVENT}`)
}

it('M137aacf1b291c93029ae25d1dadf890718af6e4e381a34b8559c5e474f64c94d', () => {
  expect(foldADowngradeWhoseActionsAllStand).toThrow('the same reason is already open on card #7 as W5.1')
})

it('M7eb271939557089265515174a347b934d8ca4eb62a3b8f6a8aacb7a9b2baac8e', () => {
  expect(foldADowngradeWhoseActionsAllStand).toThrow('W20.1 is refused')
})

it('Mc65245f94a5c7b2b66b5e90c08237a84a5f27e5fefdd8e1313175402a764edc0', () => {
  expect(foldADowngradeWhoseActionsAllStand).toThrow('is refused')
})

it('Mbc9db91d99cae6b4ae3f37dc0747c9836e146c2de1eb6ba613180df4fefc748a', () => {
  expect(askedBy({ reason: 'another reason', actions: ['drop W1'] })).toBeNull()
})

it('M7dc1f7f4b5013cb9545c927499880c53260ddd793d84511dadb2fd653102a419', () => {
  expect(askedBy({ reason: WITNESS_DOWNGRADE })).toEqual({ actions: [], question: null })
})

it('Me1da669f8bc59f341de598f9a11ef297703c57d3d430dddd93b056f65d528bae', () => {
  expect(askedBy({ reason: WITNESS_DOWNGRADE, actions: ['drop W1', 7, null] })).toEqual({ actions: ['drop W1'], question: null })
})

it('M628124e4733e89b477febab74752c8cfe39517a125d6fe6746fd492f92ce8817', () => {
  expect(ownerPathsOf(KINDS_TABLE.map(line => `  ${line}`).join('\n')).globs).toEqual(KINDS_GLOBS)
})

it('M96fd4b3245154a1711d3772ffa7c6d7e209d3ba023d5911124a62032e12fb2a6', () => {
  expect(ownerPathsOf('No header here.\n| lint | `eslint.config.mjs` |').globs).toEqual([])
})

it('Mab5757429e6dbe1a70ef89bbbf28c32b2b2232bc90b7aa480696a63940e51740', () => {
  expect(ownerPathsOf('No header here.\n| R1 | `src/**` |').byRisk).toEqual([])
})

it('M109b9941c23446d8e423e445155fbfa136c3542c2610ae82c27663c941477aa8', () => {
  expect(ownerPathsOf([...KINDS_TABLE, '', 'Prose.'].join('\n')).globs).toEqual(KINDS_GLOBS)
})

it('M7e4507da8b8dae360badb613a0c3090bb40547ef64e1a205adce0c2123dab92d', () => {
  expect(ownerPathsOf(KINDS_TABLE.join('\n')).globs).toEqual(KINDS_GLOBS)
})

it('M8abeefe95452ce5bc094f10bdf6375fe0913574ee9dd1ef4933c77c9372e45a3', () => {
  expect(ownerPathsOf(['| by risk | paths |', '| --- | --- |', '| R1 | `src/**` |'].join('\n')).byRisk).toEqual([{ level: 'R1', globs: ['src/**'] }])
})
