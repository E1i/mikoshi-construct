/* eslint-disable test/prefer-lowercase-title -- card #3569 asks each title to be the id of its mutation */
import type { RuleEvent, WitnessRecordRules } from '../../core/decisions/rule-reads.js'
import type { DropRequests } from '../../policy/decisions-drop.js'
import { expect, it } from 'vitest'
import { USAGE_EXIT } from '../../core/command-registry/owner-commands.js'
import { CARD_ADMITTED } from '../../core/events/events.js'
import { requestDropFromOwnerShell } from '../../policy/decisions-drop.js'
import { cardWitnessesOf, closeWitnessDenial, witnessDenial, witnessSubjectOf } from '../../policy/witness-denial.js'

const NOW = '2026-12-30T10:00:00Z'
const [CARD, PR] = [7, 70]
const [HEAD, BASE] = ['a'.repeat(40), 'b'.repeat(40)]
const FAILS_ON_HEAD_ONLY = 'exits 1 on head, and 0 on base'
const USAGE = 'usage: the decisions to drop'
const ADMITTED = { bodySha: 'whole', text: bodyWith('`run it`') }

function bodyWith(item: string): string {
  return `Witnesses:\n- ${item}`
}

function acceptanceCommandsOf(item: string): string[] {
  return cardWitnessesOf(bodyWith(item)).acceptance.map(({ command }) => command)
}

function invariantCommandsOf(item: string): string[] {
  return cardWitnessesOf(bodyWith(item)).invariants.map(({ command }) => command)
}

function readsOf(newestFirst: RuleEvent['data'][], merge: Record<string, unknown> | null = null): WitnessRecordRules {
  const admissions = newestFirst.map((data, at): RuleEvent => ({ id: newestFirst.length - at, ts: NOW, type: CARD_ADMITTED, card_id: CARD, head: null, data }))
  return {
    ofCard: (_cardId, { types }) => admissions.filter(({ type }) => types.includes(type)),
    mergeRecordOf: () => merge,
  }
}

function dropWithoutAReference(): { code: number, err: string[] } {
  const err: string[] = []
  const requests: DropRequests = {
    queues: [],
    cards: () => ({ cardsWithAState: () => new Map() }),
    openPullRequests: () => [],
    unspentShardRows: () => [],
    cleanUpdatesOf: () => [],
    decisionsInForceAt: () => [],
  }
  const code = requestDropFromOwnerShell(['7'], USAGE, () => {}, requests, new Date(NOW), () => {}, line => err.push(line), () => 0)
  return { code, err }
}

it('M26da3b6d2059074485ce2cfc79cd4878aa513a65e7bcaf4c9d4ed8493703a8dd', () => {
  expect(invariantCommandsOf('` run it ` stays green')).toEqual(['run it'])
})

it('M4a277e6d17ae078af2eb5e0dbcbe8ebf705d0747bc02e3d90f6b91f3a7242266', () => {
  expect(invariantCommandsOf('` ` then `run it` stays green')).toEqual(['run it'])
})

it('M538d842cbe7a8a482761f533b910597f99196a93cd7e14784aef446a2bd6b733', () => {
  const command = `echo ${FAILS_ON_HEAD_ONLY}`
  expect(acceptanceCommandsOf(`\`${command}\` stays green`)).toEqual([])
  expect(invariantCommandsOf(`\`${command}\` stays green`)).toEqual([command])
})

it('M733f7ad413e2f3aa00012e3c0ebe3ce290b0bd61d2ca719a494617b2246fcaba', () => {
  expect(acceptanceCommandsOf(`\`! run it\` ${FAILS_ON_HEAD_ONLY}`)).toEqual(['run it'])
})

it('Mfe037a310bf4f10922ca46f143e937beeb0dc4c5659a2d0bce876378a8292685', () => {
  expect(acceptanceCommandsOf(`\`!  run it\` ${FAILS_ON_HEAD_ONLY}`)).toEqual(['run it'])
})

it('Mbfb374b8df9ff6524ae2ca832d8566be6ecb6f882c8683a9c64d508b873b7d82', () => {
  expect(acceptanceCommandsOf(`\`run one\` and \`run two\` ${FAILS_ON_HEAD_ONLY}`)).toEqual(['! { run one && run two; }'])
})

it('M979ea14941e1c7e37832c86c15e7852278b3baa018c57c63e0264b4facb2b24b', () => {
  expect(cardWitnessesOf(bodyWith('a person reads the page, red on main'))).toEqual({ acceptance: [], invariants: [] })
})

it('Md6ad1debbe72537e5c40921c8b2ae2f98b4d56e048a73a682e003429d2b3af3b', () => {
  expect(acceptanceCommandsOf(`a person reads the page: it ${FAILS_ON_HEAD_ONLY}`)).toEqual([])
})

it('M46a0c94c22182439db8a5047639cdb3c0860a821ba2efc7411e6215bf7674d13', () => {
  const withoutBodySha = { text: bodyWith('`run another`') }
  expect(witnessSubjectOf(readsOf([withoutBodySha, ADMITTED]), CARD)?.cardBody).toBe(ADMITTED.bodySha)
})

it('Ma2adfd9bc92270ccc6ac44fed4811a798250f6a4cafb99a9f043b4def7a33eca', () => {
  const withoutBodySha = { text: bodyWith('`run another`') }
  const subject = witnessSubjectOf(readsOf([withoutBodySha, ADMITTED]), CARD)
  expect(subject?.invariants.map(({ command }) => command)).toEqual(['run it'])
})

it('M04ef36fbd31fb350997288811ae1a2fad2dc3413835dc3288c841224311e52d0', () => {
  const denial = closeWitnessDenial(readsOf([ADMITTED]), CARD, PR, HEAD)
  expect(denial?.detail).toContain(`at head ${HEAD} under card body ${ADMITTED.bodySha}`)
})

it('Mc87c3beffac9c2d816fb5a7340cb54a9a51edc3bf792052279bc9319e13dac59', () => {
  const namesNoHead = { detail: expect.stringContaining('the task names no head'), base: null }
  expect(closeWitnessDenial(readsOf([ADMITTED]), CARD, PR, null)).toEqual(namesNoHead)
  expect(witnessDenial(readsOf([ADMITTED]), CARD, null, BASE)).toEqual(namesNoHead)
})

it('Macbc3e53d4a0f361d2423d25c75a24335d95bf7b566694fd0d0d7bf199885afb', () => {
  const mergeWithoutAWitnessBase = {}
  const denial = closeWitnessDenial(readsOf([ADMITTED], mergeWithoutAWitnessBase), CARD, null, HEAD)
  expect(denial?.detail).toContain(`for card #${CARD} at head ${HEAD}`)
})

it('Mcfad5b66b168fae166cad7b25227c105bbea954c0dcde6026616918316b30caa', () => {
  expect(dropWithoutAReference().code).toBe(USAGE_EXIT)
})

it('M5341b1469e4c1626d3c7a6cac7d2df9e2b5687f46e3da4ed7e9a6aa479845734', () => {
  expect(dropWithoutAReference().err).toEqual([expect.stringContaining(USAGE)])
})
