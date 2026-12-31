import type { Status } from '../core/session/handoff-status.js'
import type { FencePolicy } from '../ports/fence/policy.js'
import type { SessionFence } from '../ports/session.js'
import { existsSync, lstatSync, mkdtempSync, realpathSync, rmdirSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { busDirOf } from '../core/layout/bus-path.js'
import { messageOf } from '../core/layout/errors.js'
import { statusOf } from '../core/session/handoff-status.js'
import { writableRoots } from '../ports/fence/policy.js'
import { shiftFencePolicy } from '../ports/shift-settings.js'
import { unlinkedText } from './unlinked-files.js'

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

export function windowFencePolicy(places: WindowPlaces, home: string = os.homedir()): FencePolicy {
  return { ...shiftFencePolicy(places.checkout, [], home, NO_CARD), writes: windowWrites(places) }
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
