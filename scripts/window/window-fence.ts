import type { FencePolicy } from '../ports/fence/policy.js'
import type { SessionFence } from '../ports/session.js'
import os from 'node:os'
import { busDirOf } from '../core/layout/bus-path.js'
import { shiftFencePolicy } from '../ports/shift-settings.js'

const SQLITE_SIDECARS = ['-wal', '-shm', '-journal']
const NO_CARD = null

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
