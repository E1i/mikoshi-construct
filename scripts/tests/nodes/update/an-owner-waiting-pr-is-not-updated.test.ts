import type { MergeBench } from '../../bus/merge-bench.js'
import { afterEach, describe, expect, it } from 'vitest'
import { OWNER_WAIT_OPENED, POLICY_DENIED, SHARD_EXPIRED, SHARD_ISSUED, SHARD_REVOKED, TASK_ENQUEUED } from '../../../core/events/events.js'
import { sha } from '../../bus/github-fake.js'
import { BUS_CONTRACT, liveBench, mainMovesPastEveryPr } from '../../bus/merge-bench.js'
import { updateCandidatesOf } from '../../bus/update-detection.js'

const PR = 2625
const CARD = PR + 100
const HEAD = sha('b')
const HOUR_MS = 3_600_000

const benches: MergeBench[] = []

afterEach(() => {
  for (const bench of benches.splice(0))
    bench.close()
})

function recorded(bench: MergeBench, type: string, key: string, payload: Record<string, unknown>, onThePr = true): void {
  BUS_CONTRACT.appendEvent(bench.db, { ts: bench.clock.now().toISOString(), type, actor: 'policy', cardId: onThePr ? CARD : null, pr: onThePr ? PR : null, head: onThePr ? HEAD : null, dedupeKey: `${type}:${key}`, payload, legacy: false })
}

function mergeDenied(bench: MergeBench, key: string, denial: Record<string, unknown> = { kind: 'authority', rule: 'r1' }): void {
  recorded(bench, POLICY_DENIED, key, { command: 'merge', ...denial })
}

function shardIssued(bench: MergeBench, id: string, { hours = 6, window = true }: { hours?: number, window?: boolean } = {}): void {
  recorded(bench, SHARD_ISSUED, id, { id, by: 'D-1', run: null, window, scope: 'merge', until: new Date(bench.clock.now().getTime() + hours * HOUR_MS).toISOString() }, false)
}

function greenPr(): MergeBench {
  const bench = liveBench()
  benches.push(bench)
  bench.gitHub.open({ number: PR, head: HEAD, review: 'success' })
  bench.tick()
  return bench
}

function waitingForTheOwner(need = 'merge'): MergeBench {
  const bench = greenPr()
  mergeDenied(bench, 'first')
  recorded(bench, OWNER_WAIT_OPENED, 'Q1', { id: 'Q1', need, text: `PR #${PR} is the owner's`, card: CARD, pr: PR })
  bench.tick()
  return bench
}

function updatesOf(bench: MergeBench): (number | undefined)[] {
  return updateCandidatesOf(bench.db, bench.clock.now().toISOString()).map(task => task.pr)
}

function conflicts(bench: MergeBench): void {
  bench.gitHub.pulls.get(PR)!.mergeable_state = 'dirty'
  bench.tick()
}

describe('a pull request that waits only for the merge by the owner', () => {
  it('a pull request that waits only for the merge by the owner is left alone after a merge to main and updated on a conflict', () => {
    const bench = waitingForTheOwner()
    mainMovesPastEveryPr(bench)
    expect(updatesOf(bench)).toEqual([])

    conflicts(bench)
    expect(updatesOf(bench)).toEqual([PR])
  })

  it('a window shard issued after the denial ends the wait for the owner alone, and an older one does not', () => {
    const bench = greenPr()
    shardIssued(bench, 'older')
    mergeDenied(bench, 'first')
    recorded(bench, OWNER_WAIT_OPENED, 'Q1', { id: 'Q1', need: 'merge', text: `PR #${PR} is the owner's`, card: CARD, pr: PR })
    bench.tick()
    mainMovesPastEveryPr(bench)
    expect(updatesOf(bench)).toEqual([])

    shardIssued(bench, 'later')
    expect(updatesOf(bench)).toEqual([PR])

    mergeDenied(bench, 'second')
    expect(updatesOf(bench)).toEqual([])
  })

  it.each([
    ['a revoked shard', (bench: MergeBench) => {
      shardIssued(bench, 'later')
      recorded(bench, SHARD_REVOKED, 'later', { id: 'later' }, false)
    }],
    ['an expired shard', (bench: MergeBench) => {
      shardIssued(bench, 'later')
      recorded(bench, SHARD_EXPIRED, 'later', { id: 'later' }, false)
    }],
    ['a shard past its term', (bench: MergeBench) => shardIssued(bench, 'later', { hours: -1 })],
    ['a shard that is not a window shard', (bench: MergeBench) => shardIssued(bench, 'later', { window: false })],
  ])('%s issued after the denial leaves the pull request to the owner', (_name, issue) => {
    const bench = waitingForTheOwner()
    mainMovesPastEveryPr(bench)
    issue(bench)

    expect(updatesOf(bench)).toEqual([])
  })

  it('a later denial that is not of the authority does not outdate the shard', () => {
    const bench = waitingForTheOwner()
    mainMovesPastEveryPr(bench)
    shardIssued(bench, 'later')
    mergeDenied(bench, 'technical', { kind: 'technical', reason: 'not_green' })

    expect(updatesOf(bench)).toEqual([PR])
  })

  it('a pull request with no owner wait is updated after a merge to main as today', () => {
    const bench = greenPr()
    mainMovesPastEveryPr(bench)

    expect(updatesOf(bench)).toEqual([PR])
  })

  it('an owner wait of another need does not leave the pull request alone', () => {
    const bench = waitingForTheOwner('command')
    mainMovesPastEveryPr(bench)

    expect(updatesOf(bench)).toEqual([PR])
  })

  it('a waiting pull request that conflicts while somebody answers on it is left alone', () => {
    const bench = waitingForTheOwner()
    recorded(bench, TASK_ENQUEUED, 'answer', { task_key: `answer:${CARD}:${PR}:${HEAD}`, queue: 'answer' })
    conflicts(bench)

    expect(bench.db.prepare(`SELECT state FROM tasks WHERE queue = 'answer' AND pr = ?`).get(PR)).toEqual({ state: 'queued' })
    expect(updatesOf(bench)).toEqual([])
  })
})
