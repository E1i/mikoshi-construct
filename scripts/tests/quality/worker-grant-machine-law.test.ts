import type { MachineLoad } from '../../core/quality/machine-sessions.js'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import os, { tmpdir } from 'node:os'
import path from 'node:path'
import process from 'node:process'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { MACHINE_DIR_VARIABLE, MACHINE_LIMIT_FILE, setMachineLimit } from '../../core/quality/machine-sessions.js'
import { joinSession, LOCK_DIR_VARIABLE, sessionWorkers } from '../../quality/lock.js'

const CORES = 8
const roots: string[] = []

afterEach(() => {
  vi.unstubAllEnvs()
  vi.restoreAllMocks()
  for (const root of roots.splice(0))
    rmSync(root, { recursive: true, force: true })
})

function scratch(): string {
  const root = mkdtempSync(path.join(tmpdir(), 'worker-grant-'))
  roots.push(root)
  return root
}

function loadOf(busy: number): MachineLoad {
  return { read: () => ({ busy, cores: CORES }) }
}

function onMachine(machineDir: string): void {
  vi.spyOn(os, 'availableParallelism').mockReturnValue(CORES)
  vi.stubEnv(LOCK_DIR_VARIABLE, scratch())
  vi.stubEnv(MACHINE_DIR_VARIABLE, machineDir)
}

function machineThatKeepsSessions(): string {
  const dir = scratch()
  setMachineLimit(dir, 1)
  return dir
}

function writeLimit(dir: string, limit: object): void {
  writeFileSync(path.join(dir, MACHINE_LIMIT_FILE), JSON.stringify(limit))
}

describe('the worker grant is a law of the owner\'s machine', () => {
  it('a machine that keeps no machine sessions is granted cores minus one whatever its load, and a machine that keeps sessions keeps the load grant', () => {
    onMachine(path.join(scratch(), 'no-machine-sessions'))
    for (const busy of [0, 1, CORES])
      expect(sessionWorkers(`/tree/runner-${busy}-${process.pid}`, loadOf(busy))).toBe(CORES - 1)

    onMachine(machineThatKeepsSessions())
    expect(sessionWorkers(`/tree/idle-${process.pid}`, loadOf(0))).toBe(CORES - 1)
    vi.stubEnv(LOCK_DIR_VARIABLE, scratch())
    expect(sessionWorkers(`/tree/loaded-${process.pid}`, loadOf(CORES - 1))).toBe(1)
  })

  it('workers 2 in limit.json grants a gate run 2 vitest workers', () => {
    const dir = machineThatKeepsSessions()
    onMachine(dir)
    writeLimit(dir, { sessions: 1, workers: 2 })
    expect(sessionWorkers(`/tree/two-${process.pid}`, loadOf(0))).toBe(2)
    expect(sessionWorkers(`/tree/two-loaded-${process.pid}`, loadOf(CORES))).toBe(2)

    writeLimit(dir, { sessions: 1, workers: 3 })
    expect(sessionWorkers(`/tree/three-${process.pid}`, loadOf(0))).toBe(3)

    for (const invalid of [0, -1, 1.5, '2', null]) {
      writeLimit(dir, { sessions: 1, workers: invalid })
      vi.stubEnv(LOCK_DIR_VARIABLE, scratch())
      expect(sessionWorkers(`/tree/invalid-${process.pid}`, loadOf(CORES - 1))).toBe(1)
    }

    writeLimit(dir, { sessions: 1 })
    vi.stubEnv(LOCK_DIR_VARIABLE, scratch())
    expect(sessionWorkers(`/tree/absent-${process.pid}`, loadOf(0))).toBe(CORES - 1)
    vi.stubEnv(LOCK_DIR_VARIABLE, scratch())
    expect(sessionWorkers(`/tree/absent-loaded-${process.pid}`, loadOf(CORES - 1))).toBe(1)
  })

  it('a run that cannot record its session still gets the grant the machine fixes, not the per-session share', () => {
    const unwritable = path.join(scratch(), 'a-file')
    writeFileSync(unwritable, '')
    const run = { dir: unwritable, tree: `/tree/unrecorded-${process.pid}`, pid: process.pid, cores: CORES, sessionLimit: 4, isAlive: () => true }
    expect(joinSession({ ...run, workers: 3 })).toBe(3)
    expect(joinSession({ ...run, dedicated: true })).toBe(CORES - 1)
    expect(joinSession(run)).toBe(2)
  })
})
