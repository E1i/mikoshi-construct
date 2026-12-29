/* eslint-disable test/prefer-lowercase-title -- card #3535 asks each title to be the id of its mutation */
import type { BusEventDraft, BusEventRow } from '../../core/ports/bus-contract.js'
import type { RecordedVerdict } from '../../nodes/review/carried-verdict.js'
import type { DivergenceAlarms } from '../../nodes/review/divergence-alarm.js'
import { createHash } from 'node:crypto'
import { expect, it } from 'vitest'
import { BOARD_ALARM, BOARD_ALARM_CLEARED } from '../../core/events/events.js'
import { carriedVerdict } from '../../nodes/review/carried-verdict.js'
import { busVisualSources, provenWitnesses } from '../../nodes/review/depth-sources.js'
import { recordForeignDivergences } from '../../nodes/review/divergence-alarm.js'

const ACTOR = 'worker:review:w'
const TS = '2026-12-29T12:00:00.000Z'
const HEAD = 'c'.repeat(40)
const LEASE = { taskKey: 'review:1', queue: 'review', cardId: 3535, pr: 1, head: HEAD, leaseGen: 1, actor: ACTOR }
const PROVEN = { id: 'W1', run: 'pnpm exec vitest run a.test.ts', test: 'lists the processes [needs ps]' }
const REPLAY_ONLY = 'replay byte-diff: decisions D-1: replay only'
const DIGEST_LENGTH = 16
const DIGEST_OF_REPLAY_ONLY = createHash('sha256').update('decisions replay only').digest('hex').slice(0, DIGEST_LENGTH)

function rowOf(draft: BusEventDraft, id: number): BusEventRow {
  const { type, actor, pr, head, legacy } = draft
  return { id, ts: TS, type, actor, card_id: draft.cardId, pr, head, dedupe_key: draft.dedupeKey, payload: JSON.stringify(draft.payload), legacy, data: draft.payload as BusEventRow['data'] }
}

class Journal implements DivergenceAlarms {
  private readonly drafts: BusEventDraft[] = []

  append = (draft: BusEventDraft): boolean => {
    this.drafts.push(draft)
    return true
  }

  alarmsKeyed = (keyPrefix: string): BusEventRow[] => this.rows(BOARD_ALARM).filter(row => row.dedupe_key.startsWith(keyPrefix))

  alarmsCleared = (): BusEventRow[] => this.rows(BOARD_ALARM_CLEARED)

  draftsOf(type: string): BusEventDraft[] {
    return this.drafts.filter(draft => draft.type === type)
  }

  private rows(type: string): BusEventRow[] {
    return this.drafts.flatMap((draft, index) => draft.type === type ? [rowOf(draft, index + 1)] : [])
  }
}

function journalAfter(...rounds: string[][]): Journal {
  const journal = new Journal()
  for (const foreign of rounds)
    recordForeignDivergences(journal, ACTOR, TS, foreign)
  return journal
}

function raisedBy(foreign: string[], field: 'detail' | 'digest'): string[] {
  return journalAfter(foreign).draftsOf(BOARD_ALARM).map(draft => (draft.payload as Record<typeof field, string>)[field])
}

it('M72627f93ba8e2338ff95855d18ce630f6254e47201edfd6d1bc8864344ffa573', () => {
  const earlier: RecordedVerdict = { head: HEAD, verdict: 'changes', findings: ['first', 'second'], cardBody: null, rulesVersion: 1 }
  const now = { head: HEAD, cardBody: null, rulesVersion: 1 }
  expect(carriedVerdict(earlier, { ...now, readings: [['first', 'second']] }, () => 'diff')).not.toBeNull()
  expect(carriedVerdict(earlier, { ...now, readings: [['first']] }, () => 'diff')).toBeNull()
})

it('M040337c7fd31ca0813b5919c89718f86247885234533df2f3e39526f31ef3a3e', () => {
  expect(provenWitnesses({ witnessGreenOnHead: () => true }, LEASE, `witnesses: ${JSON.stringify([PROVEN])}`, () => null)).toEqual([PROVEN])
})

it('Mc4c177c7b074fbd8372af8ed4a7a2546ae9d546ea34bd64e686e07ea40266381', () => {
  expect(busVisualSources(absent => absent, () => '/tree', '/repo', () => null, () => '').geometryGreen(LEASE)).toBe(false)
})

it('Mca8845e00e44b6c95a290c747581138a58f858be8ab397c55582ede7512ac4d0', () => {
  const rows = ['replay byte-diff: decisions D-1: replay only', 'replay byte-diff: decisions D-2: replay only']
  expect(raisedBy(rows, 'detail')).toEqual([`decisions replay only: 2 rows, the first: ${rows[0]}`])
})

it('Mda37af62bb067651471c4635a3f0359f6776dcfbc94c42340514d73f9c9da155', () => {
  const rows = ['replay byte-diff: decisions D-1: live only', 'replay byte-diff: decisions D-2: live only']
  expect(raisedBy(rows, 'detail')).toEqual([`decisions live only: 2 rows, the first: ${rows[0]}`])
})

it('Mc2336fb25d0f8616914ccb9446e1bc3ec81c6485fdc82bac01ac0e23da2dfe7c', () => {
  const namingNoTable = ['replay byte-diff: "a": live only', 'replay byte-diff: "b": live only']
  expect(raisedBy(namingNoTable, 'detail')).toEqual(namingNoTable)
})

it('Ma006f6c85898b01176b10074e115e7a826fe448164f2c91ec9c82026fdeb5aad', () => {
  const rows = ['replay byte-diff: owner_waits Q1: live only', 'replay byte-diff: owner_waits Q2: live only']
  expect(raisedBy(rows, 'detail')).toEqual([`owner_waits live only: 2 rows, the first: ${rows[0]}`])
})

it('Md3a2ff7c5d16d4579300da8055deaa831949a0783e345a06391f83413559630e', () => {
  const rows = ['replay byte-diff: owner_waits Q1: replay only', 'replay byte-diff: owner_waits Q2: replay only']
  expect(raisedBy(rows, 'detail')).toEqual([`owner_waits replay only: 2 rows, the first: ${rows[0]}`])
})

it('Ma4d02efe060f964fd051097e9a5f4609c6960e3518f2568509fd72f61d304046', () => {
  const namingNoField = ['replay byte-diff: decisions D-1 is unreadable', 'replay byte-diff: decisions D-2 is unreadable']
  expect(raisedBy(namingNoField, 'detail')).toEqual(namingNoField)
})

it('Md0de8c780a7cbdafd8eec15def3b3da651a3286d6f1f63d01b25b16685a5f379', () => {
  expect(journalAfter([REPLAY_ONLY], [], []).draftsOf(BOARD_ALARM_CLEARED)).toHaveLength(1)
})

it('Mcdf45035d56f4eeb54960cfaa137f40cba9dbeb17daa683967d6de799b8daeae', () => {
  expect(journalAfter([REPLAY_ONLY], []).draftsOf(BOARD_ALARM_CLEARED).map(draft => draft.legacy)).toEqual([false])
})

it('M98f6947c04a37cef52c2ea43ed83f6b7f2bb93578e361085d889ec33406ef365', () => {
  expect(raisedBy([REPLAY_ONLY], 'digest')).toEqual([DIGEST_OF_REPLAY_ONLY])
})

it('M9bee4b3e4ac143390c6fc0e099c4921ab25c1945aa14715eb9da72f9dbb57cd1', () => {
  expect(DIGEST_OF_REPLAY_ONLY.startsWith(raisedBy([REPLAY_ONLY], 'digest')[0]!)).toBe(true)
})

it('Me7849178363b39d1e4ab63f2280e50812b99827924ebdceba15627a076941008', () => {
  expect(raisedBy([REPLAY_ONLY], 'digest').map(digest => digest.length)).toEqual([DIGEST_LENGTH])
})

it('Mc9e3018c6a7f56424247c9d4540b2b4e02d8f4a4c1b97fd37c356e46613d48e9', () => {
  expect(journalAfter([REPLAY_ONLY], []).draftsOf(BOARD_ALARM_CLEARED).map(draft => (draft.payload as { digest: string }).digest)).toEqual([DIGEST_OF_REPLAY_ONLY])
})
