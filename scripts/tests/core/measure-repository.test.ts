import type { MeasureBus, MeasureRepository } from '../../core/repositories/measure-repository.js'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, describe, expect, it } from 'vitest'
import { measures } from '../../conveyor/measures.js'
import { OWNER_WAIT_OPENED, PR_OBSERVED } from '../../core/events/events.js'
import { Rejection } from '../../core/events/stored-event.js'
import { briefRepositoryOf } from '../../core/repositories/brief-repository.js'
import { measureRepositoryOf } from '../../core/repositories/measure-repository.js'
import { BusFakeStore, RESTART_CUT, slicesOnFakeStore } from '../bus/bus-fake.js'

const WINDOW = { from: '2026-12-24T00:00:00.000Z', to: '2026-12-25T00:00:00.000Z' }
const INSIDE = '2026-12-24T10:00:00.000Z'
const PORT: MeasureBus = { slicesOf: slicesOnFakeStore(Rejection) as unknown as MeasureBus['slicesOf'], restartCut: RESTART_CUT }
const CARD = 7
const stores: BusFakeStore[] = []

afterEach(() => {
  for (const { db } of stores.splice(0))
    db.close()
})

type Appended = Partial<Parameters<BusFakeStore['append']>[0]> & Pick<Parameters<BusFakeStore['append']>[0], 'type' | 'payload'>

function world(): BusFakeStore {
  const store = new BusFakeStore(new DatabaseSync(':memory:'), Rejection)
  stores.push(store)
  return store
}

function append(store: BusFakeStore, event: Appended): void {
  store.append({ ts: INSIDE, actor: 'policy', cardId: null, pr: null, head: null, dedupeKey: `${event.type}:${store.lastEventId()}`, legacy: false, ...event })
}

function reaches(value: unknown, db: DatabaseSync): boolean {
  return value === db || (typeof value === 'object' && value !== null && Object.values(value).some(each => reaches(each, db)))
}

function everythingHandedOut(repository: MeasureRepository): unknown[] {
  const narrowed = repository.slices.where({ legacy: true })
  return [repository, narrowed, narrowed.where({ pr: 1 }), narrowed.slice(OWNER_WAIT_OPENED, ['id', 'text'])]
}

describe('the measure repository', () => {
  it('the measure repository answers the owner questions of a window without handing out the connection', () => {
    const store = world()
    append(store, { type: OWNER_WAIT_OPENED, payload: { id: 'Q1', need: 'decision', text: 'may contract/ratchet.json grow?' } })
    append(store, { type: OWNER_WAIT_OPENED, payload: { id: 'Q2', need: 'decision', text: 'release today?' } })
    append(store, { type: OWNER_WAIT_OPENED, ts: WINDOW.to, payload: { id: 'Q3', need: 'decision', text: 'may contract/ratchet.json grow?' } })
    const repository = measureRepositoryOf(store.db, PORT)

    expect(measures(repository, WINDOW).registryQuestions).toEqual({ questions: 2, naming: 1, classes: { touches: 0, growth: 1, content: 0 }, ids: { touches: [], growth: ['Q1'], content: [] } })
    expect(repository.restartCut).toBe(RESTART_CUT)
    expect(everythingHandedOut(repository).map(each => reaches(each, store.db))).toEqual([false, false, false, false])
    expect(reaches({ slices: PORT.slicesOf(store.db) }, store.db)).toBe(true)
  })

  it('a narrowed slice reads only the rows of its filter, and only the fields asked for', () => {
    const store = world()
    for (const pr of [1, 2])
      append(store, { type: PR_OBSERVED, pr, head: 'a'.repeat(40), payload: { ci: 'green', mergeable: 'clean' } })
    const { slices } = measureRepositoryOf(store.db, PORT)

    expect(slices.slice(PR_OBSERVED, ['ci']).map(row => row.pr)).toEqual([1, 2])
    expect(slices.where({ legacy: true }).where({ pr: 2 }).slice(PR_OBSERVED, ['ci']).map(({ pr, fields }) => ({ pr, fields }))).toEqual([{ pr: 2, fields: { ci: 'green' } }])
  })
})

describe('the brief repository', () => {
  const EVENT = { ts: INSIDE, type: PR_OBSERVED, actor: 'worker:test:1', cardId: CARD, pr: null, head: null, dedupeKey: 'started:7', payload: {}, legacy: false }

  function briefs(held: boolean) {
    const { db } = world()
    const steps: string[] = []
    const repository = briefRepositoryOf(db, {
      appendEvent: (given, event) => steps.push(`append ${event.dedupeKey} ${given === db}`) > 0,
      inTransaction: (given, work) => {
        steps.push(`begin ${given === db}`)
        const done = work()
        steps.push('commit')
        return done
      },
      cardBodyAdmissionOf: (given, card) => given === db && card === CARD ? { bodySha: 'abc', event: 'admitted:7' } : null,
    })
    const free = repository.appendUnless(() => {
      steps.push('asked')
      return held
    }, EVENT)
    return { repository, steps, free }
  }

  it('asks and appends inside one transaction, and appends nothing while the card is held', () => {
    expect(briefs(false)).toMatchObject({ free: true, steps: ['begin true', 'asked', 'append started:7 true', 'commit'] })
    expect(briefs(true)).toMatchObject({ free: false, steps: ['begin true', 'asked', 'commit'] })
  })

  it('answers the body a card was admitted with', () => {
    const { repository } = briefs(false)
    expect(repository.bodyAdmissionOf(CARD)).toEqual({ bodySha: 'abc', event: 'admitted:7' })
    expect(repository.bodyAdmissionOf(CARD + 1)).toBeNull()
  })
})
