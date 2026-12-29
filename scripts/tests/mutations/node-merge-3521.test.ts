/* eslint-disable test/prefer-lowercase-title -- card #3521 asks each title to be the id of its mutation */
import type { NightMutant, NightOfRun, NightReport, NightUnchecked } from '../../ci/mutants/survivors.js'
import type { MutationRecord } from '../../core/quality/mutation-record.js'
import { expect, it } from 'vitest'
import { KILLED_MUTATION, OPEN_MUTATION } from '../../core/quality/mutation-record.js'
import { MutationSurvivorsWatch } from '../../nodes/merge/mutation-survivors.js'

const CARD = 3521
const PR = 71
const UNKNOWN_PR = 90
const NIGHT = 50
const NEXT_NIGHT = 51
const HEAD = 'a'.repeat(40)
const NONE_WRITTEN = { kind: 'night', killed: 0, survived: 0, gone: 0, unchecked: 0, unowned: [] }

const mutantOf = (file: string, pr = PR): NightMutant => ({ file: `scripts/ci/${file}.ts`, line: 3, operator: 'code:===', source: 'if (a === b)', replacement: 'if (a !== b)', pr })
const A = mutantOf('a')
const B = mutantOf('b')
const A_LEFT: NightUnchecked = { ...A, reason: 'no test loads its file', nights: 1 }

function nightOf(found: Partial<NightReport>): NightOfRun {
  return { kind: 'read', head: HEAD, taken: [PR], survivors: [], killed: [], gone: [], unchecked: [], ...found }
}

class NightsBench {
  readonly ownersAsked: number[] = []
  readonly uncheckedWritten: string[] = []
  readNightsAsked = 0
  readonly watch: MutationSurvivorsWatch
  private readonly readNights = new Set<number>()

  constructor(readonly nights: Record<number, NightOfRun>, recorded: MutationRecord['state'] | null = null) {
    this.watch = new MutationSurvivorsWatch({
      packs: { judged: () => {}, withoutARun: () => {}, unread: () => {} },
      on: () => true,
      merged: () => [],
      runOn: () => ({ kind: 'no-job' }),
      artifactOf: () => ({ kind: 'later', why: 'no head here' }),
      mutations: {
        survived: () => true,
        unchecked: (_ts, _actor, _head, { file }) => this.uncheckedWritten.push(file) > 0,
        killed: () => true,
        gone: () => true,
        record: () => recorded === null ? null : { state: recorded, reason: null, card: CARD, pr: PR, release: null } as MutationRecord,
      },
      together: work => work(),
      releaseOf: () => null,
      modules: () => ({}),
      alarms: { told: () => new Set(), tell: () => {} },
      nights: {
        finished: () => ({ kind: 'read', value: Object.keys(this.nights).map(Number) }),
        reportOf: run => this.nights[run]!,
        read: () => {
          this.readNightsAsked += 1
          return this.readNights
        },
        markRead: run => void this.readNights.add(run),
        ownerOf: (pr) => {
          this.ownersAsked.push(pr)
          return pr === PR ? { card: CARD, release: null } : null
        },
      },
      clock: () => new Date(0),
    })
  }
}

it('M4f39023553e62872f553c1da6debd31eaaa36be755a8466b0e666b223bee8258', () => {
  const { watch } = new NightsBench({})
  // eslint-disable-next-line dot-notation
  expect(watch['turn']).toBe(0)
})

it('Mfa03aa8f7fbe9dbef1405dc6d494d2c084f12781c7c3af3a72046f1fc97d98d1', () => {
  const bench = new NightsBench({ [NIGHT]: nightOf({ killed: [A] }) }, OPEN_MUTATION)
  expect(bench.watch.watch()).toEqual([{ ...NONE_WRITTEN, run: NIGHT, killed: 1 }])
  expect(bench.uncheckedWritten).toEqual([])
})

it('M22010b17aceab61167c1acc26e5c8d45cda65e7be60adcfe9fc2b58f54ea7890', () => {
  const bench = new NightsBench({ [NIGHT]: nightOf({ killed: [A] }), [NEXT_NIGHT]: nightOf({ unchecked: [A_LEFT] }) }, OPEN_MUTATION)
  expect(bench.watch.watch()).toEqual([{ ...NONE_WRITTEN, run: NIGHT, killed: 1 }, { ...NONE_WRITTEN, run: NEXT_NIGHT, unchecked: 1 }])
})

it('Me5307ba1d1c20d28bd000e10903dedd4274a9cec79bce5fc7552e20c89efa2e5', () => {
  const bench = new NightsBench({ [NIGHT]: nightOf({ survivors: [A, B] }) })
  expect(bench.watch.watch()).toEqual([{ ...NONE_WRITTEN, run: NIGHT, survived: 2 }])
  expect(bench.ownersAsked).toEqual([PR])
})

it('Ma05605f7921c058e8ac3b1eba4d3c3af8c0fbe02a306bfa4afe783b874b4c1a9', () => {
  const bench = new NightsBench({ [NIGHT]: nightOf({ survivors: [mutantOf('a', UNKNOWN_PR), mutantOf('b', UNKNOWN_PR)] }) })
  expect(bench.watch.watch()).toEqual([{ ...NONE_WRITTEN, run: NIGHT, unowned: [UNKNOWN_PR] }])
  expect(bench.ownersAsked).toEqual([UNKNOWN_PR])
})

it('M8a2b4fa627caef82efc89583efa7eb9fabb5b21b1f4bb6fcf6fb805cd83e8ea2', () => {
  const bench = new NightsBench({ [NIGHT]: nightOf({ survivors: [A] }), [NEXT_NIGHT]: { kind: 'later', why: 'rate limit' } }, KILLED_MUTATION)
  bench.watch.watch()
  bench.nights[NEXT_NIGHT] = nightOf({ unchecked: [A_LEFT] })
  expect(bench.watch.watch()).toEqual([{ ...NONE_WRITTEN, run: NEXT_NIGHT, unchecked: 1 }])
})

it('M5059d1db6ff60b5ba6f2e4ffde37c2e7968b8d9d9d4bfc8b9e848c78cf39ba3a', () => {
  const bench = new NightsBench({})
  expect(bench.watch.watch()).toEqual([])
  expect(bench.readNightsAsked).toBe(0)
})
