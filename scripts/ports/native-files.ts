import type { SpawnSyncOptionsWithStringEncoding } from 'node:child_process'
import { spawnSync } from 'node:child_process'
import { chmodSync, lstatSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import process from 'node:process'

export type NativeLoader = (file: string) => string | null

export type LauncherStarter = (file: string) => string | null

export interface RefusedNative { file: string, why: string }

const STORE = ['node_modules', '.pnpm'] as const
const LAUNCHERS = ['node_modules', '.bin'] as const
const GATE_LAUNCHERS = ['vitest', 'tsc', 'eslint']
const ADDON = '.node'
const ESBUILD = path.join('bin', 'esbuild')
const SCRIPT_START = '#!'
const LOAD_MS = 60_000
const REQUIRE_ONLY = 'require(process.argv[1]); process.exit(0)'
const UNIVERSAL = 'universal'
const NAMED_PLATFORM = /(?<![a-z0-9])(aix|android|darwin|freebsd|linux|linuxmusl|netbsd|openbsd|openharmony|sunos|win32)-((?:arm64|arm|ia32|loong64|mips64el|ppc64|riscv64|s390x|universal|x64)(?:\+(?:arm64|x64))*)(?![a-z0-9])/g

const PLATFORMS = ['aix', 'android', 'darwin', 'freebsd', 'linux', 'linuxmusl', 'netbsd', 'openbsd', 'openharmony', 'sunos', 'win32']
const ARCHS = ['arm', 'arm64', 'ia32', 'loong64', 'mips64el', 'ppc64', 'riscv64', 's390x', 'x64']

function isUnderAForeignDirectory(file: string): boolean {
  return path.dirname(file).split(path.sep).some(name => (PLATFORMS.includes(name) && name !== process.platform) || (ARCHS.includes(name) && name !== process.arch))
}

function isForThisHost(file: string): boolean {
  return !isUnderAForeignDirectory(file) && [...file.matchAll(NAMED_PLATFORM)].every(([, platform, archs]) => platform === process.platform && archs!.split('+').some(arch => arch === process.arch || arch === UNIVERSAL))
}

function isScript(file: string): boolean {
  return readFileSync(file).toString('latin1', 0, SCRIPT_START.length) === SCRIPT_START
}

function isNative(file: string): boolean {
  return file.endsWith(ADDON) || (file.endsWith(`${path.sep}${ESBUILD}`) && !isScript(file))
}

function ownDirectory(tree: string, names: readonly string[]): string | null {
  let at = tree
  for (const name of names) {
    at = path.join(at, name)
    if (lstatSync(at, { throwIfNoEntry: false })?.isDirectory() !== true)
      return null
  }
  return at
}

function filesFollowingNoLink(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const held = path.join(dir, entry.name)
    if (entry.isDirectory())
      return filesFollowingNoLink(held)
    return entry.isFile() ? [held] : []
  })
}

export function nativeFiles(tree: string): string[] {
  const store = ownDirectory(tree, STORE)
  if (store === null)
    return []
  return filesFollowingNoLink(store)
    .filter(file => isNative(file) && isForThisHost(path.relative(store, file)))
    .sort()
}

function ownLauncherFiles(tree: string): string[] {
  const bin = ownDirectory(tree, LAUNCHERS)
  if (bin === null)
    return []
  return readdirSync(bin, { withFileTypes: true }).filter(entry => entry.isFile()).map(entry => path.join(bin, entry.name))
}

function replaceByFreshCopy(file: string): void {
  const fresh = `${file}.${process.pid}.tmp`
  try {
    writeFileSync(fresh, readFileSync(file))
    chmodSync(fresh, statSync(file).mode)
    renameSync(fresh, file)
  }
  catch (error) {
    rmSync(fresh, { force: true })
    throw error
  }
}

export function ownNativeFiles(tree: string): string[] {
  const files = nativeFiles(tree)
  files.filter(file => statSync(file).nlink > 1).forEach(replaceByFreshCopy)
  return files
}

const CHILD: SpawnSyncOptionsWithStringEncoding = { env: {}, encoding: 'utf8', killSignal: 'SIGKILL', stdio: ['ignore', 'ignore', 'pipe'] }

function errorLineOf(stderr: string): string | undefined {
  const lines = stderr.split('\n').map(line => line.trim()).filter(line => line !== '')
  return lines.find(line => line.startsWith('Error: ')) ?? lines.at(-1)
}

export function loadsInAChild(file: string, limitMs: number = LOAD_MS): string | null {
  const isAddon = file.endsWith(ADDON)
  const child = { ...CHILD, timeout: limitMs }
  const ran = isAddon ? spawnSync(process.execPath, ['-e', REQUIRE_ONLY, file], child) : spawnSync(file, ['--version'], child)
  if (ran.error !== undefined)
    return ran.error.message
  if (ran.signal !== null)
    return `killed by ${ran.signal}`
  return isAddon && ran.status !== 0 ? errorLineOf(ran.stderr) ?? `exit ${ran.status}` : null
}

export function refusedNativeFiles(tree: string, load: NativeLoader = loadsInAChild): RefusedNative[] {
  return ownNativeFiles(tree).flatMap((file) => {
    if (load(file) === null)
      return []
    replaceByFreshCopy(file)
    const why = load(file)
    return why === null ? [] : [{ file, why }]
  })
}

export function refusedNativesLine(tree: string, load?: NativeLoader): string | null {
  const refused = refusedNativeFiles(tree, load)
  return refused.length === 0 ? null : `native files of ${tree} do not load, a fresh copy of each included: ${refused.map(({ file, why }) => `${path.relative(tree, file)}: ${why}`).join('; ')}`
}

export function startsInAChild(file: string, limitMs: number = LOAD_MS): string | null {
  const ran = spawnSync(file, ['--version'], { ...CHILD, env: { PATH: process.env.PATH }, timeout: limitMs })
  if (ran.error !== undefined)
    return ran.error.message
  if (ran.signal !== null)
    return `killed by ${ran.signal}`
  if (ran.status === 0)
    return null
  const said = errorLineOf(ran.stderr)
  return said === undefined ? `exit ${ran.status}` : `exit ${ran.status}: ${said}`
}

function refusedLaunchersLine(tree: string, start: LauncherStarter = startsInAChild): string | null {
  ownLauncherFiles(tree).forEach(replaceByFreshCopy)
  const present = GATE_LAUNCHERS.map(name => path.join(tree, ...LAUNCHERS, name)).filter(file => lstatSync(file, { throwIfNoEntry: false }) !== undefined)
  const refused = present.flatMap((file) => {
    const why = start(file)
    return why === null ? [] : [`${path.relative(tree, file)}: ${why}`]
  })
  return refused.length === 0 ? null : `launchers of ${tree} do not start after a fresh copy of each: ${refused.join('; ')}`
}

export function treeRefusesLine(tree: string, load?: NativeLoader, start?: LauncherStarter): string | null {
  const lines = [refusedNativesLine(tree, load), refusedLaunchersLine(tree, start)].filter(line => line !== null)
  return lines.length === 0 ? null : lines.join('; ')
}
