import type { TaskStartDeps } from '../../ladder/brief-finish.js'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, describe, expect, it } from 'vitest'
import { unsatisfiedDependencies } from '../../core/card/card-automaton.js'
import { writtenBeforeHistoryEnds } from '../../core/events/events.js'
import { Rejection } from '../../core/events/stored-event.js'
import { archivePathOf } from '../../core/layout/bus-path.js'
import { taskStartsAt } from '../../core/repositories/task-start-repository.js'
import { runTaskStart } from '../../ladder/task-start.js'
import { FakeArchiveStore, TASK_START_FLAGS, taskStartContractOnFakeStore } from '../bus/bus-fake.js'
import { launchBusWithArchive } from '../bus/launch-detection.js'
import { BUS_CONTRACT, LAUNCH_BUS } from '../bus/merge-bench.js'
import { journalInBus } from '../ghosts/card-started-bus.js'
import { admitCards } from '../shift/fixtures/admitted.js'

const ARCHIVE_STORE = new FakeArchiveStore(DatabaseSync)
const archivedInState = ARCHIVE_STORE.archivedInState(existsSync, archivePathOf)
const TASK_START_CONTRACT = taskStartContractOnFakeStore(Rejection, { contract: BUS_CONTRACT, writtenBeforeHistoryEnds, archivedInState })
const ARCHIVING_LAUNCH_BUS = launchBusWithArchive(archivedInState)
const NOW = new Date('2026-10-05T08:00:00.000Z')
const CARD = '#101 task-card [implement/ghosts/M/cheap/owner] · depends #86 #87 · blocks —'
const DONE_86 = { event: 'path', task: '86', path: 'cheap', pr: 530, verification: 'run' }
const MERGED_86 = { event: 'merge', task: '86', pr: 530, by: 'owner', commit: 'abc' }
const MERGED_87 = { event: 'merge', task: '87', pr: 531, by: 'owner', commit: 'def' }
const roots: string[] = []

function holdInBus(bus: string, cardId: number, state: string): void {
  const db = LAUNCH_BUS.openExisting(bus)
  try {
    db.prepare('INSERT INTO cards (card_id, state, pr, event_id) VALUES (?, ?, NULL, 1)').run(cardId, state)
  }
  finally {
    db.close()
  }
}

function archiveInBus(bus: string, cards: readonly [number, string][]): void {
  ARCHIVE_STORE.index(archivePathOf(bus), cards.map(([card, state]) => ({ card, state, pr: null })), NOW.toISOString())
}

function launchJudges(bus: string, depends: readonly number[]): number[] {
  const db = LAUNCH_BUS.openExisting(bus)
  try {
    return unsatisfiedDependencies(BUS_CONTRACT, db, ARCHIVING_LAUNCH_BUS.launches(db).dependencyReadings())(depends)
  }
  finally {
    db.close()
  }
}

afterEach(() => {
  for (const root of roots.splice(0))
    rmSync(root, { recursive: true, force: true })
})

function git(cwd: string, args: string[]): string {
  return execFileSync('git', ['-C', cwd, '-c', 'user.name=world', '-c', 'user.email=world@example.invalid', ...args], { encoding: 'utf8', stdio: 'pipe' })
}

function world(journalLines: object[]): { root: string, repo: string, deps: TaskStartDeps } {
  const root = realpathSync(mkdtempSync(path.join(tmpdir(), 'task-start-archived-depends-')))
  roots.push(root)
  const origin = path.join(root, 'origin.git')
  const repo = path.join(root, 'main-tree')
  mkdirSync(origin)
  git(origin, ['init', '-q', '--bare', '-b', 'main'])
  git(root, ['clone', '-q', origin, repo])
  writeFileSync(path.join(repo, 'README.md'), 'world\n')
  git(repo, ['checkout', '-q', '-b', 'main'])
  git(repo, ['add', '.'])
  git(repo, ['commit', '-q', '-m', 'world'])
  git(repo, ['push', '-q', 'origin', 'main'])
  const deps: TaskStartDeps = {
    starts: taskStartsAt(TASK_START_CONTRACT),
    flags: TASK_START_FLAGS,
    cwd: repo,
    git: (cwd, args) => execFileSync('git', ['-C', cwd, ...args], { encoding: 'utf8', stdio: 'pipe' }),
    install: () => {},
    exists: existsSync,
    bus: path.join(root, 'bus', 'bus.db'),
    now: () => NOW,
    session: undefined,
  }
  mkdirSync(path.dirname(deps.bus))
  admitCards(deps.bus, [CARD], BUS_CONTRACT)
  journalInBus(deps.bus, journalLines.map(line => JSON.stringify(line)), BUS_CONTRACT)
  return { root, repo, deps }
}

describe('task:start takes a card only when its depends are merged in the bus', () => {
  it('refuses a card with a depends not merged and cuts no tree', () => {
    const w = world([DONE_86, MERGED_87])
    const result = runTaskStart(['feat/t101', '--card', CARD], w.deps)
    expect(result.stderr.join(' ')).toContain('#86')
    expect(result.stderr.join(' ')).not.toContain('#87')
    expect(result.stderr.join(' ')).toContain('not merged')
    expect(result.exitCode).toBe(1)
    expect(existsSync(path.join(w.root, 'mc-101'))).toBe(false)
  })

  it('does not let the intake waiver skip the check', () => {
    const w = world([DONE_86, MERGED_87])
    const result = runTaskStart(['feat/t101', '--card', CARD, '--without-intake', 'testing'], w.deps)
    expect(result.stderr.join(' ')).toContain('#86')
    expect(result.exitCode).toBe(1)
    expect(existsSync(path.join(w.root, 'mc-101'))).toBe(false)
  })

  it('starts the card once every depends has a legacy merge line in the bus', () => {
    const w = world([DONE_86, MERGED_86, MERGED_87])
    const result = runTaskStart(['feat/t101', '--card', CARD], w.deps)
    expect(result.stderr).toEqual([])
    expect(result.exitCode).toBe(0)
    expect(existsSync(path.join(w.root, 'mc-101'))).toBe(true)
  })

  it('takes a depends the bus holds merged or closed as merged, though no legacy merge line names it', () => {
    const w = world([DONE_86])
    holdInBus(w.deps.bus, 86, 'closed')
    holdInBus(w.deps.bus, 87, 'merged')
    const result = runTaskStart(['feat/t101', '--card', CARD], w.deps)
    expect(result.stderr).toEqual([])
    expect(result.exitCode).toBe(0)
  })

  it('takes a depends archived merged or closed as merged, as the launch node judges it startable', () => {
    const w = world([DONE_86])
    archiveInBus(w.deps.bus, [[86, 'merged'], [87, 'closed']])
    expect(launchJudges(w.deps.bus, [86, 87])).toEqual([])
    const result = runTaskStart(['feat/t101', '--card', CARD], w.deps)
    expect(result.stderr).toEqual([])
    expect(result.exitCode).toBe(0)
    expect(existsSync(path.join(w.root, 'mc-101'))).toBe(true)
  })

  it('does not take a depends archived dropped', () => {
    const w = world([DONE_86, MERGED_87])
    archiveInBus(w.deps.bus, [[86, 'dropped']])
    expect(launchJudges(w.deps.bus, [86])).toEqual([86])
    const result = runTaskStart(['feat/t101', '--card', CARD], w.deps)
    expect(result.stderr.join(' ')).toContain('#86')
    expect(result.exitCode).toBe(1)
  })

  it('does not take a merge line written once the journal half of history ended, while the bus holds the card running', () => {
    const w = world([MERGED_86, { ...MERGED_87, ts: '2026-10-12T18:00:00.000Z' }])
    holdInBus(w.deps.bus, 87, 'running')
    const result = runTaskStart(['feat/t101', '--card', CARD], w.deps)
    expect(result.stderr.join(' ')).toContain('#87')
    expect(result.exitCode).toBe(1)
  })
})
