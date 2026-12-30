/* eslint-disable test/prefer-lowercase-title -- card #3609 asks each title to be the id of its mutation */
import type { RuleEvent, WitnessRecordRules } from '../../core/decisions/rule-reads.js'
import { expect, it } from 'vitest'
import { CARD_ADMITTED } from '../../core/events/events.js'
import { closeWitnessDenial, witnessRunAsk } from '../../policy/witness-denial.js'

const NOW = '2026-12-30T10:00:00Z'
const [CARD, PR] = [7, 70]
const [HEAD, BASE] = ['a'.repeat(40), 'b'.repeat(40)]

function admittedCardMergedWith(merge: Record<string, unknown> | null): WitnessRecordRules {
  const admission: RuleEvent = { id: 1, ts: NOW, type: CARD_ADMITTED, card_id: CARD, head: null, data: { bodySha: 'whole', text: 'Witnesses:\n- `run it`' } }
  return {
    ofCard: (_cardId, { types }) => [admission].filter(({ type }) => types.includes(type)),
    mergeRecordOf: () => merge,
  }
}

function dedupeKeyOn(base: string | null): string | null | undefined {
  return witnessRunAsk(NOW, CARD, PR, { head: HEAD, base, detail: 'no record', unrun: true })?.dedupeKey
}

it('Ma1e2568b4466040205b53cb01e8e7df6a588111ecb21efad57f2fdf496ac9d63', () => {
  const mergedWithoutAWitnessBase = admittedCardMergedWith({})
  expect(closeWitnessDenial(mergedWithoutAWitnessBase, CARD, PR, HEAD)).toBeNull()
  expect(closeWitnessDenial(mergedWithoutAWitnessBase, CARD, PR, HEAD, true)).not.toBeNull()
})

it('Mc7b57bec9cb8a8d8e6aac1ef2f9f93c1077a7b895837518af81f488ffb14ac99', () => {
  expect(dedupeKeyOn(BASE)).toMatch(new RegExp(`:${HEAD}:${BASE}$`))
  expect(dedupeKeyOn(null)).toMatch(new RegExp(`:${HEAD}:any-base$`))
})
