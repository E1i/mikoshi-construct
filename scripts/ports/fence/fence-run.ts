import type { Programs, StreamTarget } from '../child-process.js'
import type { FollowedTree, TreeKnown } from '../process/index.js'
import type { FenceBackend } from './backend.js'
import type { SettingReader } from './bubblewrap.js'
import type { FencePolicy, ProtectedPath } from './policy.js'
import type { FencePlace } from './profile.js'
import type { FenceProxy, ProxyObserver } from './proxy.js'
import { appendFileSync, closeSync, mkdtempSync, openSync, realpathSync, rmSync, statSync, writeFileSync, writeSync } from 'node:fs'
import { createRequire } from 'node:module'
import os from 'node:os'
import path from 'node:path'
import process from 'node:process'
import { pathToFileURL } from 'node:url'
import { builtEntry } from '../../core/layout/built-entry.js'
import { unresolvedCommandWord } from '../command-on-path.js'
import { endStarted, followTree, systemPrograms, THIS_PLATFORM } from '../process/index.js'
import { fenceBackendOf } from './backend.js'
import { foldersTheClientMayChange, whatItSaid } from './bubblewrap.js'
import { holds, realPlace } from './profile.js'
import { openProxy } from './proxy.js'

export { realPlace } from './profile.js'

const PREFIX = '[fence] '
const LONGEST_TIMER_MS = 2 ** 31 - 1
const SIGNAL_EXIT_BASE = 128
const STOP_SIGNALS = ['SIGTERM', 'SIGINT', 'SIGHUP'] as const
const NOT_PRINTABLE = /\p{Cc}/u
const QUOTED_IN_GIT_CONFIG = /[\\"]/g
const DIRECT_HOSTS = 'localhost,127.0.0.1'
const PACKAGES_FOLDER = 'node_modules'
const NODE = 'node'
const QUIET_LOOKS = 30
const STANDARD_OUTPUT = 1

export const SILENT_CLIENT_EXIT = 123
export const TIME_LIMIT_EXIT = 124
export const NOT_STARTED_EXIT = 125

export interface GitIdentity {
  name: string
  email: string
}

export interface SilenceWatch {
  silentMs: number
  output: string | null
  opensOutput?: true
  startLine: string
  silentLine: string
}

export interface FenceSpec {
  policy: FencePolicy
  clientHome: string
  tools: readonly string[]
  identity: GitIdentity
  limitMs: number
  watch?: SilenceWatch
  proxyLog?: string
  command: string
  args: readonly string[]
}

type StopSignal = typeof STOP_SIGNALS[number]

export interface FenceParts {
  platform: string
  home: string
  env: Readonly<Record<string, string | undefined>>
  programs: Programs
  proxy: (hosts: readonly string[], observe?: ProxyObserver, socket?: string) => Promise<FenceProxy>
  stopGroup: (leader: number, known: TreeKnown) => void
  follow?: (leader: number) => FollowedTree
  setting?: SettingReader
  onStop: (stopped: (signal: StopSignal) => void) => () => void
  output: StreamTarget
  say: (line: string) => void
}

export function onStopSignal(stopped: (signal: StopSignal) => void): () => void {
  STOP_SIGNALS.forEach(signal => process.on(signal, stopped))
  return () => STOP_SIGNALS.forEach(signal => process.off(signal, stopped))
}

export function machineParts(): FenceParts {
  const say = (line: string): void => console.error(`${PREFIX}${line}`)
  return {
    platform: THIS_PLATFORM,
    home: os.userInfo().homedir,
    env: process.env,
    programs: systemPrograms,
    proxy: (hosts, observe, socket) => openProxy(hosts, undefined, observe, socket),
    stopGroup: (leader, known) => void endStarted(leader, 'SIGKILL', known, say),
    follow: leader => followTree(leader),
    onStop: onStopSignal,
    output: 'terminal',
    say,
  }
}

function outsideTheWholeHome(file: string, home: string, what: string): string {
  if (!path.isAbsolute(file))
    throw new Error(`${what} ${file} is not an absolute path`)
  const folder = realPlace(file)
  if (holds(folder, home))
    throw new Error(`${what} ${folder} would hold the whole home`)
  return folder
}

function outermostPackagesFolder(program: string): string | null {
  const parts = path.dirname(program).split(path.sep)
  const at = parts.indexOf(PACKAGES_FOLDER)
  return at === -1 ? null : parts.slice(0, at + 1).join(path.sep)
}

export function toolFolder(tool: string, home: string): string {
  if (!path.isAbsolute(tool))
    throw new Error(`the tool ${tool} is not an absolute path`)
  const program = realpathSync.native(tool)
  return outsideTheWholeHome(outermostPackagesFolder(program) ?? path.dirname(path.dirname(program)), home, 'the tool folder')
}

function bothSpellings(entry: ProtectedPath, tree: string, realTree: string): ProtectedPath[] {
  const spelled = holds(tree, entry.path) ? path.join(realTree, path.relative(tree, entry.path)) : entry.path
  return [...new Set([spelled, realPlace(entry.path)])].map(file => ({ path: file, kind: entry.kind }))
}

function onRealPaths(policy: FencePolicy, home: string): FencePolicy {
  const granted = (folder: string): string => outsideTheWholeHome(folder, home, 'the granted folder')
  const tree = granted(policy.tree)
  return {
    ...policy,
    tree,
    writes: policy.writes.map(granted),
    reads: policy.reads.map(granted),
    sockets: policy.sockets.map(granted),
    protectedPaths: policy.protectedPaths.flatMap(entry => bothSpellings(entry, policy.tree, tree)),
  }
}

export function gitConfigOf({ name, email }: GitIdentity): string {
  if (NOT_PRINTABLE.test(`${name}${email}`))
    throw new Error('the git name or email holds a control character')
  const quoted = (value: string): string => `"${value.replace(QUOTED_IN_GIT_CONFIG, '\\$&')}"`
  return `[user]\n\tname = ${quoted(name)}\n\temail = ${quoted(email)}\n`
}

function fencedEnv(base: FenceParts['env'], temporary: string, gitConfig: string, port: number): Record<string, string | undefined> {
  const proxy = `http://127.0.0.1:${port}`
  return {
    ...base,
    TMPDIR: temporary,
    GIT_CONFIG_GLOBAL: gitConfig,
    HTTPS_PROXY: proxy,
    https_proxy: proxy,
    HTTP_PROXY: proxy,
    http_proxy: proxy,
    NO_PROXY: DIRECT_HOSTS,
    no_proxy: DIRECT_HOSTS,
  }
}

function backendFor({ limitMs, watch }: FenceSpec, platform: string): FenceBackend {
  if (watch !== undefined && !(watch.silentMs >= 1 && watch.silentMs <= LONGEST_TIMER_MS))
    throw new Error(`the time a client may be silent, ${watch.silentMs} ms, is not between 1 and ${LONGEST_TIMER_MS}`)
  const backend = fenceBackendOf(platform)
  if (backend === null)
    throw new Error(`the fence has no backend for this system, and this machine is ${platform}`)
  if (!(limitMs >= 1 && limitMs <= LONGEST_TIMER_MS))
    throw new Error(`the time limit ${limitMs} ms is not between 1 and ${LONGEST_TIMER_MS}`)
  return backend
}

function exitOfSignal(signal: string | null): number {
  return SIGNAL_EXIT_BASE + (os.constants.signals[signal as NodeJS.Signals] ?? 0)
}

function markInTheOutput(line: string, output: StreamTarget): void {
  const target = output === 'terminal' ? STANDARD_OUTPUT : output
  if (typeof target === 'number')
    writeSync(target, `\n${line}\n`)
}

function sizeOf(file: string): number {
  return statSync(file, { throwIfNoEntry: false })?.size ?? 0
}

function onSilence({ silentMs, output }: SilenceWatch, silent: () => void): () => void {
  if (output === null)
    return () => {}
  let [size, quietLooks] = [sizeOf(output), 0]
  const looking = setInterval(() => {
    const now = sizeOf(output)
    quietLooks = now === size ? quietLooks + 1 : 0
    size = now
    if (quietLooks < QUIET_LOOKS)
      return
    clearInterval(looking)
    silent()
  }, Math.ceil(silentMs / QUIET_LOOKS))
  return () => clearInterval(looking)
}

async function untilTheClientEnds(leader: number, exited: Promise<{ exitCode: number | null, signal: string | null }>, { limitMs, watch }: FenceSpec, parts: FenceParts): Promise<number> {
  const followed = parts.follow?.(leader)
  const endEverything = (leaderExited: boolean): void => parts.stopGroup(leader, { marks: followed?.marks() ?? [], leaderExited })
  let cutShort: number | null = null
  const stop = (exit: number): void => {
    cutShort ??= exit
    endEverything(false)
  }
  const timer = setTimeout(() => {
    parts.say(`the client ran past its limit of ${limitMs} ms and its process group was ended`)
    stop(TIME_LIMIT_EXIT)
  }, limitMs)
  const release = parts.onStop(signal => stop(exitOfSignal(signal)))
  const stopLooking = watch === undefined
    ? () => {}
    : onSilence(watch, () => {
        markInTheOutput(watch.silentLine, parts.output)
        stop(SILENT_CLIENT_EXIT)
      })
  const { exitCode, signal } = await exited
  clearTimeout(timer)
  stopLooking()
  followed?.stop()
  endEverything(true)
  release()
  return cutShort ?? exitCode ?? exitOfSignal(signal)
}

function nodeOnPath(searchPath: string): string[] {
  const folder = searchPath.split(path.delimiter).find(each => path.isAbsolute(each) && unresolvedCommandWord(NODE, each) === null)
  return folder === undefined ? [] : [path.join(folder, NODE)]
}

interface FenceGround {
  policy: FencePolicy
  folders: Omit<FencePlace, 'proxyPort'>
  gitConfig: string
}

function groundOf(spec: FenceSpec, temporary: string, parts: FenceParts): FenceGround {
  const home = realPlace(parts.home)
  const gitConfig = path.join(temporary, 'gitconfig')
  writeFileSync(gitConfig, gitConfigOf(spec.identity))
  const clientHome = outsideTheWholeHome(spec.clientHome, home, 'the client home')
  const tools = [...new Set(spec.tools.map(tool => toolFolder(tool, home)))]
  const { tree, reads, writes, sockets } = spec.policy
  const spelled = [spec.clientHome, tree, ...reads, ...writes, ...sockets, ...spec.tools, spec.command, ...nodeOnPath(parts.env.PATH ?? '')].filter(file => path.isAbsolute(file))
  return { policy: onRealPaths(spec.policy, home), folders: { home, clientHome, temporary, tools, spelled }, gitConfig }
}

async function runBehind(backend: FenceBackend, proxy: FenceProxy, { policy, folders, gitConfig }: FenceGround, spec: FenceSpec, parts: FenceParts): Promise<number> {
  const place = { ...folders, proxyPort: proxy.port }
  const machine = { programs: parts.programs, searchPath: parts.env.PATH ?? '', setting: parts.setting }
  const { program, around, release } = backend.startFor(policy, place, machine)
  try {
    const options = { cwd: policy.tree, env: fencedEnv(parts.env, folders.temporary, gitConfig, proxy.port) }
    const [rehearsed, ...asked] = backend.rehearsed
    const rehearsal = parts.programs.run(program, around(rehearsed, asked), options)
    if (rehearsal.exitCode !== 0)
      throw new Error(backend.whyForbidden(machine, foldersTheClientMayChange(policy, place)) ?? `${program} did not start: ${whatItSaid(rehearsal)}`)
    if (spec.watch !== undefined)
      markInTheOutput(spec.watch.startLine, parts.output)
    const client = parts.programs.start(program, around(spec.command, spec.args), { ...options, detached: true, input: 'terminal', output: parts.output, errors: parts.output })
    if (client.pid === null)
      throw new Error(`the client did not start: ${(await client.exited).startError?.message ?? 'no process'}`)
    return await untilTheClientEnds(client.pid, client.exited, spec, parts)
  }
  finally {
    release()
  }
}

function removeTemporaryFolder(temporary: string, say: FenceParts['say']): void {
  try {
    rmSync(temporary, { recursive: true, force: true, maxRetries: 3 })
  }
  catch (error) {
    say(`the temporary folder ${temporary} was left behind: ${(error as Error).message}`)
  }
}

async function inATemporaryFolder(say: FenceParts['say'], run: (temporary: string) => Promise<number>): Promise<number> {
  const temporary = realpathSync.native(mkdtempSync(path.join(os.tmpdir(), 'fence-')))
  try {
    return await run(temporary)
  }
  finally {
    removeTemporaryFolder(temporary, say)
  }
}

async function intoTheOpenedOutput({ watch }: FenceSpec, parts: FenceParts, run: (parts: FenceParts) => Promise<number>): Promise<number> {
  if (watch?.opensOutput !== true || watch.output === null)
    return run(parts)
  const output = openSync(watch.output, 'a')
  try {
    return await run({ ...parts, output })
  }
  finally {
    closeSync(output)
  }
}

function writingTo(proxyLog: string | undefined): ProxyObserver | undefined {
  return proxyLog === undefined ? undefined : ({ at, target, verdict }) => appendFileSync(proxyLog, `${JSON.stringify({ at, target, verdict })}\n`)
}

export async function runFence(spec: FenceSpec, parts: FenceParts = machineParts()): Promise<number> {
  try {
    const backend = backendFor(spec, parts.platform)
    return await inATemporaryFolder(parts.say, async (temporary) => {
      const ground = groundOf(spec, temporary, parts)
      const proxy = await parts.proxy(ground.policy.hosts, writingTo(spec.proxyLog), backend.proxySocketIn(temporary))
      try {
        return await intoTheOpenedOutput(spec, parts, async into => runBehind(backend, proxy, ground, spec, into))
      }
      finally {
        await proxy.close()
      }
    })
  }
  catch (error) {
    parts.say(`no client was started: ${(error as Error).message}`)
    return NOT_STARTED_EXIT
  }
}

function loaderOfThisInstall([flag, loader]: readonly string[]): string[] {
  return flag === undefined || loader === undefined ? [] : [flag, pathToFileURL(createRequire(import.meta.url).resolve(loader)).href]
}

export function fenceInvocation(spec: FenceSpec): { command: string, args: string[] } {
  const entry = builtEntry(new URL('./fence-run.ts', import.meta.url), import.meta.url)
  return { command: process.execPath, args: [...loaderOfThisInstall(entry.loader), entry.file, JSON.stringify(spec)] }
}

async function main(text: string | undefined): Promise<number> {
  const parts = machineParts()
  try {
    return await runFence(JSON.parse(text ?? '') as FenceSpec, parts)
  }
  catch (error) {
    parts.say(`no client was started: ${(error as Error).message}`)
    return NOT_STARTED_EXIT
  }
}

if (process.argv[1] !== undefined && realPlace(process.argv[1]) === import.meta.filename) {
  void (async () => {
    process.exitCode = await main(process.argv[2])
  })()
}
