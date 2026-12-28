import type { ShiftTask } from '../../../src/card/task-file.js'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, describe, expect, it } from 'vitest'
import { DEFAULT_WORKTREE_HOME, WORKTREE_HOME_VARIABLE, worktreeHome } from '../../../.claude/hooks/tab-window.mjs'
import { CARD_ADMITTED, CARD_DROPPED, CARD_STARTED, writtenBeforeHistoryEnds } from '../../core/events/events.js'
import { Rejection } from '../../core/events/stored-event.js'
import { busDirOf } from '../../core/layout/bus-path.js'
import { cardTreeSweep } from '../../nodes/close/ended-card-trees.js'
import { EXIT_REQUEST_VARIABLE, LOOP_PID_VARIABLE, WINDOW_VARIABLE } from '../../ports/session.js'
import { claudeClient } from '../client/claude-client.js'
import { openingItsDirectory } from './bus-fake-dirs.js'
import { busOnFakeStore, busWorktreeHomeOf as busWorktreeHome, cardTreeOnFakeStore, closeBusOnFakeStore, decisionEventReadsOnFakeStore, ladderTreeOnFakeStore, readOnlyPortOnFakeStore, recutBusOnFakeStore, starterPortsOnFakeStore, windowRequestBusOnFakeStore } from './bus-fake.js'
import { closeRepositoriesOnTheFake } from './close-detection.js'
import { BUS_CONTRACT, projectionsOnTheFake as busProjections, cardBusOnTheFake, LAUNCH_BUS } from './merge-bench.js'
import { realRequestTools } from './window-requests-on.js'

const { appendEvent, openBus, reduce } = openingItsDirectory(busOnFakeStore(DatabaseSync, Rejection))
const portAt = readOnlyPortOnFakeStore(existsSync, BUS_CONTRACT.openReadOnly)
const cardTree = cardTreeOnFakeStore(Rejection, { oldHome: DEFAULT_WORKTREE_HOME, exists: existsSync, portAt })
const CLOSE_BUS = closeBusOnFakeStore(Rejection, { contract: BUS_CONTRACT, readOnlyPortAt: portAt, worktreeHome, writtenBeforeHistoryEnds })
const REQUEST_TOOLS_BUS = { ...recutBusOnFakeStore(Rejection, BUS_CONTRACT, cardBusOnTheFake), ...windowRequestBusOnFakeStore(Rejection, { contract: BUS_CONTRACT, cardBusOf: cardBusOnTheFake, launch: LAUNCH_BUS }) }
const DECISION_READS = decisionEventReadsOnFakeStore(DatabaseSync, Rejection)
const DROPPED = 6
const SWEEPER_TS = '2026-11-01T10:00:00.000Z'

function sweepRoots(env: NodeJS.ProcessEnv, bus: string, repo: string): readonly string[] {
  return CLOSE_BUS.cardTreeRoots(env, bus, repo).homes
}

function droppedCardIn(bus: string, tree: string): DatabaseSync {
  const db = openBus(bus)
  appendEvent(db, { ts: SWEEPER_TS, type: CARD_ADMITTED, actor: 'worker:intake:window', cardId: DROPPED, pr: null, head: null, dedupeKey: `${CARD_ADMITTED}:${DROPPED}`, payload: { card: `#${DROPPED} part [implement/netwatch/S/cheap/auto] · depends — · blocks —`, lane: null, decision: 'auto', contour: 'cheap', depends: [] }, legacy: false })
  appendEvent(db, { ts: SWEEPER_TS, type: CARD_STARTED, actor: 'worker:launch:earlier', cardId: DROPPED, pr: null, head: null, dedupeKey: `${CARD_STARTED}:${DROPPED}`, payload: { session: `s-${DROPPED}`, worktree: tree, branch: `feat/card-${DROPPED}`, base: 'f'.repeat(40), pid: 1, pgid: 1 }, legacy: false })
  appendEvent(db, { ts: SWEEPER_TS, type: CARD_DROPPED, actor: 'worker:intake:window', cardId: DROPPED, pr: null, head: null, dedupeKey: `${CARD_DROPPED}:${DROPPED}`, payload: { lane: 'dropped', reason: 'superseded' }, legacy: false })
  reduce(db, 'pending', busProjections())
  return db
}

function sweptTrees(bus: string, repo: string, tree: string): string[] {
  mkdirSync(tree, { recursive: true })
  const db = droppedCardIn(bus, tree)
  const removed: string[] = []
  const git = {
    linked: () => [tree],
    status: () => '',
    save: () => ({ patch: null, branch: null }),
    remove: (each: string) => {
      removed.push(each)
    },
    deleteBranch: () => {},
    removeDirectory: () => {},
    prune: () => {},
    park: () => null,
    take: () => false,
    forgetDeadMoves: () => {},
  }
  try {
    cardTreeSweep(closeRepositoriesOnTheFake(CLOSE_BUS, db), {}, bus, repo, git, () => new Date(SWEEPER_TS), () => ({ kind: 'listed', cwds: [] })).free()
  }
  finally {
    db.close()
  }
  return removed
}

const roots: string[] = []

function newRoot(): string {
  const root = mkdtempSync(path.join(tmpdir(), 'trees-per-bus-'))
  roots.push(root)
  return root
}

afterEach(() => {
  for (const root of roots.splice(0))
    rmSync(root, { recursive: true, force: true })
})

describe('card trees per bus', () => {
  it('gives card 2 of two buses two different paths, each under its own bus directory', () => {
    const root = newRoot()
    const oldHome = path.join(root, 'old')
    const first = path.join(root, '.construct', 'a--one', 'bus.db')
    const second = path.join(root, '.construct', 'b--two', 'bus.db')
    const treeA = cardTree({}, first, '2', oldHome)
    const treeB = cardTree({}, second, '2', oldHome)
    expect(treeA).toBe(path.join(busDirOf(first), 'worktrees', '2'))
    expect(treeB).toBe(path.join(busDirOf(second), 'worktrees', '2'))
    expect(treeA).not.toBe(treeB)
    expect(path.basename(treeA)).toBe('2')
  })

  it('a second bus gets its own tree for card 1 while the old mc-1 exists', () => {
    const root = newRoot()
    const oldHome = path.join(root, 'worktrees')
    mkdirSync(path.join(oldHome, 'mc-1'), { recursive: true })
    const bus = path.join(root, 'E1i--clone', 'bus.db')
    openBus(bus).close()
    expect(cardTree({}, bus, '1', oldHome)).toBe(path.join(busDirOf(bus), 'worktrees', '1'))
  })

  it('the old mikoshi-construct bus keeps the old path of a card it already started', () => {
    const root = newRoot()
    const oldHome = path.join(root, 'worktrees')
    mkdirSync(path.join(oldHome, 'mc-2'), { recursive: true })
    const oldBus = path.join(root, 'bus.db')
    expect(cardTree({}, oldBus, '2', oldHome)).toBe(path.join(oldHome, 'mc-2'))
    expect(cardTree({}, oldBus, '3', oldHome)).toBe(path.join(busDirOf(oldBus), 'worktrees', '3'))
  })

  it('a card whose card.started on this bus names the old path keeps it', () => {
    const root = newRoot()
    const oldHome = path.join(root, 'worktrees')
    mkdirSync(path.join(oldHome, 'mc-3'), { recursive: true })
    mkdirSync(path.join(oldHome, 'mc-4'), { recursive: true })
    const bus = path.join(root, 'E1i--clone', 'bus.db')
    const db = openBus(bus)
    appendEvent(db, { ts: '2026-10-26T12:00:00.000Z', type: CARD_STARTED, actor: 'worker:launch:launch-1', cardId: 3, pr: null, head: null, dedupeKey: `${CARD_STARTED}:3`, payload: { session: 'card-session-3', worktree: path.join(oldHome, 'mc-3'), branch: 'feat/card-3', base: 'a'.repeat(40) }, legacy: false })
    db.close()
    expect(cardTree({}, bus, '3', oldHome)).toBe(path.join(oldHome, 'mc-3'))
    expect(cardTree({}, bus, '4', oldHome)).toBe(path.join(busDirOf(bus), 'worktrees', '4'))
  })

  it('lets CONSTRUCT_WORKTREE_HOME override the root, keeping the mc- name', () => {
    const root = newRoot()
    const bus = path.join(root, '.construct', 'a--one', 'bus.db')
    expect(cardTree({ [WORKTREE_HOME_VARIABLE]: '/elsewhere/trees' }, bus, '2', path.join(root, 'old'))).toBe(path.join('/elsewhere/trees', 'mc-2'))
  })

  it('the launch ladder looks for the card tree under the bus it serves', () => {
    const root = newRoot()
    const bus = path.join(root, '.construct', 'a--one', 'bus.db')
    const tree = path.join(busDirOf(bus), 'worktrees', '987654')
    const task = { card: { id: 987654 } } as ShiftTask
    const ladderTree = ladderTreeOnFakeStore(existsSync, {}, bus, cardTree)
    expect(ladderTree(task)).toBeNull()
    mkdirSync(tree, { recursive: true })
    expect(ladderTree(task)).toBe(tree)
  })

  it('the launch root cuts, the ladder steps read and the spool sweeps the trees of the bus path they are given', () => {
    const sourceOf = (file: string): string => readFileSync(path.resolve(import.meta.dirname, '../..', file), 'utf8')
    const launch = sourceOf('nodes/launch/launch-root.ts')
    expect(launch).toContain('const worktree = LAUNCH_BUS.cardTree(env, busPath, String(task.card.id))')
    expect(launch).toContain('const tree = LAUNCH_BUS.cardTree(env, busPath, String(task.card.id))\n      return existsSync(tree) ? tree : null')
    expect(sourceOf('supervisor/composition.ts')).toContain('return { homes: cardTreeRoots(env, busPath, repo).homes, spool: GATE_RUN_SPOOL }')
  })

  it('the launch cut returns the per-bus tree of the bus it serves', () => {
    const root = newRoot()
    const repo = path.join(root, 'repo')
    mkdirSync(repo)
    writeFileSync(path.join(repo, 'package.json'), JSON.stringify({ scripts: { 'task:start': 'node -e 0' } }))
    const bus = path.join(root, '.construct', 'a--one', 'bus.db')
    const ports = starterPortsOnFakeStore({ client: claudeClient, cut: {
      env: { ...process.env, [WORKTREE_HOME_VARIABLE]: '' },
      busPath: bus,
      windowMarks: [WINDOW_VARIABLE, LOOP_PID_VARIABLE, EXIT_REQUEST_VARIABLE],
      taskStart: (args, env) => execFileSync('pnpm', args, { cwd: repo, env, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }),
    } })
    const task = { card: { id: 987654, line: '#987654 x' }, branch: 'feat/x' } as ShiftTask
    expect(ports.cut(task)).toBe(path.join(busDirOf(bus), 'worktrees', '987654'))
  })

  it('the window request tools name the per-bus tree of the bus they serve', () => {
    const root = newRoot()
    const bus = path.join(root, '.construct', 'a--one', 'bus.db')
    const db = openBus(bus)
    const tools = realRequestTools(REQUEST_TOOLS_BUS, db, bus, path.join(root, 'repo'), {}, busProjections(), DECISION_READS)
    expect(tools.treeOf(987654)).toBe(path.join(busDirOf(bus), 'worktrees', '987654'))
    db.close()
  })

  it.each([
    ['the override', { [WORKTREE_HOME_VARIABLE]: '/elsewhere/trees' }, false],
    ['the old home', {}, true],
    ['the per-bus default', {}, false],
  ] as const)('every tree cardTree gives under %s lies in a close sweep root', (_case, env, oldExists) => {
    const root = newRoot()
    const bus = path.join(root, '.construct', 'a--one', 'bus.db')
    const tree = cardTree(env, bus, '5', DEFAULT_WORKTREE_HOME, () => oldExists)
    expect(sweepRoots(env, bus, path.join(root, 'repo'))).toContain(path.dirname(tree))
  })

  it('the close sweep roots hold the per-bus worktrees, the old home and the override when set', () => {
    const root = newRoot()
    const bus = path.join(root, '.construct', 'a--one', 'bus.db')
    const repo = path.join(root, 'repo')
    const perBus = busWorktreeHome(bus)
    expect(perBus).toBe(path.join(busDirOf(bus), 'worktrees'))
    expect(sweepRoots({}, bus, repo)).toEqual(expect.arrayContaining([perBus, DEFAULT_WORKTREE_HOME, root]))
    expect(sweepRoots({ [WORKTREE_HOME_VARIABLE]: '/elsewhere/trees' }, bus, repo)).toEqual(expect.arrayContaining(['/elsewhere/trees', perBus, DEFAULT_WORKTREE_HOME]))
  })

  it('the close sweep frees a bare-id tree of an ended card in the per-bus worktrees and in no other root', () => {
    const root = realpathSync(newRoot())
    const bus = path.join(root, '.construct', 'a--one', 'bus.db')
    const repo = path.join(root, 'repo')
    const perBusTree = path.join(busDirOf(bus), 'worktrees', String(DROPPED))
    expect(sweptTrees(bus, repo, perBusTree)).toEqual([perBusTree])
    const otherBus = path.join(root, '.construct', 'a--two', 'bus.db')
    const besideTheRepo = path.join(root, String(DROPPED))
    expect(sweptTrees(otherBus, repo, besideTheRepo)).toEqual([])
  })
})
