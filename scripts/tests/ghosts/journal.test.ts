import { existsSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { describe, expect, it } from 'vitest'
import { Rejection } from '../../core/events/stored-event.js'
import { approvalOf, journalEvents, revocationOf, revokeEvent } from '../../ladder/approval.js'
import { ghostJournalAt, journalText, recordGhostLine, taskLine } from '../../ladder/journal.js'
import { busContractOnFakeStore } from '../bus/bus-fake.js'
import { contract } from '../bus/merge-detection.js'
import { ownBusFilePerTest } from './own-bus.js'

const BUS_CONTRACT = busContractOnFakeStore(DatabaseSync, Rejection, contract)
const { ghostLinesText } = BUS_CONTRACT

const ROOT = path.resolve(import.meta.dirname, '../../..')
const JOURNAL = 'scripts/ladder/journal.ts'
const OLD_JOURNAL = 'scripts/core/journal.ts'
const SOURCE_FOLDERS = ['scripts', 'src', 'tests'] as const
const SOURCE_FILE = /\.(?:ts|mts|js|mjs)$/
const SCRIPT_SUFFIX = /\.(?:ts|js)$/
const SPECIFIER = /\b(?:from|import)\s*(?:\(\s*)?['"](\.[^'"]+)['"]/g

function sourceFiles(): string[] {
  return SOURCE_FOLDERS.flatMap(folder => readdirSync(path.join(ROOT, folder), { recursive: true, withFileTypes: true })
    .filter(entry => entry.isFile())
    .map(entry => path.relative(ROOT, path.join(entry.parentPath, entry.name)))
    .filter(file => SOURCE_FILE.test(file) && !file.split(path.sep).includes('node_modules')))
}

function importsOf(file: string): string[] {
  return [...readFileSync(path.join(ROOT, file), 'utf8').matchAll(SPECIFIER)]
    .map(match => path.join(path.dirname(file), match[1]!).replace(SCRIPT_SUFFIX, ''))
}

function importersOf(target: string): string[] {
  const wanted = path.normalize(target).replace(SCRIPT_SUFFIX, '')
  return sourceFiles().filter(file => importsOf(file).includes(wanted))
}

function ghostLines(busPath: string): Record<string, unknown>[] {
  return ghostLinesText(busPath).split('\n').filter(line => line !== '').map(line => JSON.parse(line) as Record<string, unknown>)
}

const BASE_ENTRY = {
  task: 'g1',
  session: 'sess-1',
  role: 'ghost' as const,
  role_version: 1,
  instruction_sha: 'c'.repeat(64),
  baseSha: 'abc123',
  sketch: null,
  install: 0,
  exit: 0,
  ladder: 'done',
  run: 'run-1',
  iterations: 1,
  class: null,
  contour: null,
  resultLine: 'present' as const,
  total_cost_usd: 0.5,
  num_turns: 7,
  duration_ms: 1000,
  usage: { input_tokens: 1 },
  agreedSha256: 'a'.repeat(64),
  approvedSha256: 'b'.repeat(64),
  approvedSketch: null,
  rangeDiff: null,
  argsSha256: null,
  expected: { kind: 'forecast' as const, tokens: 166_000, minutes: 12, basis: { effort: 'medium' as const, n: 61 } },
  actual: { tokens: 100, minutes: 10 / 60 },
}

const busOf = ownBusFilePerTest(BUS_CONTRACT)
const journalOf = () => ghostJournalAt(busOf(), BUS_CONTRACT, ghostLinesText)

describe('the place of the journal', () => {
  it('the journal stands in the folder of the ladder, and nothing imports its old path', () => {
    expect(existsSync(path.join(ROOT, JOURNAL))).toBe(true)
    expect(existsSync(path.join(ROOT, OLD_JOURNAL))).toBe(false)
    expect(importersOf(JOURNAL)).toContain(path.normalize('scripts/ladder/approval.ts'))
    expect(importersOf(OLD_JOURNAL)).toEqual([])
  })
})

describe('taskLine', () => {
  it('builds the task line with the documented keys', () => {
    const row = taskLine(BASE_ENTRY)
    expect(Object.keys(row).sort()).toEqual(['baseSha', 'class', 'contour', 'duration_ms', 'event', 'exit', 'install', 'iterations', 'ladder', 'num_turns', 'resultLine', 'review', 'role', 'role_version', 'instruction_sha', 'run', 'session', 'sketch', 'task', 'total_cost_usd', 'ts', 'usage', 'agreedSha256', 'approvedSha256', 'approvedSketch', 'rangeDiff', 'argsSha256', 'expected', 'actual'].sort())
    expect(row.event).toBe('task')
    expect(row.review).toBeNull()
    expect(row.ts).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,3})?Z$/)
  })
})

describe('recordGhostLine', () => {
  it('writes the line to the bus as a ghost.line event and reads it back', () => {
    recordGhostLine(journalOf(), 'test', taskLine({ ...BASE_ENTRY, sketch: '0123456789abcdef0123456789abcdef01234567' }))
    recordGhostLine(journalOf(), 'test', taskLine(BASE_ENTRY))

    const rows = ghostLines(busOf())
    expect(rows).toHaveLength(2)
    expect(rows[0]!.sketch).toBe('0123456789abcdef0123456789abcdef01234567')
    expect(rows[0]!.baseSha).toBe('abc123')
    expect(rows[1]!.sketch).toBeNull()
  })

  it('keeps the lines in the order they were written', () => {
    recordGhostLine(journalOf(), 'test', taskLine({ ...BASE_ENTRY, task: 'g1' }))
    recordGhostLine(journalOf(), 'test', taskLine({ ...BASE_ENTRY, task: 'g2' }))

    expect(ghostLines(busOf()).map(line => line.task)).toEqual(['g1', 'g2'])
  })

  it('gives the same text as journalText when there is no legacy file', () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'ghosts-journal-'))
    recordGhostLine(journalOf(), 'test', taskLine(BASE_ENTRY))

    expect(journalText(path.join(dir, 'ghosts.jsonl'), journalOf())).toBe(ghostLinesText(busOf()))
  })
})

describe('journalText', () => {
  it('holds the legacy file byte for byte before the lines of the bus', () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'ghosts-journal-'))
    const journal = path.join(dir, 'ghosts.jsonl')
    const existing = '{"event":"review","task":"g0","verdict":"changes","ts":"2026-09-27T20:00:00.000Z"}\n'
    writeFileSync(journal, existing)
    recordGhostLine(journalOf(), 'test', taskLine(BASE_ENTRY))

    const text = journalText(journal, journalOf())
    expect(text.startsWith(existing)).toBe(true)
    expect(text.split('\n').filter(line => line !== '')).toHaveLength(2)
  })

  it('separates a legacy file with no final newline from the lines of the bus', () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'ghosts-journal-'))
    const journal = path.join(dir, 'ghosts.jsonl')
    writeFileSync(journal, '{"event":"note","task":"g0"}')
    recordGhostLine(journalOf(), 'test', taskLine(BASE_ENTRY))

    expect(journalText(journal, journalOf()).split('\n').filter(line => line !== '')).toHaveLength(2)
  })
})

describe('journalEvents over both sources', () => {
  it('a revoke on the bus revokes an approval that only the legacy file holds, for the same card', () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'ghosts-journal-'))
    const journal = path.join(dir, 'ghosts.jsonl')
    const sha256 = 'c'.repeat(64)
    writeFileSync(journal, `${JSON.stringify({ event: 'approval', by: 'owner', card: 77, sha256, ts: '2026-10-01T00:00:00.000Z' })}\n`)
    recordGhostLine(journalOf(), 'test', revokeEvent(sha256, 77, '2026-10-21T00:00:00.000Z'))

    const events = journalEvents(journal, journalOf())
    expect(events.map(event => event.event)).toEqual(['approval', 'revoke'])
    expect(approvalOf(events, sha256, 77)).toBeDefined()
    expect(revocationOf(events, sha256, 77)).toBeDefined()
  })
})
