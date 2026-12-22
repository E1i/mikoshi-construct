import { execFileSync } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, describe, expect, it } from 'vitest'
import { parkingFileText } from '../../../src/card/parking.js'
import { textSha } from '../../../src/card/text-sha.js'
import { unsatisfiedDependencies } from '../../core/card-automaton.js'
import { CARD_ADMITTED, CARD_CLOSED, CARD_DROPPED, CARD_VERIFIED, REVIVE_SOURCE, TASK_ENQUEUED, TASK_LEASED, WITNESS_RECORDED } from '../../core/events.js'
import { Rejection } from '../../core/stored-event.js'
import { dependencyReadings } from '../../nodes/launch/launch-candidates.js'
import { realTimedShell, WitnessExecutor } from '../../nodes/witness/witness-executor.js'
import { SetupTurns, withWorktreeAsync } from '../../ports/worktree.js'
import { SILENT_MS } from '../../supervisor/liveness-sites.js'
import { busOnFakeStore, witnessExecutorBusOnFakeStore } from './bus-fake.js'
import { BUS_CONTRACT, cardTransitionsOnTheFake, LAUNCH_BUS, projectionsOnTheFake } from './merge-bench.js'

const { appendEvent, openBus, reduce } = busOnFakeStore(DatabaseSync, Rejection)
const WITNESS_BUS = witnessExecutorBusOnFakeStore(Rejection, BUS_CONTRACT)
const CARD = 1501
const PROBE = 1502
const TS = '2026-10-29T10:00:00.000Z'
const WITNESS_ACTOR = 'worker:witness:probedone'
const FIRST_LEASE = 1
const roots: string[] = []
const dbs: DatabaseSync[] = []

afterEach(() => {
  for (const db of dbs.splice(0))
    db.close()
  for (const root of roots.splice(0))
    rmSync(root, { recursive: true, force: true })
})

function git(repo: string, ...args: string[]): string {
  return execFileSync('git', ['-C', repo, '-c', 'user.name=bus', '-c', 'user.email=bus@example.invalid', '-c', 'commit.gpgsign=false', ...args], { encoding: 'utf8' }).trim()
}

interface World { repo: string, db: DatabaseSync, main: string }

function world(onMain: string): World {
  const root = mkdtempSync(path.join(tmpdir(), 'probedone-'))
  roots.push(root)
  const repo = path.join(root, 'repo')
  execFileSync('git', ['init', '-q', repo])
  writeFileSync(path.join(repo, onMain), 'done\n')
  git(repo, 'add', onMain)
  git(repo, 'commit', '-q', '-m', 'the owner did it on main')
  const db = openBus(path.join(root, 'bus.db'))
  dbs.push(db)
  const text = parkingFileText({ card: `#${CARD} done-on-main [implement/netwatch/S/cheap/auto] · depends — · blocks —`, branch: 'feat/done-on-main', touches: ['done.txt'], continue: 'stop', who: 'shift', body: 'Write done.txt.\n\nWitnesses:\n- `test -f done.txt` exits 0; red on main' })
  appendEvent(db, { ts: TS, type: CARD_ADMITTED, actor: 'worker:intake:by-hand', cardId: CARD, pr: null, head: null, dedupeKey: `${CARD_ADMITTED}:${CARD}`, payload: { card: `#${CARD}`, lane: 'lane-1', text, textSha: textSha(text), bodySha: textSha(text).slice(0, 12) }, legacy: false })
  reduce(db, 'pending', projectionsOnTheFake())
  return { repo, db, main: git(repo, 'rev-parse', 'HEAD') }
}

function leasedWitness(w: World): Parameters<WitnessExecutor['run']>[0] {
  const task = { queue: 'witness', cardId: CARD, head: w.main } as const
  const taskKey = BUS_CONTRACT.keyOf(task)
  appendEvent(w.db, { ts: TS, type: TASK_ENQUEUED, actor: 'policy', cardId: CARD, pr: null, head: w.main, dedupeKey: `${TASK_ENQUEUED}:${taskKey}`, payload: { task_key: taskKey, queue: task.queue }, legacy: false })
  appendEvent(w.db, { ts: TS, type: TASK_LEASED, actor: WITNESS_ACTOR, cardId: CARD, pr: null, head: w.main, dedupeKey: `${TASK_LEASED}:${taskKey}:${FIRST_LEASE}`, payload: { task_key: taskKey, queue: task.queue, lease_gen: FIRST_LEASE }, legacy: false })
  expect(reduce(w.db, 'pending', projectionsOnTheFake())).toEqual({ applied: 2, rejected: 0 })
  return { taskKey, queue: task.queue, cardId: CARD, pr: null, head: w.main, leaseGen: FIRST_LEASE, actor: WITNESS_ACTOR }
}

async function witnessOnMain(w: World): Promise<void> {
  const lease = leasedWitness(w)
  const turns = new SetupTurns()
  await new WitnessExecutor({ bus: WITNESS_BUS, cards: cardTransitionsOnTheFake(), silentMs: SILENT_MS, db: w.db, clock: () => new Date(TS), shell: realTimedShell, log: () => {}, trees: { baseOf: async () => w.main, withTree: (base, run) => withWorktreeAsync(w.repo, base, run, turns) } }).run(lease)
  reduce(w.db, 'pending', projectionsOnTheFake())
}

function revived(w: World, cardId: number): void {
  appendEvent(w.db, { ts: TS, type: CARD_ADMITTED, actor: 'worker:intake:by-hand', cardId, pr: null, head: null, dedupeKey: `${CARD_ADMITTED}:revive:${cardId}`, payload: { card: `#${cardId}`, lane: 'lane-1', source: REVIVE_SOURCE }, legacy: false })
  reduce(w.db, 'pending', projectionsOnTheFake())
  expect(cardState(w.db, cardId)).toBe('queued')
}

function unsatisfied(w: World, cardId: number): number[] {
  return unsatisfiedDependencies(BUS_CONTRACT, w.db, dependencyReadings(LAUNCH_BUS, w.db))([cardId])
}

function cardState(db: DatabaseSync, cardId: number): string | undefined {
  return (db.prepare('SELECT state FROM cards WHERE card_id = ?').get(cardId) as { state: string } | undefined)?.state
}

describe('a card whose goal is already on main', () => {
  it('a card whose witnesses pass on main closes without a PR', async () => {
    const w = world('done.txt')
    await witnessOnMain(w)

    const closed = w.db.prepare('SELECT pr, head, payload FROM events WHERE type = ? AND card_id = ?').all(CARD_CLOSED, CARD) as { pr: number | null, head: string, payload: string }[]
    expect(closed.map(row => ({ pr: row.pr, head: row.head, payload: JSON.parse(row.payload) as unknown }))).toEqual([{ pr: null, head: w.main, payload: { verification: 'run', witnessedOnMain: w.main } }])
    expect(cardState(w.db, CARD)).toBe('closed')
    expect(unsatisfiedDependencies(BUS_CONTRACT, w.db, dependencyReadings(LAUNCH_BUS, w.db))([CARD])).toEqual([])
  })

  it('a revive of a card its witnesses closed on main leaves it unsatisfied', async () => {
    const w = world('done.txt')
    await witnessOnMain(w)
    revived(w, CARD)

    expect(unsatisfied(w, CARD)).toEqual([CARD])
  })

  it('a revived card is closed again by its witnesses on a later main, and by nothing before that', async () => {
    const w = world('done.txt')
    await witnessOnMain(w)
    revived(w, CARD)
    appendEvent(w.db, { ts: TS, type: CARD_CLOSED, actor: 'worker:fixture:close', cardId: CARD, pr: null, head: null, dedupeKey: `${CARD_CLOSED}:unwitnessed`, payload: { verification: 'run' }, legacy: false })
    reduce(w.db, 'pending', projectionsOnTheFake())
    expect(cardState(w.db, CARD)).toBe('queued')

    git(w.repo, 'commit', '-q', '--allow-empty', '-m', 'main moves')
    const main = git(w.repo, 'rev-parse', 'HEAD')
    await witnessOnMain({ ...w, main })
    expect(w.db.prepare('SELECT head FROM events WHERE type = ? AND head IS NOT NULL ORDER BY id').all(CARD_CLOSED).map(row => row.head)).toEqual([w.main, main])
    expect(cardState(w.db, CARD)).toBe('closed')
  })

  it('a card whose witness is red on main records the red and stays open', async () => {
    const w = world('other.txt')
    await witnessOnMain(w)

    const recorded = w.db.prepare('SELECT pr, payload FROM events WHERE type = ? AND card_id = ?').all(WITNESS_RECORDED, CARD) as { pr: number | null, payload: string }[]
    expect(recorded.map(row => [row.pr, (JSON.parse(row.payload) as { verdict: string }).verdict])).toEqual([[null, 'red']])
    expect(w.db.prepare('SELECT 1 FROM events WHERE type = ? AND card_id = ?').get(CARD_CLOSED, CARD)).toBeUndefined()
    expect(cardState(w.db, CARD)).toBe('queued')
    expect(unsatisfiedDependencies(BUS_CONTRACT, w.db, dependencyReadings(LAUNCH_BUS, w.db))([CARD])).toEqual([CARD])
  })
})

describe('a probe closed by report', () => {
  it('is a satisfied dependency from its card.verified on, before the close node folds card.closed', () => {
    const w = world('done.txt')
    appendEvent(w.db, { ts: TS, type: CARD_VERIFIED, actor: 'worker:task-close:by-hand', cardId: PROBE, pr: null, head: null, dedupeKey: `${CARD_VERIFIED}:${PROBE}:${TS}`, payload: { verification: 'run', report: '/reports/1502.md' }, legacy: false })
    reduce(w.db, 'pending', projectionsOnTheFake())

    expect(unsatisfiedDependencies(BUS_CONTRACT, w.db, dependencyReadings(LAUNCH_BUS, w.db))([PROBE, CARD])).toEqual([CARD])
  })

  it('is no satisfied dependency once it is revived, until a new report closes it', () => {
    const w = world('done.txt')
    const reported = (round: number): void => {
      for (const type of [CARD_VERIFIED, CARD_CLOSED])
        appendEvent(w.db, { ts: TS, type, actor: 'worker:task-close:by-hand', cardId: PROBE, pr: null, head: null, dedupeKey: `${type}:${PROBE}:${round}`, payload: { verification: 'run', report: `/reports/${round}.md` }, legacy: false })
      reduce(w.db, 'pending', projectionsOnTheFake())
    }
    reported(1)
    expect([cardState(w.db, PROBE), unsatisfied(w, PROBE)]).toEqual(['closed', []])

    revived(w, PROBE)
    expect(unsatisfied(w, PROBE)).toEqual([PROBE])

    reported(2)
    expect(unsatisfied(w, PROBE)).toEqual([])
  })

  it('is not closed by its report from before a revive, only by a newer one', () => {
    const w = world('done.txt')
    const recorded = (type: string, round: number, payload: Record<string, unknown>): void => {
      appendEvent(w.db, { ts: TS, type, actor: 'worker:task-close:by-hand', cardId: PROBE, pr: null, head: null, dedupeKey: `${type}:${PROBE}:${round}`, payload, legacy: false })
      reduce(w.db, 'pending', projectionsOnTheFake())
    }
    const report = (round: number): Record<string, unknown> => ({ verification: 'run', report: `/reports/${round}.md` })
    recorded(CARD_ADMITTED, 1, { card: `#${PROBE}`, lane: 'lane-1' })
    recorded(CARD_VERIFIED, 1, report(1))
    recorded(CARD_DROPPED, 1, { lane: 'dropped', reason: 'superseded' })
    revived(w, PROBE)

    recorded(CARD_CLOSED, 1, report(1))
    expect(cardState(w.db, PROBE)).toBe('queued')

    recorded(CARD_VERIFIED, 2, report(2))
    recorded(CARD_CLOSED, 2, report(2))
    expect(cardState(w.db, PROBE)).toBe('closed')
  })

  it('is no longer satisfied by its journal report once it is revived', () => {
    const w = world('done.txt')
    const journal = (): Record<string, unknown>[] => [{ event: 'path', task: String(PROBE), verification: 'run', report: '/reports/1502.md' }]
    const unsatisfiedByTheJournal = (): number[] => unsatisfiedDependencies(BUS_CONTRACT, w.db, { ...dependencyReadings(LAUNCH_BUS, w.db), journal })([PROBE])
    expect(unsatisfiedByTheJournal()).toEqual([])

    revived(w, PROBE)
    expect(unsatisfiedByTheJournal()).toEqual([PROBE])
  })
})
