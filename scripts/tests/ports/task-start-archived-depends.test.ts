import type { TaskStartDeps } from '../../ladder/brief-finish.js'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { TASK_START_FLAGS } from '../../cli/task-start.js'
import { ARCHIVED_CARDS } from '../../core/archive.js'
import { BUS_CONTRACT } from '../../core/bus-adapter.js'
import { archivePathOf } from '../../core/bus-path.js'
import { unsatisfiedDependencies } from '../../core/card-automaton.js'
import { openBus } from '../../core/db.js'
import { openDatabase } from '../../core/sqlite.js'
import { dependencyReadings } from '../../nodes/launch/launch-candidates.js'
import { runTaskStart } from '../../ports/task-start.js'
import { admitCards } from '../shift/fixtures/admitted.js'

const NOW = new Date('2026-12-02T08:00:00.000Z')
const MERGED_DEPENDENCY = 2517
const CLOSED_DEPENDENCY = 2537
const DROPPED_DEPENDENCY = 2538
const CARD_ID = 2544
const CARD = `#${CARD_ID} archived-depends [implement/construct/M/cheap/auto] · depends #${MERGED_DEPENDENCY} #${CLOSED_DEPENDENCY} · blocks —`
const DROPPED_CARD = `#${CARD_ID} archived-depends [implement/construct/M/cheap/auto] · depends #${DROPPED_DEPENDENCY} · blocks —`
const roots: string[] = []

afterEach(() => {
  for (const root of roots.splice(0))
    rmSync(root, { recursive: true, force: true })
})

function git(cwd: string, args: string[]): string {
  return execFileSync('git', ['-C', cwd, '-c', 'user.name=world', '-c', 'user.email=world@example.invalid', ...args], { encoding: 'utf8', stdio: 'pipe' })
}

function archiveCards(bus: string, cards: readonly [number, string][]): void {
  const archive = openDatabase(archivePathOf(bus))
  try {
    archive.exec(`CREATE TABLE IF NOT EXISTS ${ARCHIVED_CARDS} (card_id INTEGER PRIMARY KEY, state TEXT NOT NULL, pr INTEGER, events INTEGER NOT NULL, archived_at TEXT NOT NULL)`)
    const insert = archive.prepare(`INSERT INTO ${ARCHIVED_CARDS} (card_id, state, pr, events, archived_at) VALUES (?, ?, NULL, 1, ?)`)
    for (const [cardId, state] of cards)
      insert.run(cardId, state, NOW.toISOString())
  }
  finally {
    archive.close()
  }
}

function world(card: string): { root: string, deps: TaskStartDeps } {
  const root = realpathSync(mkdtempSync(path.join(tmpdir(), 'task-start-archived-')))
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
    contract: BUS_CONTRACT,
    flags: TASK_START_FLAGS,
    cwd: repo,
    git: (cwd, args) => execFileSync('git', ['-C', cwd, ...args], { encoding: 'utf8', stdio: 'pipe' }),
    install: () => {},
    exists: existsSync,
    bus: path.join(root, 'bus', 'bus.db'),
    now: () => NOW,
    session: undefined,
    treeOf: id => path.join(root, 'trees', id),
  }
  admitCards(deps.bus, [card])
  archiveCards(deps.bus, [[MERGED_DEPENDENCY, 'merged'], [CLOSED_DEPENDENCY, 'closed'], [DROPPED_DEPENDENCY, 'dropped']])
  return { root, deps }
}

function launchJudges(bus: string, depends: readonly number[]): number[] {
  const db = openBus(bus)
  try {
    return unsatisfiedDependencies(BUS_CONTRACT, db, dependencyReadings(db))(depends)
  }
  finally {
    db.close()
  }
}

describe('task:start judges depends on the reading the launch node uses', () => {
  it('starts a card whose depends are merged and closed and archived, as the launch node already judges it startable', () => {
    const w = world(CARD)
    expect(launchJudges(w.deps.bus, [MERGED_DEPENDENCY, CLOSED_DEPENDENCY])).toEqual([])
    const result = runTaskStart(['feat/archived-depends', '--card', CARD], w.deps)
    expect(result.stderr).toEqual([])
    expect(result.exitCode).toBe(0)
    expect(existsSync(path.join(w.root, 'trees', String(CARD_ID)))).toBe(true)
  })

  it('refuses a card whose depends was archived dropped, as the launch node does', () => {
    const w = world(DROPPED_CARD)
    expect(launchJudges(w.deps.bus, [DROPPED_DEPENDENCY])).toEqual([DROPPED_DEPENDENCY])
    const result = runTaskStart(['feat/archived-depends', '--card', DROPPED_CARD], w.deps)
    expect(result.stderr.join(' ')).toContain(`#${DROPPED_DEPENDENCY}`)
    expect(result.exitCode).toBe(1)
    expect(existsSync(path.join(w.root, 'trees', String(CARD_ID)))).toBe(false)
  })
})
