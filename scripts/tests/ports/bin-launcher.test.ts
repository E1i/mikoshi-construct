import type { LauncherAsk, StepEnd } from '../../ports/bin-launcher.js'
import { spawn, spawnSync } from 'node:child_process'
import { chmodSync, existsSync, linkSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import process from 'node:process'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { vitestRun } from '../../cli/check-matrix.js'
import { spawnInherited } from '../../cli/slot.js'
import { OWNER_WAIT_OPENED } from '../../core/events/events.js'
import { Rejection } from '../../core/events/stored-event.js'
import { runPnpmCommand } from '../../ladder/install.js'
import { launchArgv } from '../../nodes/launch/launch-starter.js'
import { killedAgainLine, killedLauncherPath, launcherOf, launcherWait, launchLine, lifecycleEnd, openNotedLauncherWait, repairedLauncher, repairedRun, repairedStep, repeatedAfterAKill } from '../../ports/bin-launcher.js'
import { treePrPublisher } from '../../ports/tree-publish.js'
import { HELD_VARIABLE, LOCK_DIR_VARIABLE } from '../../quality/lock.js'
import { BusFakeStore, openBusWaitOnFakeStore } from '../bus/bus-fake.js'

const CARD = 3027
const TOOL = 'tool'
const RUNS_EVERY_TIME = 0
const roots: string[] = []
const dbs: DatabaseSync[] = []

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllEnvs()
  for (const db of dbs.splice(0))
    db.close()
  for (const root of roots.splice(0))
    rmSync(root, { recursive: true, force: true })
})

interface Checkout { tree: string, launcher: string, inode: number, command: string, runs: () => number }

function checkout(kills: number, name = TOOL): Checkout {
  const root = realpathSync(mkdtempSync(path.join(tmpdir(), 'bin-launcher-')))
  roots.push(root)
  const tree = path.join(root, 'it\'s a tree')
  const bin = path.join(tree, 'node_modules', '.bin')
  mkdirSync(bin, { recursive: true })
  writeFileSync(path.join(tree, 'package.json'), JSON.stringify({ scripts: { check: `NODE_ENV=test ${TOOL} --all`, both: `${TOOL} && ${TOOL}`, other: 'node other.js', build: TOOL, prepack: 'pnpm --silent build --silent', here: 'pnpm run there', there: 'pnpm here' } }))
  const launcher = path.join(bin, name)
  const runs = path.join(root, 'runs')
  writeFileSync(runs, '')
  writeFileSync(launcher, `#!/bin/sh\necho run >> '${runs}'\n[ "$(wc -l < '${runs}')" -gt ${kills} ] || kill -9 $$\n`)
  chmodSync(launcher, 0o751)
  return { tree, launcher, inode: statSync(launcher).ino, command: `pnpm --dir '${tree.replaceAll('\'', '\'\\\'\'')}' --silent exec ${name}`, runs: () => readFileSync(runs, 'utf8').split('\n').length - 1 }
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
  const run = spawnSync('sh', launchArgv({ command: 'true', treePr, cardId: CARD, worktree: made.tree, report: path.join(launchDir, 'report.md'), exit: path.join(launchDir, 'exit.txt') }, []), { cwd: made.tree, encoding: 'utf8' })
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

  it('a step ended by SIGKILL with no status is repeated once, its launcher is recreated, and a second kill opens the wait', () => {
    const made = checkout(RUNS_EVERY_TIME)
    const { waits, opened } = waitsOnTheFake()
    const step = vi.fn(() => ({ status: null, signal: 'SIGKILL' }))
    expect(repeatedAfterAKill(made.command, made.tree, CARD, step, waits)).toEqual({ status: 137, signal: null })
    expect(step).toHaveBeenCalledTimes(2)
    expect(statSync(made.launcher).ino).not.toBe(made.inode)
    expect(opened()).toEqual([expect.objectContaining({ need: 'command', card: CARD, text: expect.stringContaining(`the host killed the launcher ${made.launcher} (exit 137)`) })])
  })

  it('a launcher that cannot be recreated is reported as such and leaves no other file', () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const made = checkout(RUNS_EVERY_TIME)
    chmodSync(path.dirname(made.launcher), 0o555)
    const repaired = repairedLauncher(made.command, made.tree, 137)
    chmodSync(path.dirname(made.launcher), 0o755)
    expect(repaired).toMatchObject({ file: made.launcher, recreated: false })
    expect(launcherWait(repaired!, 137, CARD)?.question.text).toContain('the bus could not recreate it')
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

  it('a kill pnpm names is read as a kill wherever pnpm wraps the line', () => {
    const wraps = ['exited with exit status: 137', 'exited with signal: 9 (SIGKILL)'].flatMap((ending) => {
      const words = ending.split(' ')
      return words.map((_, at) => `prepack: \`tool\` ${words.slice(0, at).join(' ')}\n      ${words.slice(at).join(' ')}`)
    })
    const read = wraps.map(said => lifecycleEnd({ status: 1, signal: null, stdout: null, stderr: `Error: ERR_PNPM_EXECUTOR_LIFECYCLE_SCRIPT_FAILED\n${said}\n` }).status)
    expect(read).toEqual(wraps.map(() => 137))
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

describe('a step that does not block, repaired the same way', () => {
  const KILLED: StepEnd = { status: 137, signal: null }

  it('repeats a killed step once and recreates its launcher', async () => {
    const made = checkout(RUNS_EVERY_TIME)
    const step = vi.fn(async (): Promise<StepEnd> => step.mock.calls.length === 1 ? KILLED : { status: 3, signal: null })
    expect(await repairedRun(made.command, made.tree, step)).toEqual({ end: { status: 3, signal: null }, killedAgain: null })
    expect(step).toHaveBeenCalledTimes(2)
    expect(statSync(made.launcher).ino).not.toBe(made.inode)
  })

  it('names the launcher when the repeated step is killed too', async () => {
    const made = checkout(RUNS_EVERY_TIME)
    const step = vi.fn(async () => KILLED)
    const { end, killedAgain } = await repairedRun(made.command, made.tree, step)
    expect(end).toEqual(KILLED)
    expect(step).toHaveBeenCalledTimes(2)
    expect(killedAgain?.launcher.file).toBe(made.launcher)
  })

  it('a killed step that starts through no launcher is not repeated, so a wrapper leaves the repeat to the one inside it', async () => {
    const made = checkout(RUNS_EVERY_TIME)
    const step = vi.fn(async () => KILLED)
    expect(await repairedRun('node wrapper.js', made.tree, step)).toEqual({ end: KILLED, killedAgain: null })
    expect(step).toHaveBeenCalledTimes(1)
  })

  it.each([
    { why: 'an aborted run', end: KILLED, aborted: true },
    { why: 'a run that failed by itself', end: { status: 1, signal: null }, aborted: false },
  ])('$why is not repeated and its launcher is kept', async ({ end, aborted }) => {
    const made = checkout(RUNS_EVERY_TIME)
    const step = vi.fn(async (): Promise<StepEnd> => end)
    expect(await repairedRun(made.command, made.tree, step, () => aborted)).toEqual({ end, killedAgain: null })
    expect(step).toHaveBeenCalledTimes(1)
    expect(statSync(made.launcher).ino).toBe(made.inode)
  })
})

describe('the line a started program is repaired by', () => {
  it.each([
    { argv: ['pnpm', 'exec', TOOL], line: `'pnpm' 'exec' '${TOOL}'` },
    { argv: [TOOL, 'it\'s'], line: `'pnpm' 'exec' '${TOOL}' 'it'\\''s'` },
    { argv: [`node_modules/.bin/${TOOL}`], line: `'node_modules/.bin/${TOOL}'` },
  ])('$argv is read as $line, which names the launcher', ({ argv, line }) => {
    const made = checkout(RUNS_EVERY_TIME)
    expect(launchLine(argv)).toBe(line)
    expect(launcherOf(line, made.tree)?.file).toBe(made.launcher)
  })

  it('a step ended by SIGKILL with no status, as a killed pnpm ends on Linux, recreates its launcher and ends with 137', async () => {
    const made = checkout(RUNS_EVERY_TIME)
    const ends: StepEnd[] = [{ status: null, signal: 'SIGKILL' }, { status: 0, signal: null }]
    expect(repairedStep(made.command, made.tree, () => ends.shift()!)).toEqual({ end: { status: 0, signal: null }, killedAgain: null })
    expect(statSync(made.launcher).ino).not.toBe(made.inode)

    const lost = checkout(RUNS_EVERY_TIME)
    const again = await repairedRun(lost.command, lost.tree, async () => ({ status: null, signal: 'SIGKILL' }))
    expect(again.end).toEqual({ status: 137, signal: null })
    expect(again.killedAgain?.launcher.file).toBe(lost.launcher)

    const stopped = checkout(RUNS_EVERY_TIME)
    let starts = 0
    expect(repairedStep(stopped.command, stopped.tree, () => ({ status: null, signal: 'SIGTERM', starts: ++starts }))).toEqual({ end: { status: null, signal: 'SIGTERM', starts: 1 }, killedAgain: null })
    expect(statSync(stopped.launcher).ino).toBe(stopped.inode)
  })
})

describe('the starts that go through the repair', () => {
  const REPO_ROOT = path.resolve(import.meta.dirname, '..', '..', '..')
  const TSX_LOADER = import.meta.resolve('tsx')

  const LOCK = 'scripts/quality/lock.ts'
  const RUN = 'scripts/scratch/run.ts'

  function wrapperArgs(scripts: readonly string[]): string[] {
    return [...scripts.flatMap((script, at) => [...(at === 0 ? [] : [process.execPath]), '--import', TSX_LOADER, path.join(REPO_ROOT, script)]), TOOL]
  }

  function wrapperEnv(made: Checkout): NodeJS.ProcessEnv {
    const { [HELD_VARIABLE]: _held, ...env } = process.env
    return { ...env, [LOCK_DIR_VARIABLE]: path.join(path.dirname(made.tree), 'lock'), PATH: `${path.dirname(made.launcher)}${path.delimiter}${process.env.PATH}` }
  }

  function wrapped(made: Checkout, ...scripts: string[]): { status: number | null, stderr: string } {
    return spawnSync(process.execPath, wrapperArgs(scripts), { cwd: made.tree, encoding: 'utf8', env: wrapperEnv(made) })
  }

  function endsWith137WhenStopped(file: string, made: Checkout): void {
    const runs = path.join(path.dirname(made.tree), 'runs')
    writeFileSync(file, `#!/bin/sh\ntrap 'exit 137' TERM\necho run >> '${runs}'\n[ "$(wc -l < '${runs}')" -lt 2 ] || exit 0\nwhile :; do sleep 0.05; done\n`, { mode: 0o755 })
  }

  async function started(made: Checkout): Promise<void> {
    await vi.waitFor(() => expect(made.runs()).toBe(1), { timeout: 20_000, interval: 20 })
  }

  it.each([LOCK, RUN])('%s recreates the killed launcher it starts by its bare name', (script) => {
    const made = checkout(1)
    const { status, stderr } = wrapped(made, script)
    expect(status, stderr).toBe(0)
    expect(made.runs()).toBe(2)
    expect(statSync(made.launcher).ino).not.toBe(made.inode)

    const lost = checkout(100)
    const again = wrapped(lost, script)
    expect(again.status).toBe(137)
    expect(again.stderr).toContain(`the host killed the launcher ${lost.launcher}`)
    expect(lost.runs()).toBe(2)
  })

  it('wrappers around wrappers repeat a launcher that is always killed once and say so once', () => {
    const lost = checkout(100)
    const { status, stderr } = wrapped(lost, LOCK, RUN)
    expect(status, stderr).toBe(137)
    expect(lost.runs()).toBe(2)
    expect(stderr.split('ended with 137 again')).toHaveLength(2)
  })

  it('a run stopped by a forwarded signal is not started again, even when it ends with 137', async () => {
    const made = checkout(RUNS_EVERY_TIME)
    endsWith137WhenStopped(made.launcher, made)
    const wrapper = spawn(process.execPath, wrapperArgs([RUN]), { cwd: made.tree, env: wrapperEnv(made), stdio: 'ignore' })
    const ended = new Promise<number | null>(resolve => wrapper.once('close', resolve))
    await started(made)
    wrapper.kill('SIGTERM')
    expect(await ended).toBe(137)
    expect(made.runs()).toBe(1)
    expect(statSync(made.launcher).ino).toBe(made.inode)
  })

  it('the slot recreates the killed launcher of the command it is given', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {})
    const made = checkout(1)
    expect(await spawnInherited(['pnpm', '--dir', made.tree, 'exec', TOOL])).toBe(0)
    expect(made.runs()).toBe(2)
    expect(statSync(made.launcher).ino).not.toBe(made.inode)
    expect(log).not.toHaveBeenCalled()

    const lost = checkout(100)
    expect(await spawnInherited(['pnpm', '--dir', lost.tree, 'exec', TOOL])).toBe(137)
    expect(log).toHaveBeenCalledWith(expect.stringContaining(`the host killed the launcher ${lost.launcher}`))
  })

  it('the pnpm runner of the ladder recreates the killed launcher and says when it is killed again', () => {
    const made = checkout(1)
    expect(runPnpmCommand(made.tree, ['exec', TOOL])).toMatchObject({ code: 0 })
    expect(statSync(made.launcher).ino).not.toBe(made.inode)

    const lost = checkout(100)
    const again = runPnpmCommand(lost.tree, ['exec', TOOL])
    expect(again.code).toBe(137)
    expect(again.stderr).toContain(`the host killed the launcher ${lost.launcher}`)
  })

  it('a mutation test killed once is judged by its second run, and one killed twice is an error and no kill', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {})
    const never = new AbortController().signal
    const made = checkout(1, 'vitest')
    expect(await vitestRun(made.tree, 'a.test.ts', never)).toBe('passed')
    expect(made.runs()).toBe(2)
    expect(statSync(made.launcher).ino).not.toBe(made.inode)
    expect(log).not.toHaveBeenCalled()

    const lost = checkout(100, 'vitest')
    expect(await vitestRun(lost.tree, 'a.test.ts', never)).toBe('error')
    expect(log).toHaveBeenCalledWith(expect.stringContaining(`the host killed the launcher ${lost.launcher}`))
  })

  it('an aborted mutation test is interrupted and is not started again', async () => {
    const made = checkout(100, 'vitest')
    expect(await vitestRun(made.tree, 'a.test.ts', AbortSignal.abort())).toBe('interrupted')
    expect(made.runs()).toBeLessThan(2)
    expect(statSync(made.launcher).ino).toBe(made.inode)
  })

  it('a mutation test aborted after its start is interrupted and not repeated, even when it ends with 137', async () => {
    const made = checkout(RUNS_EVERY_TIME, 'vitest')
    const programs = path.join(path.dirname(made.tree), 'programs')
    mkdirSync(programs)
    endsWith137WhenStopped(path.join(programs, 'pnpm'), made)
    vi.stubEnv('PATH', `${programs}${path.delimiter}${process.env.PATH}`)
    const abort = new AbortController()
    const run = vitestRun(made.tree, 'a.test.ts', abort.signal)
    await started(made)
    abort.abort()
    expect(await run).toBe('interrupted')
    expect(made.runs()).toBe(1)
    expect(statSync(made.launcher).ino).toBe(made.inode)
  })

  it('a mutation test that never started is an error and no kill', async () => {
    const made = checkout(RUNS_EVERY_TIME, 'vitest')
    vi.stubEnv('PATH', path.join(made.tree, 'no-programs'))
    expect(await vitestRun(made.tree, 'a.test.ts', new AbortController().signal)).toBe('error')
    expect(made.runs()).toBe(0)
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
