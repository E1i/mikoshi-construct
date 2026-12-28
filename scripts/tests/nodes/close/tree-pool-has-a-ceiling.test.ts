import type { PoolCeiling, WorktreeGit } from '../../../nodes/close/ended-card-trees.js'
import type { ProcessCwds } from '../../../ports/client/contract.js'
import type { MergeBench } from '../../bus/merge-bench.js'
import { Buffer } from 'node:buffer'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, renameSync, rmSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { worktreeHome } from '../../../../.claude/hooks/tab-window.mjs'
import { ARTIFACT_REMOVED, BOARD_ALARM, CARD_ADMITTED, CARD_CLOSED, CARD_STARTED, SESSION_HEARTBEAT, writtenBeforeHistoryEnds } from '../../../core/events/events.js'
import { Rejection } from '../../../core/events/stored-event.js'
import { busDirOf } from '../../../core/layout/bus-path.js'
import { all as pullRequests } from '../../../core/pr/pr-readings.js'
import { closeRepositoryOf } from '../../../core/repositories/close-repository.js'
import { alarmOverBudget, recordFreedArtifacts, rootSizes, sweepArtifacts } from '../../../nodes/close/artifact-lifetimes.js'
import { CloseExecutor } from '../../../nodes/close/close-executor.js'
import { closeScopeOf } from '../../../nodes/close/close-worker.js'
import { cardTreeSweep, gitWorktrees, recordEndedTrees, TREE_HOLDS_WORK, TREE_POOL_CEILING } from '../../../nodes/close/ended-card-trees.js'
import { CLOSE_NODE } from '../../../nodes/node-rows.js'
import { SetupTurns, takeFreeTree, withWorktree, withWorktreeAsync } from '../../../ports/worktree.js'
import { closeCandidates } from '../../../supervisor/derive-queues.js'
import { busOnFakeStore, closeBusOnFakeStore, CloseNodeOnFakeStore, nodeSupplyOnFakeStore, readOnlyPortOnFakeStore } from '../../bus/bus-fake.js'
import { closeRepositoriesOnTheFake, detectClose } from '../../bus/close-detection.js'
import { BUS_CONTRACT, cardTransitionsOnTheFake, cardVerified, eventsOf, mergeBench, projectionsOnTheFake } from '../../bus/merge-bench.js'
import { candidatesOnTheFake } from '../../bus/merge-detection.js'

const { appendEvent, leaseNext, reduce } = busOnFakeStore(DatabaseSync, Rejection)
const CLOSE_BUS = closeBusOnFakeStore(Rejection, { contract: BUS_CONTRACT, readOnlyPortAt: readOnlyPortOnFakeStore(existsSync, BUS_CONTRACT.openReadOnly), worktreeHome, writtenBeforeHistoryEnds })
const CLOSE_WIRING = {
  rejection: Rejection,
  supply: nodeSupplyOnFakeStore(cardTransitionsOnTheFake(), pullRequests),
  declared: CLOSE_NODE,
  scopeOf: closeScopeOf,
  candidates: (db: DatabaseSync, ts: string) => closeCandidates(candidatesOnTheFake(db), ts),
  repositoriesOf: (db: DatabaseSync) => closeRepositoriesOnTheFake(CLOSE_BUS, db),
  executor: CloseExecutor,
  recordEndedTrees,
  keeping: { recordFreed: recordFreedArtifacts, alarmOver: alarmOverBudget },
}

const HOUR_MS = 60 * 60 * 1000
const MIB = 1024 ** 2
const ROOMY = { trees: 1000, bytes: 1024 ** 4, everyMs: HOUR_MS }
const NO_LIVE_SESSION = (): ProcessCwds => ({ kind: 'listed', cwds: [] })
const OFF_LIMITS = 'Offerstock--vedeti-memorial'

let root: string
let home: string
let bus: string
let busDir: string
let repo: string
let bench: MergeBench
let preflights: string[]

function git(cwd: string, args: string[]): string {
  return execFileSync('git', ['-C', cwd, '-c', 'user.name=t', '-c', 'user.email=t@example.com', '-c', 'commit.gpgsign=false', ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] })
}

function aged(tree: string, hours: number): string {
  const then = new Date(bench.clock.now().getTime() - hours * HOUR_MS)
  const pointer = path.join(tree, '.git')
  if (existsSync(pointer))
    utimesSync(path.join(readFileSync(pointer, 'utf8').replace('gitdir:', '').trim(), 'HEAD'), then, then)
  utimesSync(tree, then, then)
  return tree
}

function treeAt(where: string, hours: number, bytes = 0): string {
  git(repo, ['worktree', 'add', '-q', '--detach', where])
  const tree = realpathSync(where)
  mkdirSync(path.join(tree, 'node_modules'))
  writeFileSync(path.join(tree, 'node_modules', 'installed.bin'), Buffer.alloc(bytes))
  return aged(tree, hours)
}

function parked(name: string, hours: number, bytes = 0): string {
  return treeAt(path.join(busDir, 'worktrees', '.free', name), hours, bytes)
}

function cardTreeOf(cardId: number, hours: number): string {
  appendEvent(bench.db, { ts: bench.clock.now().toISOString(), type: CARD_ADMITTED, actor: 'worker:intake:window', cardId, pr: null, head: null, dedupeKey: `${CARD_ADMITTED}:${cardId}`, payload: { card: `#${cardId} part [implement/netwatch/S/cheap/auto] · depends — · blocks —`, lane: null, decision: 'auto', contour: 'cheap', depends: [] }, legacy: false })
  reduce(bench.db, 'pending', projectionsOnTheFake())
  return treeAt(path.join(busDir, 'worktrees', String(cardId)), hours)
}

function closed(cardId: number): void {
  appendEvent(bench.db, { ts: bench.clock.now().toISOString(), type: CARD_CLOSED, actor: 'worker:close:earlier', cardId, pr: null, head: null, dedupeKey: `${CARD_CLOSED}:${cardId}`, payload: { verification: 'run' }, legacy: false })
}

function closeLeased(cardId: number): void {
  const pr = cardId - 100
  bench.gitHub.open({ number: pr })
  bench.tick()
  cardVerified(bench.db, bench.clock.now().toISOString(), cardId, pr)
  bench.gitHub.close(pr, true)
  bench.tick()
  detectClose(bench.db, bench.clock.now)
  expect(leaseNext(bench.db, pullRequests(bench.db), bench.clock.now().toISOString(), 'close', 'worker:close:other')).toMatchObject({ cardId })
}

function beat(session: string): void {
  const ts = bench.clock.now().toISOString()
  appendEvent(bench.db, { ts, type: SESSION_HEARTBEAT, actor: `worker:session:${session}`, cardId: 11, pr: null, head: null, dedupeKey: `${SESSION_HEARTBEAT}:${session}:${ts}`, payload: { step: 'review', session }, legacy: false })
}

function reviewTree(session: string, hours: number): string {
  return treeAt(path.join(busDir, 'reviews', session), hours)
}

function preflight(hours: number): string {
  const holder = realpathSync(mkdtempSync(path.join(tmpdir(), 'ghosts-preflight-')))
  preflights.push(holder)
  return treeAt(path.join(holder, 'tree'), hours)
}

function pnpmStore(hours: number): string {
  const store = path.join(home, '.pnpm-store')
  mkdirSync(path.join(store, 'v11'), { recursive: true })
  writeFileSync(path.join(store, 'v11', 'package.bin'), Buffer.alloc(2 * MIB))
  return aged(store, hours)
}

function linkedToStore(tree: string, store: string): void {
  mkdirSync(path.join(tree, 'node_modules'), { recursive: true })
  writeFileSync(path.join(tree, 'node_modules', '.modules.yaml'), `storeDir: ${store}/v11\n`)
}

function closeNode(ceiling: Partial<PoolCeiling>, cwds: () => ProcessCwds = NO_LIVE_SESSION, trees: WorktreeGit = gitWorktrees(repo)): () => Promise<void> {
  const sweep = cardTreeSweep(closeRepositoriesOnTheFake(CLOSE_BUS, bench.db), {}, bus, repo, trees, bench.clock.now, cwds, { ...ROOMY, ...ceiling })
  return async () => {
    const node = new CloseNodeOnFakeStore(CLOSE_WIRING, { silentMs: 60_000, db: bench.db, reported: () => 'run', clock: bench.clock.now, session: 'node-1', parking: path.join(root, 'parking'), mode: 'live', env: {}, trees: { remove: () => null }, endedTrees: () => sweep.free() })
    await node.run({ pause: async () => {}, signal: AbortSignal.abort() })
  }
}

function launchTakes(cardId: number): { tree: string, taken: boolean } {
  const tree = path.join(busDir, 'worktrees', String(cardId))
  return { tree, taken: takeFreeTree(git, repo, tree, taken => git(taken, ['checkout', '-q', '-f', '--detach', 'origin/main'])) }
}

function leaving(): string[] {
  const place = path.join(busDir, 'worktrees', '.leaving')
  return existsSync(place) ? readdirSync(place).map(name => path.join(place, name)) : []
}

function linkedTrees(): string {
  return git(repo, ['worktree', 'list', '--porcelain'])
}

function removals(): unknown[] {
  return eventsOf(bench.db, ARTIFACT_REMOVED).map(payload => payload.path)
}

function alarms(): { reason: unknown, path: unknown, detail: string }[] {
  return eventsOf(bench.db, BOARD_ALARM).map(payload => ({ reason: payload.reason, path: payload.path, detail: String(payload.detail) }))
}

beforeEach(() => {
  root = realpathSync(mkdtempSync(path.join(tmpdir(), 'tree-pool-')))
  home = path.join(root, '.construct')
  bus = path.join(home, 'bus.db')
  busDir = busDirOf(bus)
  repo = path.join(root, 'repo')
  preflights = []
  mkdirSync(home, { recursive: true })
  execFileSync('git', ['init', '-q', '-b', 'main', repo])
  writeFileSync(path.join(repo, 'README.md'), 'repo\n')
  writeFileSync(path.join(repo, '.gitignore'), 'node_modules/\n')
  git(repo, ['add', '.'])
  git(repo, ['commit', '-q', '-m', 'init'])
  git(repo, ['update-ref', 'refs/remotes/origin/main', 'HEAD'])
  bench = mergeBench()
})

afterEach(() => {
  bench.close()
  for (const where of [root, ...preflights])
    rmSync(where, { recursive: true, force: true })
})

describe('the tree pool has a ceiling', () => {
  it('a pool over its count or byte ceiling loses its oldest parked and ended trees on one close tick', async () => {
    const running = cardTreeOf(11, 90)
    const ended = cardTreeOf(12, 80)
    closed(12)
    const oldest = parked('1', 70)
    const heavy = parked('2', 60, 3 * MIB)
    const newest = parked('3', 50)

    await closeNode({ trees: 3 })()

    expect([running, ended, oldest, heavy, newest].map(existsSync)).toEqual([true, false, false, true, true])
    expect(removals()).toEqual([ended, oldest])
    expect(eventsOf(bench.db, ARTIFACT_REMOVED)[0]).toMatchObject({ by: expect.stringMatching(/^worker:close:.*: the tree pool is over its ceiling: 5 trees of 3, /) })
    expect(git(repo, ['worktree', 'list', '--porcelain'])).not.toContain(oldest)

    await closeNode({ bytes: 2 * MIB })()

    expect([running, heavy, newest].map(existsSync)).toEqual([true, false, true])
    expect(removals()).toEqual([ended, oldest, heavy])
    expect(alarms()).toEqual([])
  })

  it('a tree with uncommitted changes or unpushed commits is named and never removed', async () => {
    const dirty = parked('1', 90)
    writeFileSync(path.join(dirty, 'notes.txt'), 'never committed\n')
    const unpushed = parked('2', 80)
    git(unpushed, ['commit', '-q', '--allow-empty', '-m', 'only here'])
    const orphan = path.join(busDir, 'worktrees', '.free', '3')
    mkdirSync(orphan, { recursive: true })
    writeFileSync(path.join(orphan, 'notes.txt'), 'git cannot vouch for it\n')
    const broken = path.join(busDir, 'worktrees', '.free', '4')
    mkdirSync(broken)
    writeFileSync(path.join(broken, '.git'), `gitdir: ${path.join(repo, '.git', 'worktrees', 'pruned')}\n`)
    const tick = closeNode({ trees: 0 })

    await tick()
    bench.clock.advance(2 * HOUR_MS)
    await tick()

    expect([dirty, unpushed, orphan, broken].map(existsSync)).toEqual([true, true, true, true])
    expect(removals()).toEqual([])
    const named = alarms().filter(alarm => alarm.reason === TREE_HOLDS_WORK)
    expect(alarms()).toHaveLength(named.length)
    const detailOf = (tree: string): string[] => named.filter(alarm => alarm.path === tree).map(alarm => alarm.detail)
    expect(detailOf(dirty)).toEqual(['1 uncommitted change(s): ?? notes.txt'])
    expect(detailOf(unpushed)).toEqual(['1 commit(s) on no remote'])
    expect(detailOf(orphan)).toEqual(['git no longer knows it and it holds notes.txt'])
    expect(detailOf(broken)).toEqual([expect.stringContaining('git cannot say whether it holds work')])

    bench.clock.advance(24 * HOUR_MS)
    await tick()
    expect(alarms().filter(alarm => alarm.path === dirty)).toHaveLength(2)
  })

  it('a pnpm store no tree links to is cleaned under the ceiling', async () => {
    const store = pnpmStore(90)
    const tree = parked('1', 10)
    linkedToStore(tree, store)

    await closeNode({ bytes: MIB, trees: 1 }, () => ({ kind: 'listed', cwds: [tree] }))()
    expect(existsSync(store)).toBe(true)

    rmSync(path.join(tree, 'node_modules', '.modules.yaml'))
    linkedToStore(repo, store)
    await closeNode({ bytes: MIB }, () => ({ kind: 'listed', cwds: [tree] }))()
    expect(existsSync(store)).toBe(true)

    rmSync(path.join(repo, 'node_modules'), { recursive: true })
    await closeNode({ trees: 0 }, () => ({ kind: 'listed', cwds: [tree] }))()
    expect(existsSync(store)).toBe(true)

    await closeNode({ bytes: MIB })()
    expect(existsSync(store)).toBe(false)
    expect(existsSync(tree)).toBe(true)
    expect(removals()).toEqual([store])
  })

  it('a preflight tree in the temp folder and a folder git no longer lists count toward the ceiling', async () => {
    const died = preflight(90)
    const diedLater = preflight(7)
    const unlisted = path.join(home, 'worktrees', 'held', 'mc-21')
    mkdirSync(path.join(unlisted, 'node_modules'), { recursive: true })
    aged(unlisted, 70)
    closed(21)
    const reviewed = treeAt(path.join(busDir, 'reviews', '.free', 'session-1'), 60)
    const running = preflight(5)

    await closeNode({ trees: 5 })()
    expect(removals()).toEqual([])

    await closeNode({ trees: 4 })()
    expect(removals()).toEqual([died])
    expect(existsSync(path.dirname(died))).toBe(false)

    await closeNode({ trees: 0 })()
    expect(removals()).toEqual([died, unlisted, reviewed, diedLater])
    expect([unlisted, reviewed, diedLater, running].map(existsSync)).toEqual([false, false, false, true])
  })
})

describe('which review trees the ceiling takes', () => {
  it('the tree of an ended review goes, listed by git or not, and the tree of a running review stays', async () => {
    const ended = reviewTree('ended', 90)
    const dryRun = treeAt(path.join(busDir, 'dry-run-reviews', 'dry'), 80)
    const leftover = path.join(busDir, 'reviews', 'leftover')
    mkdirSync(path.join(leftover, 'node_modules', '.vite'), { recursive: true })
    aged(leftover, 70)
    const silent = reviewTree('silent', 60)
    beat('silent')
    bench.clock.advance(7 * HOUR_MS)
    const beating = reviewTree('beating', 50)
    beat('beating')
    const justCut = reviewTree('just-cut', 5)

    await closeNode({ trees: 2 })()

    expect(removals()).toEqual([ended, dryRun, leftover, silent])
    expect([ended, dryRun, leftover, silent, beating, justCut].map(existsSync)).toEqual([false, false, false, false, true, true])

    await closeNode({ trees: 0 })()
    expect([beating, justCut].map(existsSync)).toEqual([true, true])
  })
})

describe('what the ceiling never takes', () => {
  it('the tree of an ended card stays while a task of the card holds a live lease', async () => {
    const card = 836
    const tree = cardTreeOf(card, 90)
    appendEvent(bench.db, { ts: bench.clock.now().toISOString(), type: CARD_STARTED, actor: 'worker:launch:earlier', cardId: card, pr: null, head: null, dedupeKey: `${CARD_STARTED}:${card}`, payload: { session: 's', worktree: path.join(root, 'elsewhere'), branch: `feat/card-${card}`, base: 'f'.repeat(40), pid: 1, pgid: 1 }, legacy: false })
    reduce(bench.db, 'pending', projectionsOnTheFake())
    closeLeased(card)
    closed(card)

    await closeNode({ trees: 0 })()
    expect(existsSync(tree)).toBe(true)

    bench.clock.advance(24 * HOUR_MS)
    await closeNode({ trees: 0 })()
    expect(existsSync(tree)).toBe(false)
  })

  it('a store that holds a path of the off-limits repository stays', async () => {
    const store = pnpmStore(90)
    mkdirSync(path.join(store, 'v11', OFF_LIMITS))

    await closeNode({ bytes: MIB })()

    expect(existsSync(store)).toBe(true)
  })

  it('a tree a live session works in, a locked tree, a leftover of another repository and every tree while the sessions are unreadable stay', async () => {
    const live = parked('1', 90)
    const locked = parked('2', 80)
    git(repo, ['worktree', 'lock', locked])
    const other = path.join(root, 'other')
    git(root, ['clone', '-q', repo, other])
    const foreign = path.join(busDir, 'worktrees', '.free', '3')
    git(other, ['worktree', 'add', '-q', '--detach', foreign])
    const idle = parked('4', 70)

    await closeNode({ trees: 0 }, () => ({ kind: 'unreadable', why: 'lsof failed' }))()
    expect(existsSync(idle)).toBe(true)

    await closeNode({ trees: 0 }, () => ({ kind: 'listed', cwds: [path.join(live, 'scripts')] }))()
    expect([live, locked, foreign, idle].map(existsSync)).toEqual([true, true, true, false])
    expect(alarms()).toEqual([])
  })

  it('a folder in the review directory that is no tree does not count', async () => {
    const shots = path.join(busDir, 'reviews', 'shots')
    mkdirSync(shots, { recursive: true })
    const tree = parked('1', 10)

    await closeNode({ trees: 1 })()

    expect([shots, tree].map(existsSync)).toEqual([true, true])
  })

  it('the off-limits repository is neither measured nor removed, wherever its name stands in a path', async () => {
    const treeNamed = path.join(busDir, 'worktrees', '.free', OFF_LIMITS)
    mkdirSync(path.join(treeNamed, 'node_modules'), { recursive: true })
    const around = path.join(busDir, 'worktrees', '.free', '5')
    mkdirSync(path.join(around, 'node_modules', OFF_LIMITS), { recursive: true })
    const linked = treeAt(path.join(root, OFF_LIMITS, 'mc-22'), 90)
    closed(22)
    mkdirSync(path.join(home, OFF_LIMITS), { recursive: true })
    writeFileSync(path.join(home, OFF_LIMITS, 'big.bin'), Buffer.alloc(MIB))
    const report = path.join(home, 'probes', '23-lab', 'report.md')
    const copy = path.join(home, 'probes', '23-lab', 'copy', OFF_LIMITS)
    mkdirSync(copy, { recursive: true })
    writeFileSync(report, '# report\n')
    appendEvent(bench.db, { ts: bench.clock.now().toISOString(), type: CARD_CLOSED, actor: 'worker:close:earlier', cardId: 23, pr: null, head: null, dedupeKey: `${CARD_CLOSED}:23`, payload: { verification: 'run', report }, legacy: false })

    await closeNode({ trees: 0 })()
    sweepArtifacts(closeRepositoryOf(bench.db, CLOSE_BUS), { home, busDir }, gitWorktrees(repo), bench.clock.now())

    expect([treeNamed, around, linked, copy].map(existsSync)).toEqual([true, true, true, true])
    expect(removals()).toEqual([])
    expect(alarms()).toEqual([])
    expect(rootSizes(home).map(each => path.basename(each.path))).not.toContain(OFF_LIMITS)
  })
})

describe('a parked tree has one taker', () => {
  it('a launch cannot take a parked tree while the pool removes it', async () => {
    const parkedTree = parked('1', 90)
    const real = gitWorktrees(repo)
    const launches: { tree: string, taken: boolean }[] = []
    const interrupted = { ...real, remove: (tree: string) => {
      rmSync(path.join(tree, 'README.md'))
      launches.push(launchTakes(31))
      real.remove(tree)
    } }

    await closeNode({ trees: 0 }, NO_LIVE_SESSION, interrupted)()

    expect(launches.map(launch => launch.taken)).toEqual([false])
    expect(launches.map(launch => launch.tree).filter(existsSync)).toEqual([])
    expect(removals()).toEqual([parkedTree])
    expect(alarms()).toEqual([])
    expect(leaving()).toEqual([])
    expect(linkedTrees()).not.toContain(busDir)
  })

  it.each(['before the pool looks for work in it', 'before the pool moves it'])('a tree the launch moved first, %s, is whole after the pass and gives no alarm', async (moment) => {
    parked('1', 90)
    const launches: { tree: string, taken: boolean }[] = []
    const launch = (): void => {
      if (launches.length === 0)
        launches.push(launchTakes(32))
    }
    const real = gitWorktrees(repo)
    const beforeTheWork = moment === 'before the pool looks for work in it'
    const raced = { ...real, take: (tree: string, target: string) => {
      launch()
      return real.take(tree, target)
    } }
    const cwds = (): ProcessCwds => {
      launch()
      return NO_LIVE_SESSION()
    }

    await closeNode({ trees: 0 }, beforeTheWork ? cwds : NO_LIVE_SESSION, beforeTheWork ? real : raced)()

    const tree = path.join(busDir, 'worktrees', '32')
    expect(launches).toEqual([{ tree, taken: true }])
    expect(git(tree, ['status', '--porcelain'])).toBe('')
    expect(['README.md', path.join('node_modules', 'installed.bin')].map(file => existsSync(path.join(tree, file)))).toEqual([true, true])
    expect(linkedTrees()).toContain(tree)
    expect(removals()).toEqual([])
    expect(alarms()).toEqual([])
  })

  it('a tree a dead close node left in the place of the pool is removed by the next pass and never offered to a launch', async () => {
    const place = path.join(busDir, 'worktrees', '.leaving')
    const moved = treeAt(path.join(place, '1-moved'), 1)
    const halfDeleted = path.join(place, '2-half')
    mkdirSync(halfDeleted)
    writeFileSync(path.join(halfDeleted, 'README.md'), 'the rest is gone\n')
    const from = parked('3', 1)
    const record = readFileSync(path.join(from, '.git'), 'utf8').replace('gitdir:', '').trim()
    const midMove = path.join(place, '3-mid')
    renameSync(from, midMove)
    writeFileSync(path.join(record, 'locked'), 'the tree pool is moving this tree\n')

    expect(launchTakes(33).taken).toBe(false)
    await closeNode({})()

    expect([moved, halfDeleted, midMove].map(existsSync)).toEqual([false, false, false])
    expect(removals()).toEqual(expect.arrayContaining([moved, halfDeleted, midMove]))
    expect(alarms()).toEqual([])
    expect(linkedTrees()).not.toContain(busDir)
  })
})

describe('how the ceiling is kept', () => {
  it('the age of a tree is its last git activity, not the age of its folder alone', async () => {
    const reused = parked('1', 10)
    const then = new Date(bench.clock.now().getTime() - 90 * HOUR_MS)
    utimesSync(reused, then, then)
    const idle = parked('2', 50)

    await closeNode({ trees: 1 })()

    expect([reused, idle].map(existsSync)).toEqual([true, false])
  })

  it('a tree git refused to remove leaves no worktree entry once its folder is deleted', async () => {
    const tree = parked('1', 90)
    const refusing = { ...gitWorktrees(repo), remove: () => {
      throw new Error('fatal: Directory not empty')
    } }

    await closeNode({ trees: 0 }, NO_LIVE_SESSION, refusing)()

    expect(removals()).toEqual([tree])
    expect(git(repo, ['worktree', 'list', '--porcelain'])).not.toContain(tree)
  })

  it('the pool is measured once per interval', async () => {
    const tick = closeNode({ trees: 0 })
    await tick()
    const late = parked('1', 10)
    await tick()
    expect(existsSync(late)).toBe(true)

    bench.clock.advance(HOUR_MS)
    await tick()
    expect(existsSync(late)).toBe(false)
  })

  it('a tree that cannot be deleted raises tree_left and still counts, and a failed pass is named', async () => {
    const stuck = parked('1', 90)
    const next = parked('2', 80)
    const isStuck = (tree: string): boolean => path.basename(tree).startsWith('1-')
    const refusing = { ...gitWorktrees(repo), remove: (tree: string) => {
      if (isStuck(tree))
        throw new Error('fatal: busy')
      gitWorktrees(repo).remove(tree)
    }, removeDirectory: (tree: string) => {
      if (isStuck(tree))
        throw new Error('EBUSY')
      gitWorktrees(repo).removeDirectory(tree)
    } }

    await closeNode({ trees: 1 }, NO_LIVE_SESSION, refusing)()

    const kept = leaving()
    expect(kept).toHaveLength(1)
    expect([stuck, next, ...kept].map(existsSync)).toEqual([false, false, true])
    expect(removals()).toEqual([next])
    expect(alarms()).toEqual([{ reason: CLOSE_BUS.treeLeft, path: kept[0], detail: 'fatal: busy; EBUSY' }])

    const third = parked('3', 70)
    await closeNode({ trees: 1 }, NO_LIVE_SESSION, refusing)()
    expect([third, ...kept].map(existsSync)).toEqual([false, true])

    let asked = 0
    const failing = { ...gitWorktrees(repo), linked: () => {
      asked += 1
      if (asked > 1)
        throw new Error('no list')
      return []
    } }
    await closeNode({ trees: 0 }, NO_LIVE_SESSION, failing)()
    expect(alarms().at(-1)).toEqual({ reason: CLOSE_BUS.treeLeft, path: busDir, detail: 'the pass over the tree pool failed: no list' })
  })

  it('both preflights cut their tree where the pool looks for it, and the live ceiling holds both limits', async () => {
    const kept = { ...gitWorktrees(repo), remove: () => {}, removeDirectory: () => {} }
    const seenByThePool = async (tree: string): Promise<boolean> => {
      aged(tree, 90)
      const real = realpathSync(tree)
      await closeNode({ trees: 0 }, NO_LIVE_SESSION, kept)()
      return removals().includes(real)
    }
    expect(await withWorktreeAsync(repo, 'HEAD', seenByThePool, new SetupTurns())).toBe(true)
    expect(withWorktree(repo, 'HEAD', tree => path.relative(tmpdir(), tree))).toMatch(/^ghosts-preflight-[^/]+\/tree$/)
    expect(TREE_POOL_CEILING).toEqual({ trees: 20, bytes: 16 * 1024 ** 3, everyMs: HOUR_MS })
  })
})
