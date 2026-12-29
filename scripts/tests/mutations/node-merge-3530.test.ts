/* eslint-disable test/prefer-lowercase-title -- card #3530 asks each title to be the id of its mutation */
import type { PackOutcomes } from '../../ci/mutants/survivors.js'
import type { BusEventDraft } from '../../core/ports/bus-contract.js'
import type { MutationRecord } from '../../core/quality/mutation-record.js'
import type { PackVerdictReads } from '../../nodes/merge/pack-verdicts.js'
import { expect, it } from 'vitest'
import { BOARD_ALARM, COMMAND_EXECUTED } from '../../core/events/events.js'
import { unreadAlarm, unreadRefOf } from '../../nodes/merge/mutation-survivors.js'
import { PACK_JUDGED_COMMAND, PACK_LEFT_OPEN, packIsJudged, PackVerdicts } from '../../nodes/merge/pack-verdicts.js'

const TS = '1970-01-01T00:00:00.000Z'
const CARD = 3530
const OTHER_CARD = 3531
const PR = 71
const HEAD = 'a'.repeat(40)
const RUN = 50
const MUTATION = 'f'.repeat(64)
const WHY = 'the run was cancelled'
const MERGED = { pr: PR, card: CARD, head: HEAD }

type RecordedPull = ReturnType<PackVerdictReads['pullRequests']>[number]

function judgedByTheUnreadHeadOf(pull: Partial<RecordedPull>): boolean {
  const recorded = { pr: PR, card_id: CARD, head: HEAD, state: 'merged', ...pull }
  const alarm = unreadAlarm({ ref: unreadRefOf({ pr: recorded.pr, card: CARD, head: String(recorded.head) }), name: 'its run' }, WHY, TS)
  return packIsJudged({
    events: ({ types, keys }) => types.includes(alarm.type) && keys.includes(alarm.dedupeKey) ? [{ type: alarm.type, data: alarm.payload as Record<string, unknown> }] : [],
    pullRequests: () => [recorded],
  }, CARD)
}

class PackBench {
  lastRun = RUN - 1
  transactions = 0
  readonly killed: string[] = []
  readonly told: BusEventDraft[] = []
  private readonly verdicts: PackVerdicts

  constructor(packed: readonly string[] | null) {
    this.verdicts = new PackVerdicts({
      packs: () => packed === null ? [] : [{ card: CARD, mutations: packed }],
      reads: { events: ({ keys }) => this.told.filter(({ dedupeKey }) => keys.includes(dedupeKey)).map(({ type, payload }) => ({ type, data: payload as Record<string, unknown> })) },
      append: event => this.told.push(event),
      mutations: {
        gone: () => true,
        killed: (_ts: string, _actor: string, _head: string, id: string) => {
          this.killed.push(id)
          return true
        },
        lastRun: () => this.lastRun,
        record: () => ({ state: 'open' }) as MutationRecord,
      },
      together: (work) => {
        this.transactions += 1
        work()
      },
      clock: () => new Date(0),
    })
  }

  judge(outcomes: Partial<PackOutcomes>): this {
    this.verdicts.judged(MERGED, RUN, { killed: [], survived: [], gone: [], unchecked: [], ...outcomes })
    return this
  }

  leaveWithoutARun(): this {
    this.verdicts.withoutARun(MERGED, WHY)
    return this
  }

  reopen(): this {
    this.lastRun = RUN + 1
    return this
  }
}

const KILLED = { killed: [MUTATION] }

it('M4fdf05d73bc1637e4e1b43c340ff58467874b365c210fedcbf613da230199912', () => {
  expect(judgedByTheUnreadHeadOf({})).toBe(true)
  expect(judgedByTheUnreadHeadOf({ card_id: OTHER_CARD })).toBe(false)
})

it('M517c73b55f64ce3b6618f06f91a73421536798281d297eed6a526ee6d4614695', () => {
  expect(judgedByTheUnreadHeadOf({})).toBe(true)
  expect(judgedByTheUnreadHeadOf({ card_id: OTHER_CARD, state: 'open' })).toBe(false)
})

it('M6c0da5b9b9955c55dff4650026f28ef76635f3a92e2017424e38eda7ab3de7b1', () => {
  expect(judgedByTheUnreadHeadOf({})).toBe(true)
  expect(judgedByTheUnreadHeadOf({ state: 'open' })).toBe(false)
})

it('M0ab80cd796f3d5733478ed9923b2ac99117e3fc9110402e9b5a9411ea17cfa61', () => {
  expect(new PackBench(null).judge({ survived: [MUTATION] }).transactions).toBe(0)
})

it('M3a05beaa9e2cfc1799c19bf55721b64dae2066e51974a0e5af414e1a9bb1a9b6', () => {
  const bench = new PackBench(null)
  expect(() => bench.judge(KILLED)).not.toThrow()
  expect(bench).toMatchObject({ killed: [MUTATION], told: [] })
})

it('M88182a0a4f3cad629236f1c18629172e73a61644f69299b961155d8e867b25b4', () => {
  expect(new PackBench(null).judge(KILLED).judge(KILLED).killed).toEqual([MUTATION])
})

it('Mdeb02e8b7824d71caf8aa23e66956ca4d72dc7654b2b927b4a0882d695a2314a', () => {
  expect(new PackBench([MUTATION]).leaveWithoutARun().told).toMatchObject([
    { type: BOARD_ALARM, payload: { reason: PACK_LEFT_OPEN } },
    { type: COMMAND_EXECUTED, cardId: CARD, head: HEAD, payload: { command: PACK_JUDGED_COMMAND, ok: true } },
  ])
})

it('M0bda308b1f51229b69eb4e8a29600c431c8372d5c6265bf03e7086a6c71c30aa', () => {
  expect(new PackBench(null).judge(KILLED).judge(KILLED).killed).toEqual([MUTATION])
  expect(new PackBench(null).judge(KILLED).reopen().judge(KILLED).killed).toEqual([MUTATION, MUTATION])
})

it('Mb0299dd2dfb10241501e332872414eab8c8036eb0a2b4c3b9573b9fe922141b6', () => {
  expect(new PackBench(null).judge(KILLED).judge(KILLED).killed).toEqual([MUTATION])
})

it('Mea8bf0aead932eca8cefe2874f656fdc733841d8917698a525dd0e8f233fab86', () => {
  expect(new PackBench(null).judge(KILLED).reopen().judge(KILLED).killed).toEqual([MUTATION, MUTATION])
})
