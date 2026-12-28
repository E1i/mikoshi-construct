import type { LadderBus } from '../../ladder/journal.js'
import type { TaskCloseDeps } from '../../nodes/close/task-close.js'
import { spawnSync } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import process from 'node:process'
import { DatabaseSync } from 'node:sqlite'
import { describe, expect, it } from 'vitest'
import { worktreeHome } from '../../../.claude/hooks/tab-window.mjs'
import { writtenBeforeHistoryEnds } from '../../core/events/events.js'
import { Rejection } from '../../core/events/stored-event.js'
import { BUS_DB_VARIABLE } from '../../core/layout/bus-path.js'
import { rememberedPreflight } from '../../ladder/hash.js'
import { ladderBusAt } from '../../ladder/journal.js'
import { fallRecorder } from '../../ladder/supervise.js'
import { recordDisposition } from '../../ladder/verdict.js'
import { runTaskClose } from '../../nodes/close/task-close.js'
import { busOnFakeStore, closeBusOnFakeStore, readOnlyPortOnFakeStore } from '../bus/bus-fake.js'
import { taskCloseBusOnTheFake } from '../bus/close-detection.js'
import { BUS_CONTRACT } from '../bus/merge-bench.js'
import { read } from '../core/gh-fake.js'
import { journalInBus } from './card-started-bus.js'
import { ownBusFilePerTest } from './own-bus.js'

const { openBus } = busOnFakeStore(DatabaseSync, Rejection)
const CLOSE_BUS = closeBusOnFakeStore(Rejection, { contract: BUS_CONTRACT, readOnlyPortAt: readOnlyPortOnFakeStore(existsSync, BUS_CONTRACT.openReadOnly), worktreeHome, writtenBeforeHistoryEnds })
const { ghostLinesText } = BUS_CONTRACT

const NOW = new Date('2026-10-21T09:00:00.000Z')
const REPO_ROOT = path.resolve(import.meta.dirname, '../../..')
const LAUNCH = path.join(REPO_ROOT, 'scripts/ladder/launch-entry.ts')
const TSX_LOADER = import.meta.resolve('tsx')

const busOf = ownBusFilePerTest(BUS_CONTRACT)

interface Place { handoff: string, bus: string }

function ladderBusOf(busPath: string): LadderBus {
  return ladderBusAt(busPath, BUS_CONTRACT, ghostLinesText)
}

function eventTypes(busPath: string): string[] {
  const db = openBus(busPath)
  try {
    return (db.prepare('SELECT type FROM events WHERE legacy = 0 ORDER BY id').all() as { type: string }[]).map(row => row.type)
  }
  finally {
    db.close()
  }
}

function closeDeps(handoffDir: string, busPath: string): TaskCloseDeps {
  const start = JSON.stringify({ event: 'path', task: '123', path: 'cheap', started: 'x', worktree: '/mc-123', branch: 'feat/123', card: { id: 123, name: 'n', kind: 'implement', milestone: 'ghosts', size: 'S', contour: 'cheap', decision: 'owner', depends: [], blocks: [], line: 'l' }, ts: 'x' })
  journalInBus(busPath, [start], BUS_CONTRACT)
  return {
    ...taskCloseBusOnTheFake(CLOSE_BUS, busPath),
    cwd: handoffDir,
    read: () => null,
    now: () => NOW,
    constructDir: path.join(handoffDir, '.construct'),
    realpath: file => file,
    exists: () => false,
    session: undefined,
    projectsDir: path.join(handoffDir, 'projects'),
    tokens: () => null,
    prBody: () => read(null),
  }
}

function launchCli(place: Place, args: string[]): void {
  const tasks = path.join(place.handoff, 'tasks.json')
  writeFileSync(tasks, JSON.stringify({ repo: place.handoff, status: path.join(place.handoff, 'status.md'), out: place.handoff, tasks: [] }))
  const result = spawnSync(process.execPath, ['--import', TSX_LOADER, LAUNCH, '--tasks', tasks, ...args], { encoding: 'utf8', env: { ...process.env, [BUS_DB_VARIABLE]: place.bus } })
  expect(result.status, result.stderr).toBe(0)
}

function journalBytes(place: Place): string {
  const journal = path.join(place.handoff, 'ghosts.jsonl')
  return existsSync(journal) ? readFileSync(journal, 'utf8') : ''
}

function inHandoff(): Place {
  return { handoff: mkdtempSync(path.join(tmpdir(), 'no-journal-')), bus: busOf() }
}

const COMMANDS: { name: string, run: () => Promise<Place>, writes: string }[] = [
  { name: 'verdict --disposition', run: async () => {
    const place = inHandoff()
    await recordDisposition({ task: 't', pr: '520', followUp: '519', by: 'window' }, ladderBusOf(place.bus).journal, NOW)
    return place
  }, writes: 'ghost.line' },
  { name: 'a ladder fall', run: async () => {
    const place = inHandoff()
    fallRecorder(ladderBusOf(place.bus))(123, 'ladder-not-done', 'session')
    return place
  }, writes: 'ghost.line' },
  { name: 'task:close', run: async () => {
    const place = inHandoff()
    runTaskClose(['123', '--pr', '460', '--verification', 'run'], closeDeps(place.handoff, place.bus))
    return place
  }, writes: 'card.verified' },
  { name: 'ghosts:launch --fall', run: async () => {
    const place = inHandoff()
    launchCli(place, ['--fall', 'review-hole', '--card', '123'])
    return place
  }, writes: 'ghost.line' },
  { name: 'ghosts:launch --revoke', run: async () => {
    const place = inHandoff()
    launchCli(place, ['--revoke', 'd'.repeat(64), '--card', '123'])
    return place
  }, writes: 'ghost.line' },
  { name: 'ghosts:hash preflight memory', run: async () => {
    const place = inHandoff()
    const remembered = rememberedPreflight(() => {}, { journalPath: path.join(place.handoff, 'ghosts.jsonl'), journal: ladderBusOf(place.bus).journal, base: () => 'a'.repeat(40), log: () => {}, now: () => NOW })
    remembered.preflight({ briefPath: path.join(place.handoff, 'brief.md'), text: '/implement 123 n', sketch: { kind: 'none', reason: 'r' }, buildStdout: '' })
    return place
  }, writes: 'ghost.line' },
]

describe('the window commands write the bus, not the journal', () => {
  it.each(COMMANDS)('no window command appends to ghosts.jsonl: $name writes $writes to the bus', async ({ run, writes }) => {
    const place = await run()
    expect(journalBytes(place)).toBe('')
    expect(eventTypes(place.bus)).toContain(writes)
  })
})
