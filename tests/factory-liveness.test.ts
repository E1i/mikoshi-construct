import type { BusDb } from '../src/commands/cost/bus.js'
import type { LivenessBus } from '../src/commands/liveness.js'
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { appendEvent, openBus } from '../scripts/core/db.js'
import { WINDOW_HEARTBEAT } from '../scripts/core/events.js'
import { projectKey } from '../src/client-record.js'
import { LIVENESS_BUS } from '../src/commands/board/index.js'
import { openReadOnlyBus, readOnlyBus } from '../src/commands/cost/bus.js'
import { clientTranscriptReader, factoryLiveness, WINDOW_SILENT_MS } from '../src/commands/liveness.js'

const NOW = Date.parse('2026-10-29T12:00:00.000Z')

function busFile(): string {
  return path.join(mkdtempSync(path.join(tmpdir(), 'factory-liveness-')), 'bus.db')
}

function beat(file: string, session: string, ageMs: number): string {
  const ts = new Date(NOW - ageMs).toISOString()
  const db = openBus(file)
  try {
    appendEvent(db, { ts, type: WINDOW_HEARTBEAT, actor: `worker:window:${session}`, cardId: null, pr: null, head: null, dedupeKey: `${WINDOW_HEARTBEAT}:${session}:${ts}`, payload: { session, mode: 'tab' }, legacy: false })
  }
  finally {
    db.close()
  }
  return ts
}

describe('the factory is live while its newest window.heartbeat is fresh', () => {
  it('a fresh window.heartbeat reads live and names the beat', () => {
    const file = busFile()
    beat(file, 'old', WINDOW_SILENT_MS * 3)
    const newest = beat(file, 'new', 60_000)
    expect(factoryLiveness(file, NOW, LIVENESS_BUS)).toEqual({ state: 'live', lastBeat: newest })
  })

  it('a window.heartbeat older than the silence reads offline', () => {
    const file = busFile()
    const stale = beat(file, 'tab-1', WINDOW_SILENT_MS + 1)
    expect(factoryLiveness(file, NOW, LIVENESS_BUS)).toEqual({ state: 'offline', lastBeat: stale })
  })

  it('a bus with no window.heartbeat reads offline', () => {
    const file = busFile()
    openBus(file).close()
    expect(factoryLiveness(file, NOW, LIVENESS_BUS)).toEqual({ state: 'offline', lastBeat: null })
  })

  it('reads the newest window.heartbeat through the bus port it is handed', () => {
    const file = busFile()
    writeFileSync(file, '')
    const asked: string[] = []
    const beatAt = new Date(NOW - 1_000).toISOString()
    const port: LivenessBus = Object.assign(<T>(_: string, read: (db: BusDb) => T): T => read({} as BusDb), { newestAt: (_: BusDb, type: string) => {
      asked.push(type)
      return beatAt
    } })
    expect(factoryLiveness(file, NOW, port)).toEqual({ state: 'live', lastBeat: beatAt })
    expect(asked).toEqual([WINDOW_HEARTBEAT])
  })

  it('an absent bus, or the empty bus attach leaves, reads offline', () => {
    const file = busFile()
    expect(factoryLiveness(file, NOW, LIVENESS_BUS)).toEqual({ state: 'offline', lastBeat: null })
    writeFileSync(file, '')
    expect(factoryLiveness(file, NOW, LIVENESS_BUS)).toEqual({ state: 'offline', lastBeat: null })
  })
})

describe('the reader liveness is handed opens the bus read-only', () => {
  const A_WRITE = 'CREATE TABLE written_by_a_reader (id INTEGER)'

  function existingBus(): string {
    const file = busFile()
    openBus(file).close()
    return file
  }

  it('openReadOnlyBus refuses a write', () => {
    const db = openReadOnlyBus(existingBus())
    try {
      expect(() => db.exec(A_WRITE)).toThrow(/readonly/i)
    }
    finally {
      db.close()
    }
  })

  it('readOnlyBus hands its reader a connection that refuses a write, and closes it after', () => {
    const file = existingBus()
    expect(() => readOnlyBus(file, db => db.exec(A_WRITE))).toThrow(/readonly/i)
    expect(readOnlyBus(file, db => db).isOpen).toBe(false)
  })
})

describe('the client transcript reader', () => {
  afterEach(() => {
    vi.unstubAllEnvs()
  })

  it('reads the session file under the client projects directory of the user home', () => {
    const home = mkdtempSync(path.join(tmpdir(), 'liveness-home-'))
    vi.stubEnv('HOME', home)
    const worktree = '/trees/card-7'
    const directory = path.join(home, '.claude', 'projects', projectKey(worktree))
    mkdirSync(directory, { recursive: true })
    writeFileSync(path.join(directory, 'session-1.jsonl'), '{"timestamp":"2026-10-29T11:59:00.000Z"}\n')
    expect(clientTranscriptReader(worktree, 'session-1')).toBe('{"timestamp":"2026-10-29T11:59:00.000Z"}\n')
    expect(clientTranscriptReader(worktree, 'session-2')).toBeNull()
  })
})
