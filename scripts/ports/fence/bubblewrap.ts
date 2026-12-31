import type { ProgramResult, Programs } from '../child-process.js'
import type { FencePolicy, ProtectedPath } from './policy.js'
import type { FencePlace } from './profile.js'
import { closeSync, lstatSync, mkdirSync, openSync, readdirSync, readFileSync, readlinkSync, rmdirSync, statSync, unlinkSync } from 'node:fs'
import path from 'node:path'
import process from 'node:process'
import { fileURLToPath } from 'node:url'
import { unresolvedCommandWord } from '../command-on-path.js'
import { readableRoots, writableRoots } from './policy.js'
import { holds, protectedAncestors, realPlace } from './profile.js'

export const BUBBLEWRAP = 'bwrap'
export const HIDDEN_ROOTS = ['/tmp', '/run'] as const
export const ASKS_NODE_ITS_VERSION = [process.execPath, '--version'] as const

export const PACKAGES_SCRATCH = ['.vite', '.vite-temp', '.vitest-cache', '.cache'] as const

const PACKAGE = 'bubblewrap'
const PACKAGES_FOLDER = 'node_modules'
const OWN_NAMESPACES = ['--unshare-all', '--unshare-user', '--die-with-parent', '--new-session']
const MACHINE_READ_ONLY = ['--ro-bind', '/', '/', '--dev', '/dev', '--proc', '/proc']

interface NamespaceSetting {
  file: string
  forbids: (value: string) => boolean
  allow: (program: string) => string
}

const NAMESPACE_SETTINGS: readonly NamespaceSetting[] = [
  { file: '/proc/sys/kernel/unprivileged_userns_clone', forbids: value => value === '0', allow: () => 'run sudo sysctl -w kernel.unprivileged_userns_clone=1' },
  { file: '/proc/sys/user/max_user_namespaces', forbids: value => value === '0', allow: () => 'run sudo sysctl -w user.max_user_namespaces=15000' },
  { file: '/proc/sys/kernel/apparmor_restrict_unprivileged_userns', forbids: value => value !== '0', allow: program => `give ${program} an AppArmor profile with the rule "userns,", or run sudo sysctl -w kernel.apparmor_restrict_unprivileged_userns=0` },
]

export type SettingReader = (file: string) => string | null

export interface BubblewrapMachine {
  programs: Programs
  searchPath: string
  setting?: SettingReader
}

function systemSetting(file: string): string | null {
  try {
    return readFileSync(file, 'utf8').trim()
  }
  catch {
    return null
  }
}

function exists(file: string): boolean {
  try {
    return statSync(file, { throwIfNoEntry: false }) !== undefined
  }
  catch {
    return false
  }
}

function isLink(file: string): boolean {
  try {
    return lstatSync(file).isSymbolicLink()
  }
  catch {
    return false
  }
}

function linksOn(file: string, seen: Set<string> = new Set()): string[] {
  const parent = path.dirname(file)
  if (parent === file)
    return []
  const before = linksOn(parent, seen)
  const at = path.join(realPlace(parent), path.basename(file))
  if (seen.has(at) || !isLink(at))
    return before
  seen.add(at)
  return [...before, at, ...linksOn(path.resolve(path.dirname(at), readlinkSync(at)), seen)]
}

function leadsNowhere(file: string): boolean {
  return linksOn(file).length > 0
}

function heldBy(folders: readonly string[], file: string): boolean {
  return folders.some(folder => holds(folder, file))
}

function depthOf(file: string): number {
  return file.split(path.sep).filter(part => part !== '').length
}

function parentsFirst(files: readonly string[]): string[] {
  return [...new Set(files)].sort((one, other) => depthOf(one) - depthOf(other))
}

function writableIn(policy: FencePolicy, place: FencePlace): string[] {
  return parentsFirst([...writableRoots(policy), place.clientHome, place.temporary])
}

function closedIn(policy: FencePolicy, writable: readonly string[]): ProtectedPath[] {
  const closed = policy.protectedPaths.flatMap(({ path: file, kind }) => {
    const real = realPlace(file)
    return (heldBy(writable, real) ? [real] : writable.filter(root => holds(real, root))).map(each => ({ path: each, kind }))
  })
  return closed
    .filter((entry, index) => !closed.some((other, at) => holds(other.path, entry.path) && (other.path !== entry.path || at < index)))
    .filter(entry => !leadsNowhere(entry.path))
}

function heldLinks(policy: FencePolicy, writable: readonly string[], closed: readonly ProtectedPath[]): string[] {
  const links = policy.protectedPaths.flatMap(entry => linksOn(entry.path))
  return [...new Set(links)].filter(link => heldBy(writable, link) && !heldBy(closed.map(entry => entry.path), link))
}

function foldersOfLinks(links: readonly string[], writable: readonly string[]): string[] {
  const loose = links.find(link => writable.includes(path.dirname(link)))
  if (loose !== undefined)
    throw new Error(`the protected path ${loose} is a link straight in the writable folder ${path.dirname(loose)}, and ${BUBBLEWRAP} cannot keep it from being replaced; put the folder itself there`)
  return [...new Set(links.map(link => path.dirname(link)))]
}

function scratchIn(folders: readonly string[]): ProtectedPath[] {
  return folders
    .filter(folder => path.basename(folder) === PACKAGES_FOLDER)
    .flatMap(folder => PACKAGES_SCRATCH.map(name => ({ path: path.join(folder, name), kind: 'folder' as const })))
}

function writtenKind(file: string): ProtectedPath['kind'] {
  return path.extname(file) === '' ? 'folder' : 'file'
}

function missingParents(file: string): string[] {
  const parent = path.dirname(file)
  return exists(parent) ? [] : [...missingParents(parent), parent]
}

function make({ path: file, kind }: ProtectedPath): void {
  if (kind === 'folder')
    mkdirSync(file)
  else
    closeSync(openSync(file, 'wx'))
}

function removeIfStillEmpty({ path: file, kind }: ProtectedPath): void {
  try {
    if (kind === 'folder')
      rmdirSync(file)
    else if (statSync(file).size === 0)
      unlinkSync(file)
  }
  catch {}
}

export function makeMountPoints(policy: FencePolicy, place: FencePlace): () => void {
  const writable = writableIn(policy, place)
  const closed = closedIn(policy, writable)
  const scratch = scratchIn(foldersOfLinks(heldLinks(policy, writable, closed), writable))
  const made: ProtectedPath[] = []
  const removeMade = (): void => made.splice(0).reverse().forEach(removeIfStillEmpty)
  try {
    for (const point of [...writable.map(file => ({ path: file, kind: writtenKind(file) })), ...closed, ...scratch]) {
      if (exists(point.path))
        continue
      for (const missing of [...missingParents(point.path).map(folder => ({ path: folder, kind: 'folder' as const })), point]) {
        make(missing)
        made.push(missing)
      }
    }
  }
  catch (error) {
    removeMade()
    throw error
  }
  return removeMade
}

function onto(option: '--ro-bind' | '--bind', files: readonly string[]): string[] {
  return files.flatMap(file => [option, file, file])
}

function linksToCommands({ commands = [] }: FencePlace, hidden: readonly string[], shown: readonly string[]): string[] {
  const links = commands.flatMap(command => linksOn(command))
  return [...new Set(links)].filter(link => heldBy(hidden, link) && !heldBy(shown, link)).flatMap(link => ['--symlink', readlinkSync(link), link])
}

export function bubblewrapMounts(policy: FencePolicy, place: FencePlace, programs: readonly string[], hiddenRoots: readonly string[] = HIDDEN_ROOTS): string[] {
  const writable = writableIn(policy, place)
  const readable = parentsFirst([...readableRoots(policy), ...place.tools]).filter(file => exists(file) && !heldBy(writable, file))
  const hidden = parentsFirst([place.home, ...hiddenRoots].map(realPlace)).filter(folder => exists(folder) && !heldBy([...readable, ...writable], folder))
  const closedEntries = closedIn(policy, writable)
  const closed = closedEntries.map(entry => entry.path)
  const links = heldLinks(policy, writable, closedEntries)
  const ofLinks = foldersOfLinks(links, writable)
  const opened = parentsFirst([...writable, ...protectedAncestors([...closed, ...links], writable)])
  const besideLinks = ofLinks
    .flatMap(folder => readdirSync(folder).map(name => path.join(folder, name)))
    .filter(file => !isLink(file) && !opened.includes(file) && !heldBy(closed, file))
  return [
    ...hidden.flatMap(folder => ['--tmpfs', folder]),
    ...linksToCommands(place, hidden, [...readable, ...writable]),
    ...onto('--ro-bind', readable),
    ...opened.flatMap(folder => onto(ofLinks.includes(folder) ? '--ro-bind' : '--bind', [folder])),
    ...onto('--bind', besideLinks),
    ...onto('--ro-bind', programs),
    ...onto('--ro-bind', closed),
    ...hidden.flatMap(folder => ['--remount-ro', folder]),
  ]
}

export function bubblewrapArguments(policy: FencePolicy, place: FencePlace, proxySocket: string, hiddenRoots?: readonly string[]): (command: string, args: readonly string[]) => string[] {
  const node = realPlace(process.execPath)
  const relay = realPlace(fileURLToPath(new URL('./relay.mjs', import.meta.url)))
  const mounts = bubblewrapMounts(policy, place, [node, relay], hiddenRoots)
  return (command, args) => [...OWN_NAMESPACES, ...MACHINE_READ_ONLY, ...mounts, '--chdir', policy.tree, '--', node, relay, String(place.proxyPort), proxySocket, command, ...args]
}

export function foldersTheClientMayChange(policy: FencePolicy, place: FencePlace): string[] {
  return [policy.tree, ...writableIn(policy, place)]
}

export function bubblewrapOn(searchPath: string, changeable: readonly string[]): string {
  const folders = searchPath.split(path.delimiter).filter(folder => path.isAbsolute(folder) && unresolvedCommandWord(BUBBLEWRAP, folder) === null)
  const program = folders
    .filter(folder => !heldBy(changeable, realPlace(folder)))
    .map(folder => realPlace(path.join(folder, BUBBLEWRAP)))
    .find(file => !heldBy(changeable, file))
  if (program === undefined)
    throw new Error(`${BUBBLEWRAP} is not found on PATH${folders.length === 0 ? '' : ' outside the folders the client may write'}; install the package ${PACKAGE} (apt install ${PACKAGE}, dnf install ${PACKAGE} or pacman -S ${PACKAGE})`)
  return program
}

export function whatItSaid({ startError, errors, exitCode }: ProgramResult): string {
  return startError?.message ?? (errors.trim() || `exit ${exitCode}`)
}

function explained(program: string, said: string, setting: SettingReader): string {
  const forbidding = NAMESPACE_SETTINGS.find(({ file, forbids }) => {
    const value = setting(file)
    return value !== null && forbids(value)
  })
  const refusal = `${program} did not start: ${said}`
  return forbidding === undefined ? refusal : `${refusal}; ${forbidding.file} is ${setting(forbidding.file)}, so this system forbids the user namespaces it needs: ${forbidding.allow(program)}`
}

function rehearsed(programs: Programs, program: string): ProgramResult {
  return programs.run(program, [...OWN_NAMESPACES, ...MACHINE_READ_ONLY, '--', ...ASKS_NODE_ITS_VERSION])
}

export function whyBubblewrapCannotStart({ programs, searchPath, setting = systemSetting }: BubblewrapMachine, changeable: readonly string[]): string | null {
  try {
    const program = bubblewrapOn(searchPath, changeable)
    const rehearsal = rehearsed(programs, program)
    return rehearsal.exitCode === 0 ? null : explained(program, whatItSaid(rehearsal), setting)
  }
  catch (error) {
    return (error as Error).message
  }
}
