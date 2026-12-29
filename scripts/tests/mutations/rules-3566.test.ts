/* eslint-disable test/prefer-lowercase-title -- card #3566 asks each title to be the id of its mutation */
import type { RoundRules, RuleEvent } from '../../core/decisions/rule-reads.js'
import { expect, it, onTestFinished, vi } from 'vitest'
import { PR_OBSERVED, REVIEW_RECORDED, REVIEW_ROUNDS_SPENT, ROUND_MUTATIONS_PARKED, UPDATE_DONE } from '../../core/events/events.js'
import { PORT_START, portStartsOn } from '../../policy/port-starts.js'
import { policyOf, ROLE_CONTRACTS } from '../../policy/role-contract.js'
import { changesRoundsOf, cleanUpdatesOf, closedByRounds, mergeDecidedPastRoundLimit, REPEAT_FINDINGS } from '../../policy/round-limit-decision.js'

const MENTION = '// outputOf(\'git\', [\'status\'])'
const OPEN_MENTION = '// outputOf(\'git\','
const NOW = '2026-12-30T10:00:00Z'
const PR = 70
const [FIRST, SECOND, THIRD] = ['a', 'b', 'c'].map(digit => digit.repeat(40)) as [string, string, string]

function readingsOfAdded(...added: string[]): { start: string, line: string }[] {
  const hunk = ['@@ -1,1 +1,9 @@', ' import { outputOf } from \'../../ports/child-process.js\'', ...added.map(line => `+${line}`)].join('\n')
  return portStartsOn([hunk], '+').map(({ start, line }) => ({ start, line }))
}

function startKey(...pairedBy: string[]): string {
  return [PORT_START, 'outputOf', ...pairedBy].join('\u0000')
}

const UNREAD = startKey('unread on +')

type Recorded = Pick<RuleEvent, 'type' | 'head' | 'data'>

function reviewed(head: string, verdict: string, more: Record<string, unknown> = {}): Recorded {
  return { type: REVIEW_RECORDED, head, data: { verdict, ...more } }
}

function observed(head: string): Recorded {
  return { type: PR_OBSERVED, head, data: {} }
}

function readsOf(recorded: readonly Recorded[], { reviewRounds = 1, decisions = [] as string[] } = {}): RoundRules {
  const events = recorded.map((event, at): RuleEvent => ({ id: at + 1, ts: NOW, card_id: null, ...event }))
  const ofTypes = (types: readonly string[]): RuleEvent[] => events.filter(event => types.includes(event.type))
  return {
    decisions: { inForce: vi.fn(() => decisions.map((text, at) => ({ decisionId: at + 1, text, cards: [], source: undefined, until: null }))) },
    all: ofTypes,
    ofCard: () => [],
    ofPr: (_pr, { types }) => ofTypes(types),
    reviewsOfPr: () => ofTypes([REVIEW_RECORDED]).map(({ head, data }) => ({ head, verdict: data?.verdict, card_body: null })),
    bodiesAdmittedBySource: () => new Set(),
    reviewRounds,
  }
}

it('Me2a99c64fc1e83781baaefa1958add6691b9151c1baf329be8e4831e72870530', () => {
  expect(readingsOfAdded('outputOf(', '\'git\',', '[\'status\'],', ')')).toEqual([{ start: startKey('\'git\'', '[\'status\']'), line: 'outputOf(' }])
})

it('M14e2866b4c416a40a56e6fb6fde585e3a7601af6470b0a3d66652f7e269b2dc7', () => {
  expect(readingsOfAdded(MENTION)).toEqual([{ start: startKey(MENTION), line: MENTION }])
})

it('M80a50206ae2ca1536b5e5ab9239a20b728c9718f0230bf11e6a5f92c43d62d9b', () => {
  const quoted = 'const example = "outputOf(tool, args)"'
  expect(readingsOfAdded(quoted)).toEqual([{ start: startKey(quoted), line: quoted }])
})

it('M96a3eeca670c37db64f93a4259ec756908f83511f70f99937f0aff77f2285bde', () => {
  const uncertain = 'outputOf(\'git\', [count < limit])'
  expect(readingsOfAdded(uncertain)).toEqual([{ start: UNREAD, line: uncertain }])
})

it('M9f61507851f1f621c7cfdfef97c83bd13d5abbb80c87937f2ec830ad785d0de0', () => {
  expect(readingsOfAdded(OPEN_MENTION)).toEqual([{ start: UNREAD, line: OPEN_MENTION }])
})

it('M6dbe8f037d88bf73c64ccc26e54a485530ac5c6b38c183bd8549c8f629023d59', () => {
  expect(policyOf('ghost').resumable).toBe(true)
})

it('M4db3ef8224ffe02b871a47a23b4cc0d6d11ebb37835fab12a7323fd8fc573358', () => {
  const proofs = '/tree/.construct/proofs.json'
  const writes = vi.spyOn(ROLE_CONTRACTS.review.rights, 'writes', 'get').mockReturnValue(['proofs-file'])
  onTestFinished(() => writes.mockRestore())
  expect(policyOf('review', { files: { 'proofs-file': proofs } })).toMatchObject({ writesTree: false, writePaths: [proofs] })
})

it('Ma94fed72de78788f76e27ed52a9207dcb342ced9e1349b7845b9762d2e9127ed', () => {
  const updated = (from: string, to: string, clean: unknown): Recorded => ({ type: UPDATE_DONE, head: to, data: { from, to, clean } })
  expect(cleanUpdatesOf(readsOf([updated(FIRST, SECOND, false), updated(SECOND, THIRD, true)]), PR)).toEqual([{ from: SECOND, to: THIRD }])
})

it('M5f10911ee7e35ceedb66bf38ef4f465951adeb0b8e3c10f57defb778b43be198', () => {
  const reads = readsOf([reviewed(FIRST, 'changes'), reviewed(SECOND, 'changes', { merge_only_since: FIRST })])
  expect(changesRoundsOf(reads, PR)).toBe(1)
})

it('Mc0dea369e2175830df291665e3c1d22455b5af7a06aaf4041e89bc88ae1c2b3a', () => {
  const reads = readsOf([
    observed(FIRST),
    reviewed(FIRST, 'changes'),
    observed(SECOND),
    reviewed(SECOND, 'changes', { merge_only_since: FIRST }),
  ], { decisions: [`continue-fixes PR #${PR} at ${FIRST}`] })
  expect(closedByRounds(reads, NOW, 'answer', PR, SECOND)).toBe(false)
})

it('M9ae01cf5b3f3aa7fba7760e3338a140faaee703a4800a9f6b08f71b3997d456d', () => {
  const reads = readsOf([
    reviewed(FIRST, 'changes'),
    { type: REVIEW_ROUNDS_SPENT, head: FIRST, data: { state: REPEAT_FINDINGS } },
    reviewed(SECOND, 'changes'),
  ], { reviewRounds: 5 })
  expect(changesRoundsOf(reads, PR)).toBe(2)
})

it('Md237f8f191fd9740c4f6569aec6bad4a474d0b14f8694fd75d671bd0c44d5685', () => {
  const reads = readsOf([
    reviewed(FIRST, 'changes'),
    { type: UPDATE_DONE, head: FIRST, data: { from: null, to: FIRST, clean: true } },
    { type: ROUND_MUTATIONS_PARKED, head: null, data: {} },
  ])
  expect(mergeDecidedPastRoundLimit(reads, NOW, PR, FIRST)).toBeNull()
})

it('M5e06b7c61b07e0a7d822ae767dde1c89ed39e9751f67b30d0846bbcfeb8ae44c', () => {
  const reads = readsOf([reviewed(FIRST, 'changes')])
  expect(mergeDecidedPastRoundLimit(reads, NOW, PR, null)).toBeNull()
  expect(reads.decisions.inForce).not.toHaveBeenCalled()
  mergeDecidedPastRoundLimit(reads, NOW, PR, FIRST)
  expect(reads.decisions.inForce).toHaveBeenCalled()
})

it('Mfab04e760e160654355cad7a8b88c5f0d4e1fd3a9fc970b6acafc1b9a7db608a', () => {
  const reads = readsOf([
    observed(FIRST),
    reviewed(FIRST, 'changes'),
    observed(SECOND),
    reviewed(SECOND, 'pass'),
    observed(THIRD),
  ], { decisions: [`continue-fixes PR #${PR} at ${FIRST}`] })
  expect(closedByRounds(reads, NOW, 'review', PR, THIRD)).toBe(false)
})
