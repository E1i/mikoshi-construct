import { readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'

const ROOT = path.resolve(import.meta.dirname, '../../..')
const SUPERVISOR = path.join(ROOT, 'scripts/supervisor/supervisor.ts')
const RATCHET = path.join(ROOT, 'contract/ratchet.json')
const LINE_FLOOR = 800
const SUPERVISOR_ROW = 'lines:scripts/supervisor/supervisor.ts'
const NAMES_KEPT_ON_THE_ROOT = ['WorkerKeeper', 'restartSilent', 'restartSilentSupervisor', 'recordWorkerDown', 'backoffMs', 'stopInstance', 'psStartOf', 'livesIn', 'lstartToIso', 'outsideGroup', 'groupedPsList', 'outsideOwnGroup', 'SUPERVISOR_LAUNCH', 'KEEP_BASE_MS', 'KEEP_MAX_MS', 'FAILURES_REPORTED', 'KeeperParts', 'SupervisorWatch', 'SwitchControl', 'WorkerDown', 'GroupedProcess']

function exportedNames(source: string): Set<string> {
  const listed = [...source.matchAll(/^export (?:type )?\{([^}]+)\}/gm)].flatMap(match => match[1]!.split(','))
  return new Set(listed.map(name => name.trim()).filter(name => name !== ''))
}

describe('the supervisor process root holds its wiring, not its helpers', () => {
  it('scripts/supervisor/supervisor.ts is at most 800 lines', () => {
    expect(readFileSync(SUPERVISOR, 'utf8').split('\n').length).toBeLessThanOrEqual(LINE_FLOOR)
  })

  it('the ratchet carries no lines row for the supervisor', () => {
    expect(Object.keys(JSON.parse(readFileSync(RATCHET, 'utf8')) as Record<string, number>)).not.toContain(SUPERVISOR_ROW)
  })

  it('every moved helper is still re-exported by the supervisor module', () => {
    const exported = exportedNames(readFileSync(SUPERVISOR, 'utf8'))

    expect(NAMES_KEPT_ON_THE_ROOT.filter(name => !exported.has(name))).toEqual([])
  })
})
