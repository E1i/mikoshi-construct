import type { BusEventRow } from '../../core/ports/bus-contract.js'
import type { EvidenceBusFile, EvidenceRepository } from '../../core/repositories/release-evidence-repository.js'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { describe, expect, it } from 'vitest'
import { JOURNAL_HISTORY_ENDS } from '../../../src/card/closed.js'
import { PR_CLOSED, WITNESS_RECORDED } from '../../core/events/events.js'
import { Rejection } from '../../core/events/stored-event.js'
import { evidenceRepositoryOf } from '../../core/repositories/release-evidence-repository.js'
import { greenWitnesses, mergesLinkedOnlyThroughThePr, runEvidence } from '../../release/evidence.js'
import { BusFakeStore } from '../bus/bus-fake.js'

const REPO_ROOT = path.resolve(import.meta.dirname, '../../..')
const GIVEN_A_REPOSITORY = ['scripts/conveyor/measures.ts', 'scripts/ladder/brief-finish.ts', 'scripts/release/evidence.ts', 'scripts/cli/measures-root.ts', 'scripts/cli/shard-root.ts']
const SQLITE_MODULE = 'node:sqlite'

const BUS = '/construct/bus.db'
const MERGED_AT = '2026-12-24T10:00:00.000Z'
const [CARD, OTHER_CARD] = [7, 8] as const
const [PR, OTHER_PR, UNLINKED_PR] = [70, 80, 90] as const
const [HEAD, OLD_HEAD, COMMIT] = ['a', 'b', 'c'].map(letter => letter.repeat(40)) as [string, string, string]

function row(id: number, type: string, fields: Partial<BusEventRow>): BusEventRow {
  return { id, ts: MERGED_AT, type, actor: 'policy', card_id: null, pr: null, head: null, dedupe_key: `${type}:${id}`, payload: '{}', legacy: false, data: null, ...fields }
}

function witness(id: number, card: number, pr: number, head: string, verdict: string): BusEventRow {
  return row(id, WITNESS_RECORDED, { card_id: card, pr, head, data: { verdict } })
}

function closed(id: number, pr: number, fields: Partial<BusEventRow> = {}): BusEventRow {
  return row(id, PR_CLOSED, { pr, data: { merged: true, merged_by: 'bus', commit: COMMIT, merged_at: MERGED_AT }, ...fields })
}

function inMemory(rows: { witnesses?: BusEventRow[], closes?: BusEventRow[] }): { file: EvidenceBusFile, since: string[] } {
  const since: string[] = []
  const repository: EvidenceRepository = {
    pullRequests: () => [{ pr: PR, card_id: CARD, head: HEAD }, { pr: OTHER_PR, card_id: OTHER_CARD, head: HEAD }, { pr: UNLINKED_PR, card_id: null, head: HEAD }],
    witnessesRecorded: () => rows.witnesses ?? [],
    pullRequestsClosedSince: (from) => {
      since.push(from)
      return rows.closes ?? []
    },
  }
  return { file: { read: (_absent, read) => read(repository) }, since }
}

describe('the measures and the evidence of a release are given a repository', () => {
  it('not the measures, the shard command, the finish of a brief or the evidence of a release imports node:sqlite', () => {
    const namesSqlite = (file: string): boolean => readFileSync(path.join(REPO_ROOT, file), 'utf8').includes(SQLITE_MODULE)
    expect(namesSqlite('scripts/core/repositories/release-evidence-repository.ts')).toBe(true)
    expect(GIVEN_A_REPOSITORY.filter(namesSqlite)).toEqual([])
  })

  it('the evidence of a release is read through a repository that has no database behind it', () => {
    const { file, since } = inMemory({ witnesses: [witness(3, CARD, PR, HEAD, 'green')], closes: [closed(5, PR)] })
    const { stdout, exitCode } = runEvidence(['v1', 'v2'], {
      bus: BUS,
      read: () => null,
      history: () => [],
      commits: () => new Set([COMMIT]),
      busMerges: () => mergesLinkedOnlyThroughThePr(file),
      verified: () => [],
      witnessed: () => greenWitnesses(file),
      admissions: () => [],
    })

    expect(exitCode).toBe(0)
    expect(stdout[0]).toBe(`#${CARD} · PR #${PR} · commit ${COMMIT.slice(0, 7)}`)
    expect(stdout).toContain(`  result.merge: PR #${PR} by bus at ${MERGED_AT} — ${BUS} event 5`)
    expect(stdout).toContain(`  result.verification: run — ${BUS} event 3`)
    expect(since).toEqual([JOURNAL_HISTORY_ENDS])
  })

  it('only the last witness of a card on a pull request counts, and only green on the head the pull request has now', () => {
    const green = (...witnesses: BusEventRow[]): number[] => greenWitnesses(inMemory({ witnesses }).file).map(each => each.event)
    expect(green(witness(1, OTHER_CARD, OTHER_PR, HEAD, 'green'), witness(2, CARD, PR, HEAD, 'red'), witness(3, CARD, PR, HEAD, 'green'))).toEqual([1, 3])
    expect(green(witness(1, CARD, PR, HEAD, 'green'), witness(2, CARD, PR, HEAD, 'red'))).toEqual([])
    expect(green(witness(1, CARD, PR, OLD_HEAD, 'green'))).toEqual([])
    expect(green(witness(1, CARD, 999, null as unknown as string, 'green'))).toEqual([])
  })

  it('a merge is linked through the pull request only when its close names no card and the pull request does', () => {
    const { file } = inMemory({ closes: [closed(1, PR), closed(2, OTHER_PR, { card_id: OTHER_CARD }), closed(3, UNLINKED_PR), closed(4, OTHER_PR, { data: { merged: false } }), closed(5, OTHER_PR, { data: { merged: 1 } })] })
    expect(mergesLinkedOnlyThroughThePr(file)).toEqual([
      { task: String(CARD), pr: PR, by: 'bus', commit: COMMIT, merged: MERGED_AT, event: 1 },
      { task: String(OTHER_CARD), pr: OTHER_PR, by: null, commit: null, merged: null, event: 5 },
    ])
  })

  it('the repository reads only the witnesses that name a card and a pull request, and only the closes that name a pull request from the moment asked', () => {
    const store = new BusFakeStore(new DatabaseSync(':memory:'), Rejection)
    try {
      const append = (type: string, dedupeKey: string, fields: { ts?: string, cardId?: number, pr?: number }): void =>
        void store.append({ ts: MERGED_AT, type, actor: 'policy', cardId: null, pr: null, head: HEAD, dedupeKey, payload: { verdict: 'green' }, legacy: false, ...fields })
      append(WITNESS_RECORDED, 'both', { cardId: CARD, pr: PR })
      append(WITNESS_RECORDED, 'on main', { cardId: CARD })
      append(WITNESS_RECORDED, 'no card', { pr: PR })
      append(PR_CLOSED, 'closed', { pr: PR })
      append(PR_CLOSED, 'no pull request', {})
      append(PR_CLOSED, 'too early', { ts: '2026-12-23T10:00:00.000Z', pr: PR })
      const repository = evidenceRepositoryOf(store.db, { eventsOf: (db, query) => new BusFakeStore(db, Rejection).events(query ?? {}) })

      expect(repository.witnessesRecorded().map(each => each.dedupe_key)).toEqual(['both'])
      expect(repository.pullRequestsClosedSince(MERGED_AT).map(each => each.dedupe_key)).toEqual(['closed'])
    }
    finally {
      store.db.close()
    }
  })

  it('a bus file that is not there gives no evidence', () => {
    const absent: EvidenceBusFile = { read: nothing => nothing }
    expect([greenWitnesses(absent), mergesLinkedOnlyThroughThePr(absent)]).toEqual([[], []])
  })
})
