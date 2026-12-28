import { spawnSync } from 'node:child_process'
import { appendFileSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import process from 'node:process'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { BUS_CONTRACT } from '../../core/bus-adapter.js'
import { openBus } from '../../core/db.js'
import { BUS_DB_VARIABLE } from '../../core/layout/bus-path.js'
import { HANDOFF_DIR_VARIABLE } from '../../core/layout/handoff-dir.js'
import { importJournal, importJournalFile } from '../../intake/import.js'
import { intakeWritesOf } from '../../intake/intake-repository.js'
import { composeBusTick } from '../../supervisor/run.js'
import { Clock, FakeGitHub } from './github-fake.js'

const IMPORT_ROOT = path.join(import.meta.dirname, '../../cli/import-root.ts')
const HEAD = '29342d7559e14412b73d1d5d6dd216363cfc07c0'
const roots: string[] = []

beforeEach(() => {
  vi.stubEnv('BUS_RERUN', '')
})

afterEach(() => {
  for (const root of roots.splice(0))
    rmSync(root, { recursive: true, force: true })
})

function newRoot(): string {
  const root = mkdtempSync(path.join(tmpdir(), 'bus-import-'))
  roots.push(root)
  return root
}

const JOURNAL = [
  { event: 'path', task: '681', path: 'cheap', ts: '2026-10-01T10:00:00.000Z' },
  { event: 'merge', task: '681', pr: 690, commit: 'c0ffee', ts: '2026-10-01T11:00:00.000Z' },
  { event: 'intake', card: '#753 owner-merges-narrows [implement/runner/S/cheap/owner] · depends — · blocks —', ts: '2026-10-02T09:00:00.000Z' },
  { event: 'stop', card: 656, at: 'merge' },
  { event: 'review', card: { id: 729, name: 'x', line: '#729 x' }, pr: 731, head: HEAD, ts: '2026-10-03T09:00:00.000Z' },
  { event: 'note', text: 'prose' },
].map(entry => JSON.stringify(entry)).join('\n').concat('\nnot json\n')

function rows(db: ReturnType<typeof openBus>): Record<string, unknown>[] {
  return db.prepare('SELECT type, actor, card_id, pr, head, legacy FROM events ORDER BY id').all() as Record<string, unknown>[]
}

describe('the one-time journal import', () => {
  it('the journal imports once as legacy events and a second import adds nothing', () => {
    const db = openBus(path.join(newRoot(), 'bus.db'))
    expect(importJournal(intakeWritesOf(db, BUS_CONTRACT), JOURNAL)).toEqual({ imported: 6, present: 0, unreadable: [7] })
    const first = db.prepare('SELECT * FROM events ORDER BY id').all()
    expect(first.every(row => row.legacy === 1 && row.actor === null)).toBe(true)
    expect(importJournal(intakeWritesOf(db, BUS_CONTRACT), JOURNAL)).toEqual({ imported: 0, present: 6, unreadable: [7] })
    expect(db.prepare('SELECT * FROM events ORDER BY id').all()).toEqual(first)
    db.close()
  })

  it('imports a journal that grew since the last import by its new lines only', () => {
    const db = openBus(path.join(newRoot(), 'bus.db'))
    importJournal(intakeWritesOf(db, BUS_CONTRACT), JOURNAL)
    const grown = `${JOURNAL}${JSON.stringify({ event: 'note', text: 'prose' })}\n`
    expect(importJournal(intakeWritesOf(db, BUS_CONTRACT), grown)).toEqual({ imported: 1, present: 6, unreadable: [7] })
    db.close()
  })

  it('the import leaves ghosts.jsonl byte-identical', () => {
    const root = newRoot()
    const journal = path.join(root, 'ghosts.jsonl')
    writeFileSync(journal, JOURNAL)
    const before = readFileSync(journal)
    const db = openBus(path.join(root, 'bus.db'))
    importJournal(intakeWritesOf(db, BUS_CONTRACT), readFileSync(journal, 'utf8'))
    importJournal(intakeWritesOf(db, BUS_CONTRACT), readFileSync(journal, 'utf8'))
    db.close()
    expect(readFileSync(journal).equals(before)).toBe(true)
  })

  it('a card given as slug, number or object imports as one integer card_id', () => {
    const db = openBus(path.join(newRoot(), 'bus.db'))
    importJournal(intakeWritesOf(db, BUS_CONTRACT), JOURNAL)
    expect(rows(db)).toEqual([
      { type: 'path', actor: null, card_id: 681, pr: null, head: null, legacy: 1 },
      { type: 'merge', actor: null, card_id: 681, pr: 690, head: null, legacy: 1 },
      { type: 'intake', actor: null, card_id: 753, pr: null, head: null, legacy: 1 },
      { type: 'stop', actor: null, card_id: 656, pr: null, head: null, legacy: 1 },
      { type: 'review', actor: null, card_id: 729, pr: 731, head: HEAD, legacy: 1 },
      { type: 'note', actor: null, card_id: null, pr: null, head: null, legacy: 1 },
    ])
    db.close()
  })

  it('keeps each journal line verbatim as the payload', () => {
    const db = openBus(path.join(newRoot(), 'bus.db'))
    importJournal(intakeWritesOf(db, BUS_CONTRACT), JOURNAL)
    const payloads = db.prepare('SELECT payload FROM events ORDER BY id').all().map(row => row.payload)
    expect(payloads).toEqual(JOURNAL.split('\n').slice(0, 6))
    db.close()
  })
})

describe('the import command', () => {
  it('opens the bus it names, imports the journal once and says what was already present', () => {
    const root = realpathSync(newRoot())
    writeFileSync(path.join(root, 'ghosts.jsonl'), JOURNAL)
    const busPath = path.join(root, 'bus.db')
    const run = (): string => {
      const { stdout, stderr } = spawnSync(process.execPath, ['--import', import.meta.resolve('tsx'), IMPORT_ROOT], { cwd: root, encoding: 'utf8', env: { ...process.env, HOME: root, [HANDOFF_DIR_VARIABLE]: root, [BUS_DB_VARIABLE]: busPath } })
      return `${stdout}${stderr}`
    }
    expect(run()).toContain('imported 6, already present 0, unreadable 1 (lines 7)')
    expect(run()).toContain('imported 0, already present 6, unreadable 1 (lines 7)')
    const db = openBus(busPath)
    expect(rows(db)).toHaveLength(6)
    db.close()
  })
})

describe('the tick after the one-time import', () => {
  it('a journal line appended after the one-time import is not imported by a tick', () => {
    const root = newRoot()
    const journal = path.join(root, 'ghosts.jsonl')
    writeFileSync(journal, JOURNAL)
    vi.stubEnv(HANDOFF_DIR_VARIABLE, root)
    const busPath = path.join(root, 'bus.db')
    const db = openBus(busPath)
    expect(importJournalFile(intakeWritesOf(db, BUS_CONTRACT), journal)).toMatchObject({ imported: 6 })
    appendFileSync(journal, `${JSON.stringify({ event: 'merge', task: '682', pr: 691, commit: 'c0ffee', ts: '2026-10-04T11:00:00.000Z' })}\n`)
    const clock = new Clock()
    const { busTick } = composeBusTick(db, busPath, new FakeGitHub().client, () => ({ status: 201, headers: {}, body: null }), clock.now, root, {})
    expect(busTick.run()?.poll.kind).toBe('ticked')
    expect(db.prepare('SELECT count(*) AS legacy FROM events WHERE legacy = 1').get()).toEqual({ legacy: 6 })
    db.close()
    vi.unstubAllEnvs()
  })
})
