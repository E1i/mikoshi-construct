import type { BusReduceScope, BusWaitAsk } from '../../core/ports/bus-contract.js'
import type { BusFile, BusFileCheck, HeldRepair, SupervisorRepository } from '../../core/repositories/supervisor-repository.js'
import type { NodeControl } from '../../supervisor/bus-heal.js'
import { mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { specifiersIn } from '../../contract/module-graph/imports.js'
import { backupsDirOf, BUS_FILE } from '../../core/layout/bus-path.js'
import { CONTROL_FILE, healBus } from '../../supervisor/bus-heal.js'

const ROOT = path.resolve(import.meta.dirname, '../../..')
const WITHOUT_A_CONNECTION = ['supervisor-process.ts', 'review-bg-process.ts', 'start-process.ts', 'bus-heal.ts', 'bus-snapshot.ts'].map(file => `scripts/supervisor/${file}`)
const SQLITE = /^(?:node:)?sqlite$/
const NOW = new Date('2026-12-25T12:00:00.000Z')
const EVENTS = [{ id: 1, type: 'one' }, { id: 2, type: 'two' }]
const BROKEN_INDEX = 'row 2 missing from index events_by_type'

const roots: string[] = []

afterEach(() => {
  for (const root of roots.splice(0))
    rmSync(root, { recursive: true, force: true })
})

interface MemoryBus {
  file: BusFile
  done: string[]
  repairs: Parameters<SupervisorRepository['recordRepair']>[]
  held: [string, HeldRepair, BusWaitAsk][]
}

function memoryBus({ duplicate = null }: { duplicate?: string | null } = {}): MemoryBus {
  const root = mkdtempSync(path.join(tmpdir(), 'construct-heal-in-memory-'))
  roots.push(root)
  const done: string[] = []
  const repairs: MemoryBus['repairs'] = []
  const held: MemoryBus['held'] = []
  const refused = (): never => {
    throw new Error('the healing asked for a reading it has no need of')
  }
  let broken = true
  let reducedThrough = 0
  const check: BusFileCheck = {
    integrity: () => [broken ? BROKEN_INDEX : 'ok'],
    eventRows: throughId => EVENTS.filter(row => row.id <= (throughId ?? Infinity)),
    duplicateKey: () => duplicate,
    lastEventId: () => EVENTS.length,
    reducedThrough: () => reducedThrough,
    watermarks: () => [{ projection: 'cards', through_event_id: reducedThrough }],
    close: () => void done.push('close'),
  }
  const records: SupervisorRepository = {
    append: refused,
    shadowProblems: refused,
    lastMainAdvance: refused,
    mainAdvancedSince: refused,
    lastMerge: refused,
    retiringPids: refused,
    queueHeldByGeneration: refused,
    openDrain: refused,
    closeDrain: refused,
    recordStart: refused,
    reduce: (scope: BusReduceScope) => {
      done.push(`reduce ${scope}`)
      reducedThrough = EVENTS.length
      return { applied: EVENTS.length, rejected: 0 }
    },
    recordRepair: (...repair) => void repairs.push(repair),
    recordHeldRepair: (...repair) => void held.push(repair),
  }
  const file: BusFile = {
    busPath: path.join(root, BUS_FILE),
    open: () => ({
      ...check,
      records,
      reindexEvents: () => {
        done.push('reindex')
        broken = false
      },
      vacuum: () => void done.push('vacuum'),
    }),
    check: () => check,
    copyInto: async (target) => {
      mkdirSync(path.dirname(target), { recursive: true })
      done.push('copy')
    },
    unreadableReason: refused,
    putInPlace: refused,
  }
  return { file, done, repairs, held }
}

function memoryNodes(): NodeControl & { questions: string[] } {
  const questions: string[] = []
  return {
    questions,
    stop: async () => ['stopped'],
    stillRunning: () => [],
    stoppedSince: () => NOW,
    hold: question => void questions.push(question),
    restart: () => ['restarted'],
    held: () => questions.length > 0,
    heldForOwner: () => questions.length > 0,
  }
}

describe('the supervisor process holds no connection', () => {
  it('no file of the supervisor process and the healing of the bus imports node:sqlite', () => {
    expect(WITHOUT_A_CONNECTION.filter(file => specifiersIn(file, readFileSync(path.join(ROOT, file), 'utf8')).some(({ text }) => SQLITE.test(text)))).toEqual([])
  })

  it('the healing of the bus works over a repository that has no database behind it', async () => {
    const { file, done, repairs, held } = memoryBus()
    const nodes = memoryNodes()

    const outcome = await healBus({ file, nodes, now: () => NOW }, 'SQLITE_CORRUPT')

    const backup = path.join(backupsDirOf(file.busPath), '2026-12-25T12-00-00-000Z')
    expect(outcome).toMatchObject({ kind: 'healed', backup, broken: [BROKEN_INDEX] })
    expect(done).toEqual(['copy', 'close', 'reindex', 'vacuum', 'reduce pending', 'close'])
    expect(JSON.parse(readFileSync(path.join(backup, CONTROL_FILE), 'utf8'))).toMatchObject({ max_id: 2, count: 2 })
    expect(repairs).toEqual([[NOW.toISOString(), expect.objectContaining({ backup, max_id: 2, count: 2, broken: [BROKEN_INDEX] })]])
    expect([held, nodes.questions]).toEqual([[], []])
  })

  it('a repair that cannot be done is held in the repository with its cause and its backup', async () => {
    const { file, done, repairs, held } = memoryBus({ duplicate: 'twice' })
    const nodes = memoryNodes()

    const outcome = await healBus({ file, nodes, now: () => NOW }, 'SQLITE_CORRUPT')

    expect(outcome).toMatchObject({ kind: 'held' })
    expect(done).not.toContain('reindex')
    expect(repairs).toEqual([])
    expect(held).toEqual([[NOW.toISOString(), { failure: expect.stringContaining('dedupe_key twice twice') as unknown, backup: path.join(backupsDirOf(file.busPath), '2026-12-25T12-00-00-000Z') }, expect.objectContaining({ need: 'decision' })]])
    expect(nodes.questions).toHaveLength(1)
  })
})
