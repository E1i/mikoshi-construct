/* eslint-disable test/prefer-lowercase-title -- card #3531 asks each title to be the id of its mutation */
import type { MutationRecord, MutationState } from '../../core/quality/mutation-record.js'
import { expect, it } from 'vitest'
import { KILLED_MUTATION, OPEN_MUTATION } from '../../core/quality/mutation-record.js'
import { PackVerdicts } from '../../nodes/merge/pack-verdicts.js'

const MERGED = { pr: 7, card: 3531, head: 'a'.repeat(40) }
const RUN = 40
const MUTATION = 'b'.repeat(64)

function notReached(): never {
  throw new Error('a mutation judged killed was closed as gone')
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
