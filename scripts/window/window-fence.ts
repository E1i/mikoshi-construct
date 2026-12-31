import type { Status } from '../core/session/handoff-status.js'
import type { FencePolicy, ProtectedPath } from '../ports/fence/policy.js'
import type { SessionFence } from '../ports/session.js'
import { existsSync, lstatSync, mkdtempSync, realpathSync, rmdirSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { repositoryRoot } from '../core/layout/built-entry.js'
import { busDirOf } from '../core/layout/bus-path.js'
import { messageOf } from '../core/layout/errors.js'
import { statusOf } from '../core/session/handoff-status.js'
import { readableRoots, writableRoots } from '../ports/fence/policy.js'
import { shiftFencePolicy } from '../ports/shift-settings.js'
import { unlinkedText } from './unlinked-files.js'

const INSTALLED_PACKAGES = `${path.sep}node_modules${path.sep}`

export const LOGINS_CLOSED_TO_THE_WINDOW = ['Library/Keychains', '.config/gh', '.config/git', '.gitconfig'] as const

export const INSTRUCTIONS_CLOSED_TO_THE_WINDOW: readonly ProtectedPath[] = [
  { path: '.claude', kind: 'folder' },
  { path: '.github/workflows', kind: 'folder' },
  { path: 'CLAUDE.md', kind: 'file' },
  { path: 'AGENTS.md', kind: 'file' },
  { path: 'architecture/window-core.md', kind: 'file' },
  { path: 'architecture/owner-merges.md', kind: 'file' },
  { path: 'architecture/security-invariants.md', kind: 'file' },
  { path: 'scripts/ports/shift-settings.ts', kind: 'file' },
  { path: 'scripts/ports/isolation.ts', kind: 'file' },
  { path: 'contract/accepted.json', kind: 'file' },
]

const SQLITE_SIDECARS = ['-wal', '-shm', '-journal']
const NO_CARD = null
const STREAMS_PREFIX = 'miko-turn-'

export interface WindowPlaces {
  checkout: string
  handoffDir: string
  busPath: string
  cardTrees: readonly string[]
}

function windowWrites({ handoffDir, busPath, cardTrees }: WindowPlaces): string[] {
  return [...new Set([handoffDir, busDirOf(busPath), busPath, ...SQLITE_SIDECARS.map(suffix => `${busPath}${suffix}`), ...cardTrees])]
}

function commandsOfTheFactory(root: string = repositoryRoot(import.meta.dirname, '..', '..')): string {
  const installed = root.indexOf(INSTALLED_PACKAGES)
  return installed === -1 ? root : root.slice(0, installed + INSTALLED_PACKAGES.length - 1)
}

function spellingsOf(file: string): string[] {
  return existsSync(file) ? [file, realpathSync(file)] : [file]
}

function meet(one: string, other: string): boolean {
  return spellingsOf(one).some(left => spellingsOf(other).some(right => `${left}${path.sep}`.startsWith(`${right}${path.sep}`) || `${right}${path.sep}`.startsWith(`${left}${path.sep}`)))
}

function withLoginsClosed(policy: FencePolicy, home: string): FencePolicy {
  for (const login of LOGINS_CLOSED_TO_THE_WINDOW.map(place => path.join(home, place))) {
    const opening = readableRoots(policy).find(root => meet(root, login))
    if (opening !== undefined)
      throw new Error(`the fence of a window turn would open ${login} through ${opening}: what the window needs from GitHub it asks of the bus`)
  }
  return policy
}

export function windowFencePolicy(places: WindowPlaces, home: string = os.homedir()): FencePolicy {
  const shift = shiftFencePolicy(places.checkout, [], home, NO_CARD)
  const instructions = INSTRUCTIONS_CLOSED_TO_THE_WINDOW.map(({ path: place, kind }) => ({ path: path.join(places.checkout, place), kind }))
  return withLoginsClosed({ ...shift, writes: windowWrites(places), protectedPaths: [...shift.protectedPaths, ...instructions], reads: [...new Set([...shift.reads, commandsOfTheFactory()])] }, home)
}

export function windowFence(places: WindowPlaces, start: Omit<SessionFence, 'policyOf'> = {}): SessionFence {
  return { ...start, policyOf: () => windowFencePolicy(places) }
}

export function streamsFolderOutside(places: WindowPlaces, temporary: string = os.tmpdir()): string {
  const folder = mkdtempSync(path.join(realpathSync(temporary), STREAMS_PREFIX))
  const root = writableRoots(windowFencePolicy(places)).find(writable => existsSync(writable) && folder.startsWith(`${realpathSync(writable)}${path.sep}`))
  if (root === undefined)
    return folder
  rmdirSync(folder)
  throw new Error(`the streams of a turn would stand in ${root}, which the fence lets the turn write`)
}

export function unlinkedTextUnder(root: string): (file: string) => string | null {
  const folder = realpathSync(root)
  return (file) => {
    const place = path.join(folder, file)
    const text = unlinkedText(place)
    if (text !== null && realpathSync(place) !== place)
      throw new Error(`${place} stands behind a link, so it is not opened`)
    return text
  }
}

export interface HandoffReader {
  status: () => Status | null | undefined
  mtime: () => number | undefined
  text: () => string | null
}

export function handoffReader(handoff: string): HandoffReader {
  const read = unlinkedTextUnder(path.dirname(handoff))
  const textOrRefusal = (): { text: string | null } | { refused: string } => {
    try {
      return { text: read(path.basename(handoff)) }
    }
    catch (error) {
      return { refused: messageOf(error) }
    }
  }
  const textOf = (): string | null => {
    const found = textOrRefusal()
    return 'text' in found ? found.text : null
  }
  return {
    status: () => {
      const text = textOf()
      return text === null ? undefined : statusOf(text)
    },
    mtime: () => textOf() === null ? undefined : lstatSync(handoff, { throwIfNoEntry: false })?.mtimeMs,
    text: () => {
      const found = textOrRefusal()
      return 'text' in found ? found.text : `${found.refused}. Remove it and write the handoff anew.`
    },
  }
}
