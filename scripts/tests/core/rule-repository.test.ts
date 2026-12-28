import type { RulePort } from '../../core/repositories/rule-repository.js'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, describe, expect, it } from 'vitest'
import { CARD_ADMITTED, REVIEW_RECORDED, SHARD_ISSUED, SHARD_REVOKED, SHARD_USED } from '../../core/events/events.js'
import { Rejection } from '../../core/events/stored-event.js'
import { decisionsInForceOn, ruleRepositoryOf } from '../../core/repositories/rule-repository.js'
import { activeWindowShards, shardActive, unspentShard } from '../../policy/shards.js'
import { BusFakeStore, roundReadsOnFakeStore, shardReadsOnFakeStore } from '../bus/bus-fake.js'

const AT = '2026-12-25T10:00:00.000Z'
const NOW = new Date(AT)
const LATER = '2026-12-25T16:00:00.000Z'
const EARLIER = '2026-12-25T09:00:00.000Z'
const CARD = 3159
const PR = 2650
const HEAD = 'a'.repeat(40)
const MERGE_RECORD = { head: HEAD }
const PORT: RulePort = { ...shardReadsOnFakeStore(Rejection), ...roundReadsOnFakeStore(Rejection), mergeRecordOf: (_db, pr) => pr === PR ? MERGE_RECORD : null }

const opened: DatabaseSync[] = []

afterEach(() => {
  for (const db of opened.splice(0))
    db.close()
})

function openedStore(): BusFakeStore {
  const db = new DatabaseSync(':memory:')
  opened.push(db)
  return new BusFakeStore(db, Rejection)
}

type Subject = Partial<Record<'cardId' | 'pr', number>> & { head?: string }

function recorded(store: BusFakeStore, type: Parameters<BusFakeStore['append']>[0]['type'], key: string, payload: Record<string, unknown>, subject: Subject = {}): void {
  store.append({ ts: AT, type, actor: 'owner', cardId: null, pr: null, head: null, dedupeKey: `${type}:${key}`, payload, legacy: false, ...subject })
}

function windowShard(store: BusFakeStore, id: string, until: string): void {
  recorded(store, SHARD_ISSUED, id, { id, by: 'Eli', run: null, window: true, scope: 'merge', until })
}

describe('the repository of the rules', () => {
  it('the rule repository answers the active shards without handing out the connection', () => {
    const store = openedStore()
    windowShard(store, 'live', LATER)
    windowShard(store, 'lapsed', EARLIER)
    windowShard(store, 'revoked', LATER)
    recorded(store, SHARD_REVOKED, 'revoked', { id: 'revoked' })
    const rules = ruleRepositoryOf(store.db, PORT)

    expect(activeWindowShards(rules, NOW)).toEqual([{ id: 'live', by: 'Eli', scope: 'merge', until: LATER }])
    expect(Object.values(rules)).not.toContain(store.db)
    expect(Object.values(rules.decisions)).not.toContain(store.db)
  })

  it('a shard of a card is unspent until a run uses it', () => {
    const store = openedStore()
    recorded(store, SHARD_ISSUED, 'card', { id: 'card', by: 'Eli', run: null }, { cardId: CARD })
    const rules = ruleRepositoryOf(store.db, PORT)

    expect([unspentShard(rules, CARD, null), unspentShard(rules, CARD + 1, PR), shardActive(rules, 'run-1')]).toEqual([{ id: 'card', under: null }, null, false])
    recorded(store, SHARD_USED, 'card', { id: 'card', run: 'run-1' }, { cardId: CARD })
    expect([unspentShard(rules, CARD, null), shardActive(rules, 'run-1'), shardActive(rules, 'run-2')]).toEqual([null, true, false])
  })

  it('the reviews, the admissions and the merge record are read for the pull request and the card that are asked about', () => {
    const store = openedStore()
    recorded(store, CARD_ADMITTED, 'one', { source: 'amend', bodySha: 'body-1', text: 'the card' }, { cardId: CARD })
    recorded(store, REVIEW_RECORDED, 'one', { verdict: 'changes', card_body: 'body-1' }, { cardId: CARD, pr: PR, head: HEAD })
    const rules = ruleRepositoryOf(store.db, PORT)

    expect(rules.reviewsOfPr(PR)).toMatchObject([{ head: HEAD, verdict: 'changes', card_body: 'body-1' }])
    expect(rules.reviewsOfPr(PR + 1)).toEqual([])
    expect(rules.ofPr(PR, { types: [REVIEW_RECORDED] }).map(event => event.head)).toEqual([HEAD])
    expect(rules.all([CARD_ADMITTED], { legacy: 'either' }).map(event => event.card_id)).toEqual([CARD])
    expect([rules.ofCard(CARD, { types: [CARD_ADMITTED] }).length, rules.ofCard(CARD + 1, { types: [CARD_ADMITTED] }).length]).toEqual([1, 0])
    expect([rules.mergeRecordOf(PR), rules.mergeRecordOf(PR + 1)]).toEqual([MERGE_RECORD, null])
    expect(rules.reviewRounds).toBe(PORT.reviewRounds)
  })

  it('the bodies a source admitted are asked with the query the port makes for that source', () => {
    const store = openedStore()
    const asked: unknown[] = []
    const rules = ruleRepositoryOf(store.db, {
      ...PORT,
      bodiesAdmittedBySourceForAPr: source => `query of ${source}`,
      bodiesAdmittedBySource: (db, query, pr) => {
        asked.push([db === store.db, query, pr])
        return new Set(['body-1'])
      },
    })

    expect(rules.bodiesAdmittedBySource('amend', PR)).toEqual(new Set(['body-1']))
    expect(asked).toEqual([[true, 'query of amend', PR]])
  })

  it('one connection has one object of the decisions in force, which a queue pass holds them by', () => {
    const store = openedStore()
    const decisions = decisionsInForceOn(store.db)
    expect(decisionsInForceOn(store.db)).toBe(decisions)
    expect(ruleRepositoryOf(store.db, PORT).decisions).toBe(decisions)
    expect(decisionsInForceOn(openedStore().db)).not.toBe(decisions)
  })
})
