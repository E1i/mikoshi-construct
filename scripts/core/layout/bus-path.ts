import { createHash } from 'node:crypto'
import { existsSync, readdirSync, readFileSync, realpathSync, statSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import process from 'node:process'
import { FACTORY_NAMED } from './factory-paths.js'

export const OWNER_AGENT = 'dev.mikoshi.bus'
export const OWNER_AGENT_FILE = path.join(FACTORY_NAMED.launchdDirectory, `${OWNER_AGENT}.plist`)
export const BUS_DB_VARIABLE = 'CONSTRUCT_BUS_DB'
export const GH_ACCOUNT_VARIABLE = 'CONSTRUCT_GH_ACCOUNT'
export const AGENT_PREFIX = 'dev.mikoshi.factory.'
export const LAUNCH_AGENTS = path.join('Library', 'LaunchAgents')
export const CONSTRUCT_HOME_DIR = '.construct'
export const BUS_FILE = 'bus.db'
export const BUS_DIR = 'bus'
export const BACKUPS_DIR = 'backups'
export const SNAPSHOT_FILE = 'bus.snapshot.db'
export const ARCHIVE_FILE = 'bus.archive.db'
export const PREFERRED_REMOTE = 'origin'
export const REPO_ID_SEPARATOR = '--'
export const LOCAL_REPO_PREFIX = 'local'

const GIT_ENTRY = '.git'
const INSTALLED_PACKAGES_DIR = 'node_modules'
const GITDIR_POINTER = /^gitdir:(.+)$/m
const REMOTE_SECTION = /^\s*\[remote\s+"([^"]+)"\]\s*$/
const ANY_SECTION = /^\s*\[/
const URL_LINE = /^\s*url\s*=(.+)$/
const SLUG_TAIL = /[:/]([^/:]+)\/([^/]+?)(?:\.git)?\/?$/
const UNSAFE_ID_CHARACTER = /[^\w.-]/g
const LOCAL_HASH_LENGTH = 12

function readIfFile(file: string): string | null {
  return existsSync(file) && statSync(file).isFile() ? readFileSync(file, 'utf8') : null
}

export function repositoryRoot(dir: string): string | null {
  let current = path.resolve(dir)
  for (;;) {
    if (existsSync(path.join(current, GIT_ENTRY)))
      return current
    const parent = path.dirname(current)
    if (parent === current)
      return null
    current = parent
  }
}

export function codeStandsInLinkedWorktree(codeDir: string): boolean {
  const place = path.resolve(codeDir)
  if (place.split(path.sep).includes(INSTALLED_PACKAGES_DIR))
    return false
  const root = repositoryRoot(place)
  return root !== null && statSync(path.join(root, GIT_ENTRY)).isFile()
}

function gitDirOf(root: string): string {
  const entry = path.join(root, GIT_ENTRY)
  const pointer = readIfFile(entry)?.match(GITDIR_POINTER)?.[1]?.trim()
  return pointer === undefined ? entry : path.resolve(root, pointer)
}

function commonDirOf(gitDir: string): string {
  const common = readIfFile(path.join(gitDir, 'commondir'))?.trim()
  return common === undefined || common === '' ? gitDir : path.resolve(gitDir, common)
}

export interface LinkedTree {
  gitDir: string
  commonDir: string
}

export function linkedTreeOf(root: string): LinkedTree | null {
  const gitDir = gitDirOf(root)
  const commonDir = commonDirOf(gitDir)
  return commonDir === gitDir ? null : { gitDir, commonDir }
}

export function checkoutOfLinkedTree(root: string): string | null {
  const linked = linkedTreeOf(root)
  return linked !== null && path.basename(linked.commonDir) === GIT_ENTRY ? path.dirname(linked.commonDir) : null
}

export function checkoutRootOf(dir: string): string {
  const root = repositoryRoot(dir)
  return root === null ? dir : checkoutOfLinkedTree(root) ?? root
}

export function checkoutKeyOf(dir: string): string {
  return realpathSync.native(checkoutRootOf(dir))
}

export function repositoryConfigFileOf(root: string): string {
  return path.join(commonDirOf(gitDirOf(root)), 'config')
}

export function remoteUrls(config: string): Map<string, string> {
  const urls = new Map<string, string>()
  let remote: string | null = null
  for (const line of config.split('\n')) {
    const section = line.match(REMOTE_SECTION)
    if (section !== null) {
      remote = section[1]!
      continue
    }
    if (ANY_SECTION.test(line)) {
      remote = null
      continue
    }
    const url = line.match(URL_LINE)?.[1]?.trim()
    if (remote !== null && url !== undefined && !urls.has(remote))
      urls.set(remote, url)
  }
  return urls
}

export function remoteUrlOf(dir: string): string | null {
  const root = repositoryRoot(dir)
  if (root === null)
    return null
  const config = readIfFile(repositoryConfigFileOf(root))
  if (config === null)
    return null
  const urls = remoteUrls(config)
  return urls.get(PREFERRED_REMOTE) ?? urls.values().next().value ?? null
}

export function repoSlugOfUrl(url: string): string | null {
  const match = url.match(SLUG_TAIL)
  return match === null ? null : `${match[1]}/${match[2]}`
}

export function repoSlugOf(dir: string): string | null {
  const url = remoteUrlOf(dir)
  return url === null ? null : repoSlugOfUrl(url)
}

function safeSegment(text: string): string {
  return text.replace(UNSAFE_ID_CHARACTER, '_')
}

export function repoIdOf(dir: string): string {
  const slug = repoSlugOf(dir)
  if (slug !== null)
    return slug.split('/').map(safeSegment).join(REPO_ID_SEPARATOR)
  const place = repositoryRoot(dir) ?? path.resolve(dir)
  const hash = createHash('sha256').update(place).digest('hex').slice(0, LOCAL_HASH_LENGTH)
  return [LOCAL_REPO_PREFIX, `${safeSegment(path.basename(place))}-${hash}`].join(REPO_ID_SEPARATOR)
}

export function constructHome(home: string): string {
  return path.join(home, CONSTRUCT_HOME_DIR)
}

export function repoHome(home: string, repoId: string): string {
  return path.join(constructHome(home), repoId)
}

export function machineBusPath(home: string): string {
  return path.join(constructHome(home), BUS_FILE)
}

export class ForeignBusRefused extends Error {
  constructor(readonly named: string, readonly own: string, readonly machine: string) {
    super(`Refused: ${BUS_DB_VARIABLE} names ${named}, the bus of another repository; this repository's bus is ${own}, or the machine bus ${machine}. Nothing was written.`)
  }
}

function insideDir(dir: string, file: string): boolean {
  const relative = path.relative(dir, file)
  return relative !== '' && !relative.startsWith('..') && !path.isAbsolute(relative)
}

function checkedNamedBus(named: string, home: string, dir: string): string {
  if (repositoryRoot(dir) === null)
    return named
  const own = path.join(repoHome(home, repoIdOf(dir)), BUS_FILE)
  const machine = machineBusPath(home)
  const resolved = path.resolve(named)
  if (insideDir(constructHome(home), resolved) && resolved !== own && resolved !== machine)
    throw new ForeignBusRefused(named, own, machine)
  return named
}

export function busPathOf(env: NodeJS.ProcessEnv, home: string, dir: string, machineFallback = true): string {
  const named = env[BUS_DB_VARIABLE]
  if (named !== undefined && named !== '')
    return checkedNamedBus(named, home, dir)
  const own = path.join(repoHome(home, repoIdOf(dir)), BUS_FILE)
  const machine = machineBusPath(home)
  return machineFallback && !existsSync(own) && existsSync(machine) ? machine : own
}

export function pinBus(env: NodeJS.ProcessEnv, home: string, dir: string, machineFallback = true): string {
  const busPath = busPathOf(env, home, dir, machineFallback)
  env[BUS_DB_VARIABLE] = busPath
  return busPath
}

export function busDirOf(busPath: string): string {
  return path.join(path.dirname(busPath), BUS_DIR)
}

export function busWorktreeHome(busPath: string): string {
  return path.join(busDirOf(busPath), 'worktrees')
}

export function backupsDirOf(busPath: string): string {
  return path.join(path.dirname(busPath), BACKUPS_DIR)
}

export function snapshotPathOf(busPath: string): string {
  return path.join(path.dirname(busPath), SNAPSHOT_FILE)
}

export function archivePathOf(busPath: string): string {
  return path.join(path.dirname(busPath), ARCHIVE_FILE)
}

export function isMachineBus(home: string, busPath: string): boolean {
  return path.resolve(busPath) === machineBusPath(home)
}

export function isOwnerCheckout(dir: string): boolean {
  return existsSync(path.join(repositoryRoot(dir) ?? dir, OWNER_AGENT_FILE))
}

export function agentLabel(repository: string): string {
  const name = path.basename(repository).toLowerCase().replaceAll(/[^a-z0-9-]+/g, '-')
  return `${AGENT_PREFIX}${name}-${createHash('sha256').update(repository).digest('hex').slice(0, LOCAL_HASH_LENGTH)}`
}

export function defaultBusPath(): string {
  const dir = process.cwd()
  return busPathOf(process.env, os.homedir(), dir, isOwnerCheckout(dir))
}

export function defaultBusDir(): string {
  return busDirOf(defaultBusPath())
}

export function busExpected(): boolean {
  return existsSync(defaultBusPath())
}

export const HOME_BUS_ID = 'home'
export const BUS_LIVE_MS = 24 * 60 * 60 * 1000
export const BUS_FOLDER_FILE = 'board-folder'
const SAFE_ID = /^[\w.-]+$/
const PARENT_STEP = '..'
const HOME_LABEL = `~/${CONSTRUCT_HOME_DIR}`

export interface BusGlance {
  lastAtMs: number | null
  waits: number
}

export interface MachineBus {
  id: string
  label: string
  busPath: string
  waits: number
}

export type BusGlancer = (busPath: string) => BusGlance

export interface CurrentBus {
  id: string
  waits: number
}

export function busIdRefused(home: string, id: string): boolean {
  if (id === HOME_BUS_ID)
    return false
  if (!SAFE_ID.test(id) || !id.includes(REPO_ID_SEPARATOR) || id.startsWith(REPO_ID_SEPARATOR) || id.endsWith(REPO_ID_SEPARATOR) || id.includes(PARENT_STEP))
    return true
  return !insideDir(constructHome(home), path.resolve(repoHome(home, id), BUS_FILE))
}

export function busPathOfId(home: string, id: string): string | null {
  if (busIdRefused(home, id))
    return null
  return id === HOME_BUS_ID ? machineBusPath(home) : path.join(repoHome(home, id), BUS_FILE)
}

export function busIdOfPath(home: string, busPath: string): string | null {
  if (isMachineBus(home, busPath))
    return HOME_BUS_ID
  const id = path.basename(path.dirname(path.resolve(busPath)))
  const own = busPathOfId(home, id)
  return own !== null && path.resolve(own) === path.resolve(busPath) ? id : null
}

export interface BusOpener {
  home: string
  codeDir: string
}

export function schemaIsLeftToMain(file: string, { home = os.homedir(), codeDir = import.meta.dirname }: Partial<BusOpener> = {}): boolean {
  return existsSync(file) && busIdOfPath(home, file) !== null && codeStandsInLinkedWorktree(codeDir)
}

export function busIdOf(env: NodeJS.ProcessEnv, home: string, dir: string): string {
  return busIdOfPath(home, busPathOf(env, home, dir, isOwnerCheckout(dir))) ?? repoIdOf(dir)
}

function folderFileOf(home: string, id: string): string {
  return path.join(path.dirname(busPathOfId(home, id)!), BUS_FOLDER_FILE)
}

export function recordBusFolder(env: NodeJS.ProcessEnv, home: string, dir: string): void {
  const root = repositoryRoot(dir)
  if (root === null)
    return
  const file = folderFileOf(home, busIdOf(env, home, root))
  if (existsSync(path.dirname(file)) && readIfFile(file)?.trim() !== root)
    writeFileSync(file, `${root}\n`)
}

export function busFolderOf(home: string, id: string): string | null {
  if (busIdRefused(home, id))
    return null
  const folder = readIfFile(folderFileOf(home, id))?.trim()
  if (folder === undefined || folder === '' || !path.isAbsolute(folder) || repositoryRoot(folder) !== folder)
    return null
  return busIdOf({}, home, folder) === id ? folder : null
}

function labelOf(home: string, id: string): string {
  if (id !== HOME_BUS_ID)
    return id.split(REPO_ID_SEPARATOR).join('/')
  const folder = busFolderOf(home, id)
  return (folder === null ? null : repoSlugOf(folder)) ?? HOME_LABEL
}

function busIdsOf(home: string, list: (dir: string) => string[]): string[] {
  const ids = existsSync(constructHome(home)) ? list(constructHome(home)).filter(name => !busIdRefused(home, name) && name !== HOME_BUS_ID) : []
  return [HOME_BUS_ID, ...ids.sort()].filter(id => existsSync(busPathOfId(home, id)!))
}

export function machineBuses(home: string, glance: BusGlancer, nowMs: number, current: CurrentBus | null, list: (dir: string) => string[] = dir => readdirSync(dir)): MachineBus[] {
  return busIdsOf(home, list).flatMap((id) => {
    const busPath = busPathOfId(home, id)!
    if (id === current?.id)
      return [{ id, label: labelOf(home, id), busPath, waits: current.waits }]
    const seen = glance(busPath)
    const live = seen.lastAtMs !== null && nowMs - seen.lastAtMs <= BUS_LIVE_MS
    return live ? [{ id, label: labelOf(home, id), busPath, waits: seen.waits }] : []
  })
}
