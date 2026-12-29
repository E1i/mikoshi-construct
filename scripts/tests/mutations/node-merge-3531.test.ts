/* eslint-disable test/prefer-lowercase-title -- card #3531 asks each title to be the id of its mutation */
import type { MutationRecord, MutationState } from '../../core/quality/mutation-record.js'
import { expect, it } from 'vitest'
import { KILLED_MUTATION, OPEN_MUTATION } from '../../core/quality/mutation-record.js'
import { PackVerdicts } from '../../nodes/merge/pack-verdicts.js'
import { VersionSmoke, versionSmokeAlarms } from '../../nodes/merge/version-smoke.js'

const MERGED = { pr: 7, card: 3531, head: 'a'.repeat(40) }
const RUN = 40
const MUTATION = 'b'.repeat(64)

function notReached(): never {
  throw new Error('a head whose statuses were not read reached the smoke')
}

it('M2a6b146d9c931d0aaedc18b3dabf27af07c89cf2840dbf7487705de65c2b8050', () => {
  let state: MutationState = OPEN_MUTATION
  const closed: string[] = []
  const verdicts = new PackVerdicts({
    packs: () => [],
    reads: { events: () => [] },
    append: () => undefined,
    mutations: {
      gone: notReached,
      killed: (_ts: string, _actor: string, _head: string, id: string) => {
        closed.push(id)
        return true
      },
      lastRun: () => RUN,
      record: () => ({ state }) as MutationRecord,
    },
    together: work => work(),
    clock: () => new Date(0),
  })
  const judge = (): void => verdicts.judged(MERGED, RUN, { killed: [MUTATION], survived: [], gone: [], unchecked: [] })

  judge()
  judge()
  expect(closed).toEqual([MUTATION])

  state = KILLED_MUTATION
  judge()
  expect(closed).toEqual([MUTATION])

  state = OPEN_MUTATION
  judge()
  expect(closed).toEqual([MUTATION, MUTATION])
})

it('M86aeccd536ef5be3bd8fd82f9c461f294764e8a73b9afc02f6cafd02340a84a9', () => {
  const duty = new VersionSmoke({ setting: notReached, post: notReached, start: notReached, rerun: notReached, now: () => 0 })

  const alarms = versionSmokeAlarms(duty, [MERGED], { statusesOf: () => null, runsOf: notReached })

  expect(alarms.map(({ kind, detail }) => ({ kind, detail }))).toEqual([{
    kind: 'unread',
    detail: `the consumer smoke was not started on ${MERGED.head}, the head of version pull request #${MERGED.pr}: the statuses of ${MERGED.head} came back as no list`,
  }])
})
