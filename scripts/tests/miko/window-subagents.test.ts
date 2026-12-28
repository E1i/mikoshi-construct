import type { Subagent } from '../../policy/role-contract.js'
import type { WindowSubagent } from '../../window/window-subagents.js'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, describe, expect, it } from 'vitest'
import { busReaderAt } from '../../../src/commands/board/bus.js'
import { PLAIN_LORE } from '../../../src/ui/lore/index.js'
import { Rejection } from '../../core/events/stored-event.js'
import { SUBAGENT_CONTRACTS, subagentInstructionShaOf } from '../../policy/role-contract.js'
import { windowSubagentCall, windowSubagentKey } from '../../window/window-subagents.js'
import { BOARD_PAGE_BUS } from '../bus/board-on-fake.js'
import { recordWindowSubagent, runWindowSubagent } from '../bus/bound-window.js'
import { busOnFakeStore } from '../bus/bus-fake.js'

const { appendEvent, openBus } = busOnFakeStore(DatabaseSync, Rejection)
const { board: BOARD_BUS } = BOARD_PAGE_BUS

const REPO_ROOT = path.resolve(import.meta.dirname, '../../..')
const SCAN_AGENT = SUBAGENT_CONTRACTS.scan.instruction[0]!
const AT = new Date('2026-10-19T10:00:00.000Z')
const roots: string[] = []

afterEach(() => {
  for (const root of roots.splice(0))
    rmSync(root, { recursive: true, force: true })
})

function temporary(): string {
  const dir = mkdtempSync(path.join(tmpdir(), 'window-subagents-'))
  roots.push(dir)
  return dir
}

function busFile(): string {
  return path.join(temporary(), 'bus.db')
}

function shaIn(root: string, subagent: Subagent): string {
  return subagentInstructionShaOf(subagent, file => readFileSync(path.join(root, file), 'utf8'))
}

function writeScanAgent(root: string, text: string): void {
  mkdirSync(path.join(root, path.dirname(SCAN_AGENT)), { recursive: true })
  writeFileSync(path.join(root, SCAN_AGENT), text)
}

function payloadsIn(db: DatabaseSync): unknown[] {
  return (db.prepare('SELECT payload FROM events ORDER BY id').all() as { payload: string }[]).map(row => JSON.parse(row.payload) as unknown)
}

function windowTileOf(name: string): object {
  return { role: 'window', task: 'miko', tree: null, step: PLAIN_LORE.boardWindowAgentsStep, session: 's1', subagents: [{ name, context: null, spent: null, at: AT.toISOString() }] }
}

describe('the window subagent event', () => {
  it('is appended once per session and phase', () => {
    const file = busFile()
    const db = openBus(file)
    const started = { session: 's1', role: 'implementer', task: '#1071', phase: 'started' as const, tree: '/trees/mc-1071' }
    expect(recordWindowSubagent(appendEvent, db, started, AT, REPO_ROOT)).toBe(true)
    expect(recordWindowSubagent(appendEvent, db, started, AT, REPO_ROOT)).toBe(false)
    const row = db.prepare('SELECT type, actor, payload FROM events').get() as { type: string, actor: string, payload: string }
    expect([row.type, row.actor, JSON.parse(row.payload)]).toEqual(['window.subagent', 'owner', { session: 's1', role: 'implementer', role_version: SUBAGENT_CONTRACTS.implementer.version, instruction_sha: shaIn(REPO_ROOT, 'implementer'), task: '#1071', phase: 'started', tree: '/trees/mc-1071', step: null }])
    db.close()
  })

  it('a started subagent is recorded with the version of its contract and the hash of its file', () => {
    const db = openBus(busFile())
    const root = temporary()
    const of = (agent: string, phase: 'started' | 'ended'): WindowSubagent => ({ session: 's1', role: 'scan', phase, agent })
    writeScanAgent(root, 'the scan agent of this root')
    const shaAtTheStart = shaIn(root, 'scan')
    recordWindowSubagent(appendEvent, db, of('a1', 'started'), AT, root)
    writeScanAgent(root, 'changed since')
    recordWindowSubagent(appendEvent, db, of('a1', 'ended'), AT, root)
    recordWindowSubagent(appendEvent, db, of('a2', 'started'), AT, root)
    expect(shaIn(root, 'scan')).not.toBe(shaAtTheStart)
    const named = { session: 's1', role: 'scan', role_version: SUBAGENT_CONTRACTS.scan.version, task: null, tree: null, step: null }
    expect(payloadsIn(db)).toEqual([
      { ...named, phase: 'started', instruction_sha: shaAtTheStart },
      { ...named, phase: 'ended' },
      { ...named, phase: 'started', instruction_sha: shaIn(root, 'scan') },
    ])
    db.close()
  })

  it('a subagent with no contract is recorded by its name and no version', () => {
    const db = openBus(busFile())
    for (const phase of ['started', 'ended'] as const)
      expect(recordWindowSubagent(appendEvent, db, { session: 's1', role: 'Explore', phase, agent: 'a1' }, AT, REPO_ROOT)).toBe(true)
    const named = { session: 's1', role: 'Explore', task: null, tree: null, step: null }
    expect(payloadsIn(db)).toEqual([{ ...named, phase: 'started' }, { ...named, phase: 'ended' }])
    db.close()
  })

  it('a subagent whose file is not there is still recorded, with the reason in place of the hash', () => {
    const db = openBus(busFile())
    expect(recordWindowSubagent(appendEvent, db, { session: 's1', role: 'scan', phase: 'started', agent: 'a1' }, AT, temporary())).toBe(true)
    expect(payloadsIn(db)).toEqual([{ session: 's1', role: 'scan', role_version: SUBAGENT_CONTRACTS.scan.version, instruction_unread: 'the instruction of the subagent scan is missing its file .claude/agents/scan.md', task: null, phase: 'started', tree: null, step: null }])
    db.close()
  })

  it('a step advancing on one running session stays one subagent of the window tile', () => {
    const file = busFile()
    const db = openBus(file)
    const started = { session: 's1', role: 'implementer', task: '#1071', phase: 'started' as const, tree: '/t' }
    expect(recordWindowSubagent(appendEvent, db, { ...started, step: 'implement 1/3 @ low' }, AT, REPO_ROOT)).toBe(true)
    expect(recordWindowSubagent(appendEvent, db, { ...started, step: 'implement 2/3 @ medium' }, AT, REPO_ROOT)).toBe(true)
    const running = busReaderAt(file, () => AT)(BOARD_BUS)
    expect(running.status === 'read' && running.facts.services).toEqual([windowTileOf('implementer')])
    db.close()
  })

  it('counts on the window tile while it runs and stops when it ends', () => {
    const file = busFile()
    const db = openBus(file)
    recordWindowSubagent(appendEvent, db, { session: 's1', role: 'implementer', task: '#1071', phase: 'started', tree: '/t', step: 'implement 1/3 @ high' }, AT, REPO_ROOT)
    const running = busReaderAt(file, () => AT)(BOARD_BUS)
    expect(running.status === 'read' && running.facts.services).toEqual([windowTileOf('implementer')])
    recordWindowSubagent(appendEvent, db, { session: 's1', role: 'implementer', task: '#1071', phase: 'ended' }, AT, REPO_ROOT)
    const ended = busReaderAt(file, () => AT)(BOARD_BUS)
    expect(ended.status === 'read' && ended.facts.services).toEqual([])
    db.close()
  })

  it('two agents of one window session are two subagents, keyed and dropped by their agent id', () => {
    const file = busFile()
    const db = openBus(file)
    const of = (agent: string, phase: 'started' | 'ended'): WindowSubagent => ({ session: 's1', role: 'scan', phase, agent })
    expect(recordWindowSubagent(appendEvent, db, of('a1', 'started'), AT, REPO_ROOT)).toBe(true)
    expect(recordWindowSubagent(appendEvent, db, of('a2', 'started'), AT, REPO_ROOT)).toBe(true)
    expect(recordWindowSubagent(appendEvent, db, of('a1', 'started'), AT, REPO_ROOT)).toBe(false)
    expect(windowSubagentKey(of('a1', 'started'))).toBe('window.subagent:s1:a1:started')
    const both = busReaderAt(file, () => AT)(BOARD_BUS)
    expect(both.status === 'read' && both.facts.services[0]!.subagents!.map(agent => agent.name)).toEqual(['scan', 'scan'])
    recordWindowSubagent(appendEvent, db, of('a1', 'ended'), AT, REPO_ROOT)
    const one = busReaderAt(file, () => AT)(BOARD_BUS)
    expect(one.status === 'read' && one.facts.services[0]!.subagents).toHaveLength(1)
    db.close()
  })
})

describe('the window subagent command', () => {
  it('reads a subagent from its flags and refuses a missing flag, an unknown phase and an unknown option', () => {
    expect(windowSubagentCall(['--session', 's1', '--role', 'implementer', '--task', '#1', '--phase', 'started', '--tree', '/t', '--step', 'a'])).toEqual({
      kind: 'record',
      subagent: { session: 's1', role: 'implementer', task: '#1', phase: 'started', tree: '/t', step: 'a' },
    })
    expect(windowSubagentCall(['--role', 'implementer', '--task', '#1', '--phase', 'started'])).toMatchObject({ kind: 'refused' })
    expect(windowSubagentCall(['--session', 's1', '--role', 'r', '--task', '#1', '--phase', 'paused'])).toMatchObject({ kind: 'refused' })
    expect(windowSubagentCall(['--nope'])).toMatchObject({ kind: 'refused' })
  })

  it('writes the event the board reads, and exits 1 on a refused call without opening the bus', () => {
    const file = busFile()
    expect(runWindowSubagent({ openBus, appendEvent }, ['--session', 's1', '--role', 'brief', '--task', '#9', '--phase', 'started'], file, () => AT, REPO_ROOT)).toBe(0)
    const running = busReaderAt(file, () => AT)(BOARD_BUS)
    expect(running.status === 'read' && running.facts.services).toEqual([windowTileOf('brief')])
    const db = openBus(file)
    expect(payloadsIn(db)).toMatchObject([{ role: 'brief', instruction_sha: shaIn(REPO_ROOT, 'brief') }])
    db.close()
    expect(runWindowSubagent({ openBus, appendEvent }, [], path.join(path.dirname(file), 'never.db'), () => AT)).toBe(1)
  })
})
