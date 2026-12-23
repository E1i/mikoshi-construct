import type { LauncherAsk, StepEnd } from '../../ports/bin-launcher.js'
import { spawnSync } from 'node:child_process'
import { chmodSync, existsSync, linkSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import process from 'node:process'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { OWNER_WAIT_OPENED } from '../../core/events.js'
import { Rejection } from '../../core/stored-event.js'
import { launchArgv } from '../../nodes/launch/launch-starter.js'
import { killedAgainLine, killedLauncherPath, launcherOf, launcherWait, lifecycleEnd, openNotedLauncherWait, repairedLauncher, repairedStep, repeatedAfterAKill } from '../../ports/bin-launcher.js'
import { treePrPublisher } from '../../ports/tree-publish.js'
import { BusFakeStore, openBusWaitOnFakeStore } from '../bus/bus-fake.js'

const CARD = 3027
const TOOL = 'tool'
const RUNS_EVERY_TIME = 0
const roots: string[] = []
const dbs: DatabaseSync[] = []

afterEach(() => {
  vi.restoreAllMocks()
  for (const db of dbs.splice(0))
    db.close()
  for (const root of roots.splice(0))
    rmSync(root, { recursive: true, force: true })
})

interface Checkout { tree: string, launcher: string, inode: number, command: string, runs: () => number }

function checkout(kills: number): Checkout {
  const root = realpathSync(mkdtempSync(path.join(tmpdir(), 'bin-launcher-')))
  roots.push(root)
  const tree = path.join(root, 'it\'s a tree')
  const bin = path.join(tree, 'node_modules', '.bin')
  mkdirSync(bin, { recursive: true })
  writeFileSync(path.join(tree, 'package.json'), JSON.stringify({ scripts: { check: `NODE_ENV=test ${TOOL} --all`, both: `${TOOL} && ${TOOL}`, other: 'node other.js', build: TOOL, prepack: 'pnpm --silent build --silent', here: 'pnpm run there', there: 'pnpm here' } }))
  const launcher = path.join(bin, TOOL)
  const runs = path.join(root, 'runs')
  writeFileSync(runs, '')
  writeFileSync(launcher, `#!/bin/sh\necho run >> '${runs}'\n[ "$(wc -l < '${runs}')" -gt ${kills} ] || kill -9 $$\n`)
  chmodSync(launcher, 0o751)
  return { tree, launcher, inode: statSync(launcher).ino, command: `pnpm --dir '${tree.replaceAll('\'', '\'\\\'\'')}' --silent exec ${TOOL}`, runs: () => readFileSync(runs, 'utf8').split('\n').length - 1 }
}

function waitsOnTheFake(): { waits: (ask: LauncherAsk) => void, opened: () => Record<string, unknown>[] } {
  const { db } = new BusFakeStore(new DatabaseSync(':memory:'), Rejection)
  dbs.push(db)
  const open = openBusWaitOnFakeStore(Rejection)
  return {
    waits: ask => void open(db, [], '2026-12-21T10:00:00.000Z', 'worker:launch:1', { ...ask, lift: ask.lift }),
    opened: () => (db.prepare('SELECT payload FROM events WHERE type = ? ORDER BY id').all(OWNER_WAIT_OPENED) as { payload: string }[]).map(row => JSON.parse(row.payload) as Record<string, unknown>),
  }
}

function published(made: Checkout, waits: (ask: LauncherAsk) => void): void {
  treePrPublisher(made.command, path.dirname(made.tree), process.env, waits)(made.tree, CARD)
}

function sessionEnd(made: Checkout, treePr: string = made.command): { status: number | null, asks: LauncherAsk[] } {
  const launchDir = path.dirname(made.tree)
  const run = spawnSync('sh', launchArgv({ command: 'true', treePr, cardId: CARD, worktree: made.tree, report: path.join(launchDir, 'report.md'), exit: path.join(launchDir, 'exit.txt'), id: 's-1' }), { cwd: made.tree, encoding: 'utf8' })
  const asks: LauncherAsk[] = []
  openNotedLauncherWait(launchDir, CARD, ask => void asks.push(ask))
  expect(existsSync(killedLauncherPath(launchDir, CARD))).toBe(false)
  return { status: run.status, asks }
}

function expectSameContentInANewFile(made: Checkout, before: string): void {
  expect(readFileSync(made.launcher, 'utf8')).toBe(before)
  expect(statSync(made.launcher).mode & 0o777).toBe(0o751)
  expect(statSync(made.launcher).ino).not.toBe(made.inode)
  expect(readdirSync(path.dirname(made.launcher))).toEqual([TOOL])
}

describe('a launcher the host kills', () => {
  it('a launcher killed with 137 is recreated with the same content and the step is repeated once', () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {})
    const byTheBus = checkout(1)
    const bytes = readFileSync(byTheBus.launcher, 'utf8')
    const { waits, opened } = waitsOnTheFake()
    published(byTheBus, waits)
    expect(byTheBus.runs()).toBe(2)
    expectSameContentInANewFile(byTheBus, bytes)
    expect(opened()).toEqual([])
    expect(log).not.toHaveBeenCalled()

    const atTheSessionEnd = checkout(1)
    const own = readFileSync(atTheSessionEnd.launcher, 'utf8')
    expect(sessionEnd(atTheSessionEnd)).toEqual({ status: 0, asks: [] })
    expect(atTheSessionEnd.runs()).toBe(2)
    expectSameContentInANewFile(atTheSessionEnd, own)
  })

  it('a launcher killed again after the repair opens one owner wait that names the file and the 137', () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const made = checkout(100)
    const { waits, opened } = waitsOnTheFake()
    const end = sessionEnd(made)
    expect(end.status).toBe(137)
    expect(made.runs()).toBe(2)
    expect(end.asks).toHaveLength(1)
    waits(end.asks[0]!)
    published(made, waits)
    published(made, waits)
    expect(made.runs()).toBe(6)
    expect(opened()).toEqual([expect.objectContaining({ need: 'command', card: CARD, command: `pnpm --dir '${made.tree.replaceAll('\'', '\'\\\'\'')}' exec ${TOOL} --version`, lift: { on: ['owner-answer'] }, text: `the host killed the launcher ${made.launcher} (exit 137); the bus recreated it with the same content, and the repeated step ended with 137 again` })])
  })

  it('a launcher that runs, or fails by itself, is run once and keeps its file', () => {
    const made = checkout(RUNS_EVERY_TIME)
    const { waits, opened } = waitsOnTheFake()
    published(made, waits)
    expect(sessionEnd(made)).toEqual({ status: 0, asks: [] })
    expect(made.runs()).toBe(2)
    expect(sessionEnd(made, 'sh -c "exit 3"')).toEqual({ status: 3, asks: [] })
    expect(statSync(made.launcher).ino).toBe(made.inode)
    expect(opened()).toEqual([])
  })

  it('a 137 from anything else is repeated once, repairs nothing and opens no wait', () => {
    const made = checkout(RUNS_EVERY_TIME)
    const { waits, opened } = waitsOnTheFake()
    const step = vi.fn(() => ({ status: 137, signal: null }))
    expect(repeatedAfterAKill('node tree-pr.js', made.tree, CARD, step, waits).status).toBe(137)
    expect(step).toHaveBeenCalledTimes(2)
    expect(sessionEnd(made, 'sh -c "exit 137"')).toEqual({ status: 137, asks: [] })
    expect(statSync(made.launcher).ino).toBe(made.inode)
    expect(opened()).toEqual([])
  })

  it('a step ended by a signal is repeated and its launcher is not recreated', () => {
    const made = checkout(RUNS_EVERY_TIME)
    const step = vi.fn(() => ({ status: null, signal: 'SIGKILL' }))
    repeatedAfterAKill(made.command, made.tree, CARD, step, () => {
      throw new Error('no wait')
    })
    expect(step).toHaveBeenCalledTimes(2)
    expect(statSync(made.launcher).ino).toBe(made.inode)
  })

  it('a launcher that cannot be recreated is reported as such and leaves no other file', () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const made = checkout(RUNS_EVERY_TIME)
    chmodSync(path.dirname(made.launcher), 0o555)
    const repaired = repairedLauncher(made.command, made.tree, 137)
    chmodSync(path.dirname(made.launcher), 0o755)
    expect(repaired).toMatchObject({ file: made.launcher, recreated: false })
    expect(launcherWait(repaired!, 137, CARD)?.text).toContain('the bus could not recreate it')
    expect(readdirSync(path.dirname(made.launcher))).toEqual([TOOL])
  })
})

describe('a step repaired without a card', () => {
  function endingWith(...statuses: number[]): () => StepEnd {
    return () => ({ status: statuses.shift()!, signal: null })
  }

  it('returns the second result, and names nothing when the repeated step does not end with 137', () => {
    const made = checkout(RUNS_EVERY_TIME)
    expect(repairedStep('pnpm pack', made.tree, endingWith(137, 3))).toEqual({ end: { status: 3, signal: null }, killedAgain: null })
    expect(statSync(made.launcher).ino).not.toBe(made.inode)
    expect(killedAgainLine(null)).toBe('')
  })

  it.each([
    { status: 1, stderr: 'prepack: `tool` exited with exit status: 137', read: 137 },
    { status: 1, stderr: 'prepack: `tool` exited with signal: 9 (SIGKILL)', read: 137 },
    { status: 1, stderr: 'prepack: `tool` exited with exit status: 13', read: 1 },
    { status: 0, stderr: 'prepack: `tool` exited with exit status: 137', read: 0 },
  ])('a pnpm step that ended with $status and said "$stderr" is read as $read', ({ status, stderr, read }) => {
    const said = `Error: ERR_PNPM_EXECUTOR_LIFECYCLE_SCRIPT_FAILED\n${stderr}\n`
    expect(lifecycleEnd({ status, signal: null, stdout: null, stderr: said }).status).toBe(read)
    expect(lifecycleEnd({ status, signal: null, stdout: said, stderr: null }).status).toBe(read)
    expect(lifecycleEnd({ status, signal: null, stdout: null, stderr }).status).toBe(status)
  })

  it('names the launcher, its repair and the command that checks it when the repeated step ends with 137 again', () => {
    const made = checkout(RUNS_EVERY_TIME)
    const { end, killedAgain } = repairedStep('pnpm pack', made.tree, endingWith(137, 137))
    expect(end.status).toBe(137)
    expect(killedAgain).toMatchObject({ launcher: { file: made.launcher, recreated: true }, command: `pnpm --dir '${made.tree.replaceAll('\'', '\'\\\'\'')}' exec ${TOOL} --version` })
    expect(killedAgainLine(killedAgain)).toBe(`\n${killedAgain!.text}; check it with: ${killedAgain!.command}`)
    expect(killedAgain!.text).toContain(made.launcher)
  })
})

describe('the launcher a command starts through', () => {
  it.each([
    `pnpm exec ${TOOL} run a.test.ts -t 'one; two & "three"'`,
    `FORCE=1 pnpm --silent exec ${TOOL}`,
    `pnpm ${TOOL} --all`,
    'pnpm check',
    'pnpm run check',
    `node_modules/.bin/${TOOL} --all`,
  ])('%s starts through the launcher of its tree', (command) => {
    const made = checkout(RUNS_EVERY_TIME)
    expect(launcherOf(command, made.tree)?.file).toBe(made.launcher)
  })

  it('pnpm pack starts through the launcher its prepack script ends in', () => {
    const made = checkout(RUNS_EVERY_TIME)
    expect(launcherOf('pnpm pack --pack-destination /packs', made.tree)).toEqual({ tree: made.tree, name: TOOL, file: made.launcher })
    writeFileSync(path.join(made.tree, 'package.json'), JSON.stringify({ scripts: { pack: TOOL } }))
    expect(launcherOf('pnpm pack', made.tree)).toBeNull()
    expect(launcherOf('pnpm run pack', made.tree)?.file).toBe(made.launcher)
  })

  it('a script that is one pnpm command in another tree is followed into that tree', () => {
    const made = checkout(RUNS_EVERY_TIME)
    const outer = path.dirname(made.tree)
    writeFileSync(path.join(outer, 'package.json'), JSON.stringify({ scripts: { build: `pnpm --dir "${made.tree}" build` } }))
    expect(launcherOf('pnpm build', outer)?.file).toBe(made.launcher)
  })

  it.each(['pnpm here', 'pnpm run there'])('"%s" runs scripts that call each other and names no launcher', (command) => {
    expect(launcherOf(command, checkout(RUNS_EVERY_TIME).tree)).toBeNull()
  })

  it.each(['', 'node a.js', 'pnpm', 'pnpm install', 'pnpm exec absent', `pnpm exec ../.bin/${TOOL}`, 'pnpm other', 'pnpm both', `true && pnpm exec ${TOOL}`, `pnpm exec ${TOOL} | cat`, `/elsewhere/node_modules/.bin/${TOOL}`])('"%s" names no launcher', (command) => {
    expect(launcherOf(command, checkout(RUNS_EVERY_TIME).tree)).toBeNull()
  })

  it('a link, and a node_modules that is another tree\'s, are not touched', () => {
    const made = checkout(RUNS_EVERY_TIME)
    const outside = path.join(path.dirname(made.tree), 'outside')
    linkSync(made.launcher, outside)
    symlinkSync(outside, path.join(path.dirname(made.launcher), 'linked'))
    expect(launcherOf('pnpm exec linked', made.tree)).toBeNull()

    const borrowing = path.join(path.dirname(made.tree), 'borrowing')
    mkdirSync(borrowing)
    symlinkSync(path.join(made.tree, 'node_modules'), path.join(borrowing, 'node_modules'))
    expect(existsSync(path.join(borrowing, 'node_modules', '.bin', TOOL))).toBe(true)
    expect(launcherOf(`pnpm exec ${TOOL}`, borrowing)).toBeNull()
  })
})
