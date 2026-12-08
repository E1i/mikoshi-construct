import type { BusLease } from '../../../core/bus-contract.js'
import type { ClientAdapter, ReadBudget } from '../../../ports/client/contract.js'
import { describe, expect, it } from 'vitest'
import { SESSION_HEARTBEAT } from '../../../core/events.js'
import { beatingWhileGrowing, reviewSessionBeganBeat, reviewSessionEndedBeat, reviewSessionGauges } from '../../../nodes/review/review-beats.js'
import { GAUGE_UNREAD } from '../../../ports/client/contract.js'
import { BusFake } from '../../bus/bus-fake.js'

const AT = '2026-12-08T08:00:00.000Z'
const ENDED_AT = '2026-12-08T08:00:20.000Z'
const A_MINUTE_MS = 60_000
const SESSION = 'review-session-1'
const REPLY_MODEL = 'reviewer-model'
const SPENT = 32_000
const NO_TRANSCRIPT = '/nonexistent/review-session-1.jsonl'
const LEASE: BusLease = { taskKey: 'review:2851:2400:5555555555555555555555555555555555555555', queue: 'review', cardId: 2851, pr: 2400, head: '5'.repeat(40), leaseGen: 1, actor: 'worker:review:worker-1' }

class GrowingSession implements Pick<ClientAdapter, 'readBudget'> {
  replied = false

  readBudget(): ReadBudget {
    return this.replied ? { startContext: null, readBeforeEdit: null, model: REPLY_MODEL, spent: SPENT } : { startContext: null, readBeforeEdit: null }
  }
}

interface Bench {
  bus: BusFake
  client: GrowingSession
  review: <T>(run: (client: GrowingSession) => Promise<T>) => Promise<T>
}

function bench(): Bench {
  const bus = new BusFake()
  const client = new GrowingSession()
  const review = async <T>(run: (client: GrowingSession) => Promise<T>): Promise<T> => {
    bus.append(reviewSessionBeganBeat(AT, LEASE, SESSION, reviewSessionGauges(client, '/repo', SESSION)))
    return beatingWhileGrowing(run(client), NO_TRANSCRIPT, () => {}, A_MINUTE_MS, (error) => {
      throw error
    }, () => {
      bus.append(reviewSessionEndedBeat(ENDED_AT, LEASE, SESSION, reviewSessionGauges(client, '/repo', SESSION)))
    })
  }
  return { bus, client, review }
}

function beatsOf(bus: BusFake): unknown[] {
  return bus.all([SESSION_HEARTBEAT]).map(row => row.data)
}

describe('a review session closes with a heartbeat that reads its gauges', () => {
  it('a review that ends before its first tick leaves one heartbeat with read gauges', async () => {
    const { bus, review } = bench()

    const verdict = await review(async (client) => {
      client.replied = true
      return 'pass'
    })

    expect(verdict).toBe('pass')
    expect(beatsOf(bus)).toEqual([
      { step: 'review', session: SESSION, task_key: LEASE.taskKey, lease_gen: LEASE.leaseGen, model: GAUGE_UNREAD, spent: GAUGE_UNREAD },
      { step: 'review', session: SESSION, task_key: LEASE.taskKey, lease_gen: LEASE.leaseGen, model: REPLY_MODEL, spent: SPENT },
    ])
  })

  it('a review session that exits with no verdict still leaves its closing heartbeat', async () => {
    const { bus, review } = bench()

    await expect(review(async (client) => {
      client.replied = true
      throw new Error('the review session exited 1')
    })).rejects.toThrow('exited 1')

    expect(beatsOf(bus)).toHaveLength(2)
    expect(beatsOf(bus)[1]).toMatchObject({ model: REPLY_MODEL, spent: SPENT })
  })

  it('the closing heartbeat is written once per lease', async () => {
    const { bus, review } = bench()
    await review(async (client) => {
      client.replied = true
      return 'pass'
    })

    expect(bus.append(reviewSessionEndedBeat(ENDED_AT, LEASE, SESSION, { model: REPLY_MODEL, spent: 1 }))).toBe(false)
    expect(bus.append(reviewSessionEndedBeat(ENDED_AT, LEASE, 'another-session', { model: REPLY_MODEL, spent: 1 }))).toBe(false)
    expect(bus.append(reviewSessionEndedBeat(ENDED_AT, { ...LEASE, leaseGen: 2 }, SESSION, { model: REPLY_MODEL, spent: 1 }))).toBe(true)
  })

  it('a closing heartbeat that cannot be written is reported as a missed beat and the review result stands', async () => {
    const missed: unknown[] = []
    const failure = new Error('the bus is locked')

    const verdict = await beatingWhileGrowing(Promise.resolve('pass'), NO_TRANSCRIPT, () => {}, A_MINUTE_MS, error => missed.push(error), () => {
      throw failure
    })

    expect(verdict).toBe('pass')
    expect(missed).toEqual([failure])
  })
})
