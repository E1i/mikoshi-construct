import type { Pty, PtyModule, PtySpawnOptions, ShellSocket } from '../../src/commands/board/pty.js'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { KEPT_BOARD_VARIABLE } from '../../src/commands/board/opener.js'
import { ATTACH_WINDOW_MS, CLOSE_MARK, FIRST_SIZE, loadNodePty, NODE_PTY, nodePtyLoader, OwnerShells, RECENT_SCREEN_CHARS, RecentScreen, RESIZE_MARK, resizeOf, shellFor, TERMINAL_NAME, unrefTimeout } from '../../src/commands/board/pty.js'
import { SHELL_EXIT_CODE, SHELL_TAKEN_CODE } from '../../src/commands/board/server.js'
import { PLAIN_LORE } from '../../src/ui/lore/index.js'

const PTY_SOURCE = readFileSync(path.resolve(import.meta.dirname, '../../src/commands/board/pty.ts'), 'utf8')
const FOLDER = '/work/vedeti-memorial'
const SHELL_ID = 'shell-1'
const COLOURS = { CLICOLOR: '1', COLORTERM: 'truecolor' }

class FakePty implements Pty {
  readonly written: string[] = []
  readonly sizes: [number, number][] = []
  killed = false
  private data: ((data: string) => void)[] = []
  private exits: ((exit: { exitCode: number }) => void)[] = []

  onData(listener: (data: string) => void) {
    this.data.push(listener)
    return {
      dispose: () => {
        this.data = this.data.filter(other => other !== listener)
      },
    }
  }

  onExit(listener: (exit: { exitCode: number }) => void) {
    this.exits.push(listener)
    return {
      dispose: () => {
        this.exits = this.exits.filter(other => other !== listener)
      },
    }
  }

  write(data: string): void {
    this.written.push(data)
  }

  resize(cols: number, rows: number): void {
    this.sizes.push([cols, rows])
  }

  kill(): void {
    this.killed = true
  }

  get dataListeners(): number {
    return this.data.length
  }

  emit(data: string): void {
    this.data.forEach(listener => listener(data))
  }

  exit(): void {
    this.exits.forEach(listener => listener({ exitCode: 0 }))
  }
}

class FakeSocket implements ShellSocket {
  readonly sent: string[] = []
  closed = false
  code: number | undefined
  private listeners = new Map<string, ((data?: unknown) => void)[]>()

  send(data: string): void {
    this.sent.push(data)
  }

  close(code?: number): void {
    this.closed = true
    this.code = code
  }

  on(event: 'message' | 'close', listener: (data?: unknown) => void): void {
    this.listeners.set(event, [...this.listeners.get(event) ?? [], listener])
  }

  fire(event: 'message' | 'close', data?: unknown): void {
    this.listeners.get(event)?.forEach(listener => listener(data))
  }
}

function spawning(): { module: PtyModule, spawned: { file: string, args: string[], options: PtySpawnOptions, pty: FakePty }[] } {
  const spawned: { file: string, args: string[], options: PtySpawnOptions, pty: FakePty }[] = []
  return {
    spawned,
    module: {
      spawn: (file, args, options) => {
        const pty = new FakePty()
        spawned.push({ file, args, options, pty })
        return pty
      },
    },
  }
}

describe('the OS adapter picks the owner\'s default shell', () => {
  it('takes $SHELL on darwin and linux, whatever it names, and never a hard-coded zsh', () => {
    expect(shellFor('darwin', { SHELL: '/opt/homebrew/bin/fish' })).toEqual({ file: '/opt/homebrew/bin/fish', args: ['-l'] })
    expect(shellFor('linux', { SHELL: '/bin/bash' })).toEqual({ file: '/bin/bash', args: ['-l'] })
    expect(shellFor('darwin', {}).file).toBe('/bin/sh')
    expect(shellFor('linux', { SHELL: '' }).file).toBe('/bin/sh')
    expect(PTY_SOURCE).not.toMatch(/zsh/)
  })

  it('takes PowerShell on win32 where it is installed, and cmd from ComSpec where it is not', () => {
    expect(shellFor('win32', { PSModulePath: 'C:\\Program Files\\PowerShell\\Modules', ComSpec: 'C:\\Windows\\system32\\cmd.exe' }).file).toBe('powershell.exe')
    expect(shellFor('win32', { ComSpec: 'C:\\Windows\\system32\\cmd.exe' }).file).toBe('C:\\Windows\\system32\\cmd.exe')
    expect(shellFor('win32', {}).file).toBe('cmd.exe')
    expect(shellFor('win32', { SHELL: '/usr/bin/bash' }).file).toBe('cmd.exe')
  })
})

async function spawnedWith(platform: NodeJS.Platform, env: NodeJS.ProcessEnv): Promise<{ file: string, args: string[], env: NodeJS.ProcessEnv }> {
  const { module, spawned } = spawning()
  await new OwnerShells({ folder: FOLDER, platform, env }, async () => module, () => SHELL_ID).open()
  const [{ file, args, options }] = spawned
  return { file, args, env: options.env }
}

describe('the owner\'s shell reads the profile and prints colour', () => {
  it('a posix shell starts as a login shell and a windows shell keeps its arguments', async () => {
    for (const platform of ['darwin', 'linux'] as const) {
      expect(await spawnedWith(platform, { SHELL: '/bin/zsh' })).toMatchObject({ file: '/bin/zsh', args: ['-l'] })
      expect(await spawnedWith(platform, { SHELL: '' })).toMatchObject({ file: '/bin/sh', args: ['-l'] })
    }
    expect(await spawnedWith('win32', { PSModulePath: 'C:\\Modules' })).toMatchObject({ file: 'powershell.exe', args: ['-NoLogo'] })
    expect(await spawnedWith('win32', { PSModulePath: '' })).toMatchObject({ file: 'cmd.exe', args: [] })
  })

  it('each missing colour variable is added on its own, none with NO_COLOR set, and never on windows', async () => {
    const expected: [NodeJS.ProcessEnv, NodeJS.ProcessEnv][] = [
      [{}, COLOURS],
      [{ CLICOLOR: '', COLORTERM: '', NO_COLOR: '' }, { ...COLOURS, NO_COLOR: '' }],
      [{ COLORTERM: '24bit' }, { CLICOLOR: '1', COLORTERM: '24bit' }],
      [{ CLICOLOR: '0' }, { CLICOLOR: '0', COLORTERM: 'truecolor' }],
      [{ NO_COLOR: '1' }, { NO_COLOR: '1' }],
      [{ NO_COLOR: '0', CLICOLOR: '' }, { NO_COLOR: '0', CLICOLOR: '' }],
    ]
    for (const platform of ['darwin', 'linux'] as const) {
      for (const [given, received] of expected) {
        const started = Object.freeze({ ...given })
        expect((await spawnedWith(platform, started)).env, JSON.stringify(given)).toEqual(received)
        expect(started).toEqual(given)
      }
    }
    for (const [given] of expected)
      expect((await spawnedWith('win32', given)).env, JSON.stringify(given)).toEqual(given)
  })
})

describe('the owner shells open a pty in the given folder', () => {
  it('spawns the adapter\'s shell in the folder Miko runs in, with the owner\'s environment', async () => {
    const env = { SHELL: '/bin/bash', HOME: '/home/owner' }
    const { module, spawned } = spawning()
    const shells = new OwnerShells({ folder: FOLDER, platform: 'linux', env }, async () => module, () => SHELL_ID)
    expect(await shells.open()).toEqual({ status: 'opened', id: SHELL_ID })
    expect(spawned).toHaveLength(1)
    expect(spawned[0].file).toBe('/bin/bash')
    expect(spawned[0].options).toEqual({ name: TERMINAL_NAME, ...FIRST_SIZE, cwd: FOLDER, env: { ...env, ...COLOURS } })
    expect(shells.opened(SHELL_ID)).toBe(true)
    expect(shells.opened('another')).toBe(false)
  })

  it('opens in the folder of the repository the board shows, and keeps the former folder where that one is not known', async () => {
    const { module, spawned } = spawning()
    const chosen = '/work/other-repository'
    const folderOf = (repo: string): string | null => repo === 'own--other' ? chosen : null
    const shells = new OwnerShells({ folder: FOLDER, platform: 'linux', env: {}, folderOf }, async () => module, () => SHELL_ID)
    expect(await shells.open('own--other')).toEqual({ status: 'opened', id: SHELL_ID })
    expect(await shells.open('own--unknown')).toEqual({ status: 'opened', id: SHELL_ID, kept: true })
    expect(await shells.open()).toEqual({ status: 'opened', id: SHELL_ID })
    expect(spawned.map(one => one.options.cwd)).toEqual([chosen, FOLDER, FOLDER])
  })

  it('hands the shell no factory-kept mark, so a construct board typed in it opens the browser', async () => {
    const env = { SHELL: '/bin/bash', HOME: '/home/owner', [KEPT_BOARD_VARIABLE]: '1' }
    const { module, spawned } = spawning()
    const shells = new OwnerShells({ folder: FOLDER, platform: 'linux', env }, async () => module, () => SHELL_ID)
    await shells.open()
    expect(spawned[0].options.env).toEqual({ SHELL: '/bin/bash', HOME: '/home/owner', ...COLOURS })
    expect(KEPT_BOARD_VARIABLE in spawned[0].options.env).toBe(false)
    expect(env[KEPT_BOARD_VARIABLE]).toBe('1')
  })

  it('imports node-pty only on open, never when the port is built or wired', async () => {
    let loads = 0
    const { module } = spawning()
    const shells = new OwnerShells({ folder: FOLDER, platform: 'darwin', env: { SHELL: '/bin/zsh' } }, async () => {
      loads += 1
      return module
    })
    expect(loads).toBe(0)
    await shells.open()
    expect(loads).toBe(1)
    expect(PTY_SOURCE).not.toMatch(/^import .*node-pty/m)
    expect(PTY_SOURCE.match(/import\('node-pty'\)/g)).toHaveLength(1)
    expect(NODE_PTY).toBe('node-pty')
  })

  it('answers absent without node-pty, and the NO SHELL reason names the install line', async () => {
    const shells = new OwnerShells({ folder: FOLDER, platform: 'linux', env: {} }, async () => null)
    expect(await shells.open()).toEqual({ status: 'absent' })
    expect(PLAIN_LORE.boardTerminal.noShell).toBe('NO SHELL')
    const { needsPty, ptyInstall, shellIn } = PLAIN_LORE.boardTerminal
    expect(ptyInstall).toBe('npm install -g mikoshi-construct --include=optional')
    expect(needsPty(ptyInstall)).toBe(`the terminal needs node-pty · install it: ${ptyInstall}`)
    expect(shellIn(FOLDER, ptyInstall)).toContain(ptyInstall)
  })

  it('reads a missing node-pty as no module, not as a thrown start', async () => {
    const loaded = await nodePtyLoader(async () => {
      throw new Error(`Cannot find package '${NODE_PTY}'`)
    }, () => ({ status: 'ready' }))()
    expect(loaded).toBeNull()
    expect(typeof loadNodePty).toBe('function')
  })
})

describe('a socket attached to an opened shell carries its bytes both ways', () => {
  async function attached() {
    const { module, spawned } = spawning()
    const shells = new OwnerShells({ folder: FOLDER, platform: 'linux', env: {} }, async () => module, () => SHELL_ID)
    await shells.open()
    const socket = new FakeSocket()
    shells.attach(SHELL_ID, socket)
    return { shells, socket, pty: spawned[0].pty }
  }

  it('sends the pty\'s output to the socket and writes the socket\'s input to the pty', async () => {
    const { socket, pty } = await attached()
    pty.emit('$ ')
    socket.fire('message', 'ls\r')
    expect(socket.sent).toEqual(['$ '])
    expect(pty.written).toEqual(['ls\r'])
  })

  it('hands the socket the prompt the shell printed before it attached, once and in order', async () => {
    const { module, spawned } = spawning()
    const shells = new OwnerShells({ folder: FOLDER, platform: 'linux', env: {} }, async () => module, () => SHELL_ID)
    await shells.open()
    const pty = spawned[0].pty
    pty.emit('motd\r\n')
    pty.emit('$ ')
    const socket = new FakeSocket()
    shells.attach(SHELL_ID, socket)
    pty.emit('ls\r\n')
    expect(socket.sent).toEqual(['motd\r\n', '$ ', 'ls\r\n'])
  })

  it('stops holding early output once a socket attaches: the shell keeps one data listener', async () => {
    const { module, spawned } = spawning()
    const shells = new OwnerShells({ folder: FOLDER, platform: 'linux', env: {} }, async () => module, () => SHELL_ID)
    await shells.open()
    const pty = spawned[0].pty
    expect(pty.dataListeners).toBe(1)
    shells.attach(SHELL_ID, new FakeSocket())
    expect(pty.dataListeners).toBe(1)
  })

  it('holds no early output for a shell whose socket never attaches', async () => {
    const { module, spawned } = spawning()
    let expire = (): void => {}
    const shells = new OwnerShells({ folder: FOLDER, platform: 'linux', env: {} }, async () => module, () => SHELL_ID, (run) => {
      expire = run
      return () => {}
    })
    await shells.open()
    const pty = spawned[0].pty
    expire()
    pty.emit('$ ')
    const socket = new FakeSocket()
    shells.attach(SHELL_ID, socket)
    expect(socket.sent).toEqual([])
    expect(socket.closed).toBe(true)
  })

  it('resizes on the resize mark and writes nothing for it', async () => {
    const { socket, pty } = await attached()
    socket.fire('message', `${RESIZE_MARK}100,40`)
    expect(pty.sizes).toEqual([[100, 40]])
    expect(pty.written).toEqual([])
    expect(resizeOf(`${RESIZE_MARK}0,40`)).toBeNull()
    expect(resizeOf(`${RESIZE_MARK}a,b`)).toBeNull()
    expect(resizeOf('ls')).toBeNull()
  })

  it('a shell outlives its socket and a second attach by id replays its recent screen', async () => {
    const { shells, socket, pty } = await attached()
    pty.emit('$ ')
    socket.fire('close')
    pty.emit('sleep 600 &\r\n')
    expect(pty.killed).toBe(false)
    expect(shells.opened(SHELL_ID)).toBe(true)
    expect(socket.sent).toEqual(['$ '])
    const again = new FakeSocket()
    shells.attach(SHELL_ID, again)
    expect(again.closed).toBe(false)
    expect(again.sent).toEqual(['$ ', 'sleep 600 &\r\n'])
    pty.emit('[1] 4242\r\n')
    again.fire('message', 'jobs\r')
    expect(again.sent.at(-1)).toBe('[1] 4242\r\n')
    expect(pty.written).toEqual(['jobs\r'])
    expect(pty.dataListeners).toBe(1)
  })

  it('hands a reattached shell to the new socket and closes the one it replaces, whose late close leaves the new one attached', async () => {
    const { shells, socket, pty } = await attached()
    const again = new FakeSocket()
    shells.attach(SHELL_ID, again)
    expect(socket.closed).toBe(true)
    expect(socket.code).toBe(SHELL_TAKEN_CODE)
    socket.fire('close')
    pty.emit('$ ')
    expect(again.sent).toEqual(['$ '])
    expect(socket.sent).toEqual([])
  })

  it('ends the shell when its tab is closed: kills the pty, closes the socket with the exit code and forgets the id', async () => {
    const { shells, socket, pty } = await attached()
    socket.fire('message', CLOSE_MARK)
    expect(pty.killed).toBe(true)
    expect(pty.written).toEqual([])
    expect(socket.code).toBe(SHELL_EXIT_CODE)
    expect(shells.opened(SHELL_ID)).toBe(false)
    pty.exit()
    const late = new FakeSocket()
    shells.attach(SHELL_ID, late)
    expect(late.closed).toBe(true)
  })

  it('keeps only a bounded recent screen for the replay', () => {
    const recent = new RecentScreen(5)
    recent.push('abc')
    recent.push('de')
    expect(recent.replay()).toEqual(['abc', 'de'])
    recent.push('f')
    expect(recent.replay()).toEqual(['de', 'f'])
    recent.push('0123456789')
    expect(recent.replay()).toEqual(['56789'])
    expect(RECENT_SCREEN_CHARS).toBeGreaterThan(10_000)
  })

  it('closes the socket with the exit code when the shell exits, and forgets the shell', async () => {
    const { shells, socket, pty } = await attached()
    pty.exit()
    expect(socket.closed).toBe(true)
    expect(socket.code).toBe(SHELL_EXIT_CODE)
    expect(shells.opened(SHELL_ID)).toBe(false)
  })

  it('closes a socket that names no opened shell', () => {
    const shells = new OwnerShells({ folder: FOLDER, platform: 'linux', env: {} }, async () => null)
    const socket = new FakeSocket()
    shells.attach('missing', socket)
    expect(socket.closed).toBe(true)
  })
})

function scheduler() {
  const pending: { run: () => void, ms: number, cancelled: boolean }[] = []
  const schedule = (run: () => void, ms: number) => {
    const entry = { run, ms, cancelled: false }
    pending.push(entry)
    return () => {
      entry.cancelled = true
    }
  }
  const elapse = () => pending.filter(entry => !entry.cancelled).forEach(entry => entry.run())
  return { pending, schedule, elapse }
}

describe('a shell no socket attaches to does not outlive its attach window', () => {
  it('kills and forgets a shell whose socket never attaches within the window', async () => {
    const { module, spawned } = spawning()
    const clock = scheduler()
    const shells = new OwnerShells({ folder: FOLDER, platform: 'linux', env: {} }, async () => module, () => SHELL_ID, clock.schedule)
    await shells.open()
    expect(clock.pending.map(entry => entry.ms)).toEqual([ATTACH_WINDOW_MS])
    clock.elapse()
    expect(spawned[0].pty.killed).toBe(true)
    expect(shells.opened(SHELL_ID)).toBe(false)
    const late = new FakeSocket()
    shells.attach(SHELL_ID, late)
    expect(late.closed).toBe(true)
  })

  it('keeps an attached shell past the window, also once its socket is gone', async () => {
    const { module, spawned } = spawning()
    const clock = scheduler()
    const shells = new OwnerShells({ folder: FOLDER, platform: 'linux', env: {} }, async () => module, () => SHELL_ID, clock.schedule)
    await shells.open()
    const socket = new FakeSocket()
    shells.attach(SHELL_ID, socket)
    socket.fire('close')
    clock.elapse()
    expect(spawned[0].pty.killed).toBe(false)
    expect(shells.opened(SHELL_ID)).toBe(true)
  })

  it('cancels the window of a shell that exits before a socket attaches', async () => {
    const { module, spawned } = spawning()
    const clock = scheduler()
    const shells = new OwnerShells({ folder: FOLDER, platform: 'linux', env: {} }, async () => module, () => SHELL_ID, clock.schedule)
    await shells.open()
    spawned[0].pty.exit()
    expect(clock.pending[0]!.cancelled).toBe(true)
    expect(shells.opened(SHELL_ID)).toBe(false)
    expect(spawned[0].pty.killed).toBe(false)
  })
})

describe('the production attach window', () => {
  afterEach(() => {
    vi.useRealTimers()
  })

  it('runs after its delay, and its cancel stops it from running', () => {
    vi.useFakeTimers()
    const ran: string[] = []
    unrefTimeout(() => ran.push('kept'), ATTACH_WINDOW_MS)
    const cancel = unrefTimeout(() => ran.push('cancelled'), ATTACH_WINDOW_MS)
    cancel()
    vi.advanceTimersByTime(ATTACH_WINDOW_MS - 1)
    expect(ran).toEqual([])
    vi.advanceTimersByTime(1)
    expect(ran).toEqual(['kept'])
  })

  it('keeps an attached shell alive past the window with the default scheduler', async () => {
    vi.useFakeTimers()
    const { module, spawned } = spawning()
    const shells = new OwnerShells({ folder: FOLDER, platform: 'linux', env: {} }, async () => module, () => SHELL_ID)
    await shells.open()
    shells.attach(SHELL_ID, new FakeSocket())
    vi.advanceTimersByTime(ATTACH_WINDOW_MS * 2)
    expect(spawned[0].pty.killed).toBe(false)
  })
})
