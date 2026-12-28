import type { ShellOpening, ShellPort } from './server.js'
import { randomUUID } from 'node:crypto'
import { chmodSync, existsSync, statSync } from 'node:fs'
import path from 'node:path'
import process from 'node:process'
import { fileURLToPath } from 'node:url'
import { KEPT_BOARD_VARIABLE } from './opener.js'
import { SHELL_EXIT_CODE, SHELL_TAKEN_CODE } from './server.js'

export const NODE_PTY = 'node-pty'
export const TERMINAL_NAME = 'xterm-256color'
export const FIRST_SIZE = { cols: 120, rows: 32 }
export const RESIZE_MARK = '\u0000resize:'
export const CLOSE_MARK = '\u0000close'
const POSIX_FALLBACK = '/bin/sh'
const LOGIN_SHELL = '-l'
const COLOUR_VARIABLES = { CLICOLOR: '1', COLORTERM: 'truecolor' }
const POWERSHELL = 'powershell.exe'
const CMD = 'cmd.exe'
const SIZE_SEPARATOR = ','
export const SPAWN_HELPER = 'spawn-helper'
const EXECUTABLE_BITS = 0o111
const PACKAGE_FROM_ENTRY = 2

export interface ShellCommand {
  file: string
  args: string[]
}

export interface Pty {
  onData: (listener: (data: string) => void) => { dispose: () => void }
  onExit: (listener: (exit: { exitCode: number }) => void) => { dispose: () => void }
  write: (data: string) => void
  resize: (cols: number, rows: number) => void
  kill: () => void
}

export interface PtySpawnOptions {
  name: string
  cols: number
  rows: number
  cwd: string
  env: NodeJS.ProcessEnv
}

export interface PtyModule {
  spawn: (file: string, args: string[], options: PtySpawnOptions) => Pty
}

export type PtyLoader = () => Promise<PtyModule | null>

export interface ShellSocket {
  send: (data: string) => void
  close: (code?: number) => void
  on: (event: 'message' | 'close', listener: (data?: unknown) => void) => unknown
}

interface ShellAdapter {
  command: (env: NodeJS.ProcessEnv) => ShellCommand
  environment: (env: NodeJS.ProcessEnv) => NodeJS.ProcessEnv
}

function isSet(value: string | undefined): value is string {
  return value !== undefined && value !== ''
}

function withColours(env: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  if (isSet(env.NO_COLOR))
    return env
  const missing = Object.entries(COLOUR_VARIABLES).filter(([name]) => !isSet(env[name]))
  return { ...env, ...Object.fromEntries(missing) }
}

const posixShell: ShellAdapter = {
  command: env => ({ file: isSet(env.SHELL) ? env.SHELL : POSIX_FALLBACK, args: [LOGIN_SHELL] }),
  environment: withColours,
}

const windowsShell: ShellAdapter = {
  command: (env) => {
    if (isSet(env.PSModulePath))
      return { file: POWERSHELL, args: ['-NoLogo'] }
    return { file: env.ComSpec ?? env.COMSPEC ?? CMD, args: [] }
  },
  environment: env => env,
}

const SHELL_ADAPTERS: Partial<Record<NodeJS.Platform, ShellAdapter>> = { win32: windowsShell }

function adapterFor(platform: NodeJS.Platform): ShellAdapter {
  return SHELL_ADAPTERS[platform] ?? posixShell
}

export function shellFor(platform: NodeJS.Platform, env: NodeJS.ProcessEnv): ShellCommand {
  return adapterFor(platform).command(env)
}

export function shellEnvironment(platform: NodeJS.Platform, env: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  const { [KEPT_BOARD_VARIABLE]: _kept, ...owner } = env
  return adapterFor(platform).environment(owner)
}

export type HelperCheck = () => HelperReadiness

export function nodePtyLoader(importPty: () => Promise<unknown>, helpers: HelperCheck): PtyLoader {
  return async () => {
    let module: PtyModule
    try {
      module = await importPty() as PtyModule
    }
    catch {
      return null
    }
    const readiness = helpers()
    if (readiness.status === 'failed')
      throw new Error(readiness.reason)
    return module
  }
}

export type HelperReadiness = { status: 'ready' } | { status: 'failed', reason: string }

const HELPER_READY: HelperReadiness = { status: 'ready' }

function nodePtyRoot(resolve: (specifier: string) => string = specifier => import.meta.resolve(specifier)): string | null {
  try {
    let root = fileURLToPath(resolve(NODE_PTY))
    for (let step = 0; step < PACKAGE_FROM_ENTRY; step++)
      root = path.dirname(root)
    return root
  }
  catch {
    return null
  }
}

function nativeDirectories(platform: NodeJS.Platform, arch: string): string[] {
  return [path.join('build', 'Release'), path.join('build', 'Debug'), path.join('prebuilds', `${platform}-${arch}`)]
}

export function executableSpawnHelpers(root: string | null, platform: NodeJS.Platform, arch: string): HelperReadiness {
  if (root === null)
    return HELPER_READY
  for (const directory of nativeDirectories(platform, arch)) {
    const helper = path.join(root, directory, SPAWN_HELPER)
    if (!existsSync(helper))
      continue
    const mode = statSync(helper).mode
    if ((mode & EXECUTABLE_BITS) === EXECUTABLE_BITS)
      continue
    try {
      chmodSync(helper, mode | EXECUTABLE_BITS)
    }
    catch (error) {
      return { status: 'failed', reason: (error as Error).message }
    }
  }
  return HELPER_READY
}

export const loadNodePty: PtyLoader = nodePtyLoader(async () => import('node-pty'), () => executableSpawnHelpers(nodePtyRoot(), process.platform, process.arch))

export function resizeOf(message: string): { cols: number, rows: number } | null {
  if (!message.startsWith(RESIZE_MARK))
    return null
  const [cols, rows] = message.slice(RESIZE_MARK.length).split(SIZE_SEPARATOR).map(Number)
  return Number.isInteger(cols) && Number.isInteger(rows) && cols > 0 && rows > 0 ? { cols, rows } : null
}

export interface OwnerShellsPlace {
  folder: string
  platform: NodeJS.Platform
  env: NodeJS.ProcessEnv
  folderOf?: (repo: string) => string | null
}

interface ShellFolder {
  folder: string
  kept: boolean
}

function shellFolderOf(place: OwnerShellsPlace, repo: string | null | undefined): ShellFolder {
  const chosen = repo === null || repo === undefined ? null : place.folderOf?.(repo) ?? null
  return chosen === null ? { folder: place.folder, kept: repo !== null && repo !== undefined && place.folderOf !== undefined } : { folder: chosen, kept: false }
}

export const ATTACH_WINDOW_MS = 30_000

export type Schedule = (run: () => void, ms: number) => () => void

export const unrefTimeout: Schedule = (run, ms) => {
  const timer = setTimeout(run, ms)
  timer.unref()
  return () => clearTimeout(timer)
}

export const RECENT_SCREEN_CHARS = 64_000

export class RecentScreen {
  private chunks: string[] = []
  private size = 0

  constructor(private readonly limit: number = RECENT_SCREEN_CHARS) {}

  push(data: string): void {
    this.chunks.push(data)
    this.size += data.length
    while (this.size > this.limit && this.chunks.length > 1)
      this.size -= this.chunks.shift()!.length
    if (this.size > this.limit) {
      this.chunks = [this.chunks[0]!.slice(this.size - this.limit)]
      this.size = this.limit
    }
  }

  replay(): readonly string[] {
    return [...this.chunks]
  }
}

interface OwnerShell {
  pty: Pty
  recent: RecentScreen
  socket: ShellSocket | null
}

export class OwnerShells implements ShellPort {
  private readonly shells = new Map<string, OwnerShell>()
  private readonly unattached = new Map<string, () => void>()

  constructor(private readonly place: OwnerShellsPlace, private readonly load: PtyLoader = loadNodePty, private readonly newId: () => string = randomUUID, private readonly schedule: Schedule = unrefTimeout) {}

  async open(repo?: string | null): Promise<ShellOpening> {
    const pty = await this.load()
    if (pty === null)
      return { status: 'absent' }
    const command = shellFor(this.place.platform, this.place.env)
    const id = this.newId()
    const where = shellFolderOf(this.place, repo)
    const opened = pty.spawn(command.file, command.args, { name: TERMINAL_NAME, ...FIRST_SIZE, cwd: where.folder, env: shellEnvironment(this.place.platform, this.place.env) })
    const shell: OwnerShell = { pty: opened, recent: new RecentScreen(), socket: null }
    this.shells.set(id, shell)
    opened.onData((data) => {
      shell.recent.push(data)
      shell.socket?.send(data)
    })
    this.unattached.set(id, this.schedule(() => this.forget(id), ATTACH_WINDOW_MS))
    opened.onExit(() => this.end(id))
    return where.kept ? { status: 'opened', id, kept: true } : { status: 'opened', id }
  }

  opened(id: string): boolean {
    return this.shells.has(id)
  }

  attach(id: string, socket: ShellSocket): void {
    const shell = this.shells.get(id)
    if (shell === undefined)
      return socket.close()
    this.unattached.get(id)?.()
    this.unattached.delete(id)
    const former = shell.socket
    shell.socket = socket
    former?.close(SHELL_TAKEN_CODE)
    shell.recent.replay().forEach(data => socket.send(data))
    socket.on('message', data => this.input(id, shell.pty, String(data)))
    socket.on('close', () => {
      if (shell.socket === socket)
        shell.socket = null
    })
  }

  private drop(id: string): Pty | undefined {
    this.unattached.get(id)?.()
    this.unattached.delete(id)
    const shell = this.shells.get(id)
    this.shells.delete(id)
    return shell?.pty
  }

  private end(id: string): Pty | undefined {
    const shell = this.shells.get(id)
    if (shell === undefined)
      return undefined
    this.drop(id)
    const socket = shell.socket
    shell.socket = null
    socket?.close(SHELL_EXIT_CODE)
    return shell.pty
  }

  private forget(id: string): void {
    this.drop(id)?.kill()
  }

  private input(id: string, shell: Pty, message: string): void {
    if (message === CLOSE_MARK)
      return this.end(id)?.kill()
    const size = resizeOf(message)
    if (size === null)
      return shell.write(message)
    shell.resize(size.cols, size.rows)
  }
}
