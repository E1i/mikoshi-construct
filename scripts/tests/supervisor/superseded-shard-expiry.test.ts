import { DatabaseSync } from 'node:sqlite'
import { afterEach, describe, expect, it } from 'vitest'
import { shardRenewalCommand } from '../../core/command-registry/owner-commands.js'
import { OWNER_WAIT_OPENED, SHARD_EXPIRED, SHARD_ISSUED } from '../../core/events/events.js'
import { Rejection } from '../../core/events/stored-event.js'
import * as shards from '../../policy/shards.js'
import { PREFIX } from '../../supervisor/bg.js'
import { namesNoticeOf, SHARD_TERM_ACTOR, ShardTerm } from '../../supervisor/shard-term.js'
import { FACTORY_MODES } from '../../supervisor/workers.js'
import { BusFakeStore, shardTermTickOnFakeStore } from '../bus/bus-fake.js'
import * as rulesOn from '../bus/rules-on.js'

const { DECISIONS_SCOPE } = shards
const HOUR_MS = 3_600_000
const SHARD_TERM = { term: ShardTerm, namesNoticeOf, shards: { ...rulesOn, windowShardEnded: shards.windowShardEnded }, actor: SHARD_TERM_ACTOR, noticeHours: shards.SHARD_NOTICE_HOURS, renewal: shardRenewalCommand(shards.WINDOW_SHARD_HOURS, FACTORY_MODES[1]), prefix: PREFIX }
const buses: BusFakeStore[] = []

afterEach(() => {
  for (const store of buses.splice(0))
    store.db.close()
})

function bus(): BusFakeStore {
  const store = new BusFakeStore(new DatabaseSync(':memory:'), Rejection)
  buses.push(store)
  return store
}

function issued(store: BusFakeStore, id: string, scope: string, until: Date): void {
  store.append({ ts: new Date(until.getTime() - 6 * HOUR_MS).toISOString(), type: SHARD_ISSUED, actor: 'owner', cardId: null, pr: null, head: null, dedupeKey: `${SHARD_ISSUED}:${id}`, payload: { id, by: 'owner', run: null, window: true, scope, until: until.toISOString() }, legacy: false })
}

function count({ db }: BusFakeStore, type: string): number {
  return Number((db.prepare('SELECT count(*) AS n FROM events WHERE type = ?').get(type) as { n: number }).n)
}

const SUPERSEDED: Record<string, { ended: string, live: string, waits: number }> = {
  'a live shard of the same scope': { ended: DECISIONS_SCOPE, live: DECISIONS_SCOPE, waits: 0 },
  'a live shard of a wider scope': { ended: 'merge', live: DECISIONS_SCOPE, waits: 0 },
  'a live shard of a narrower scope': { ended: DECISIONS_SCOPE, live: 'merge', waits: 1 },
}

describe('shard expiry is judged against the live shard set', () => {
  it('the expiry of a shard superseded by a live shard of equal or wider scope opens no owner wait', () => {
    for (const [name, shape] of Object.entries(SUPERSEDED)) {
      const store = bus()
      const now = Date.now()
      issued(store, 'old', shape.ended, new Date(now - 60_000))
      issued(store, 'new', shape.live, new Date(now + 5 * HOUR_MS))

      shardTermTickOnFakeStore(Rejection, store.db, SHARD_TERM).step()

      expect(count(store, SHARD_EXPIRED), name).toBe(1)
      expect(count(store, OWNER_WAIT_OPENED), name).toBe(shape.waits)
    }
  })
})
