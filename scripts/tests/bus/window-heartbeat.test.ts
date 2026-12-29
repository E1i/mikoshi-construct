import type { RoleStamp } from '../../ports/client/contract.js'
import type { WindowLook, WindowSession } from '../../window/window-heartbeat.js'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import process from 'node:process'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, describe, expect, it, vi } from 'vitest'
import * as holds from '../../core/card/card-hold.js'
import { WINDOW_HEARTBEAT } from '../../core/events/events.js'
import { Rejection } from '../../core/events/stored-event.js'
import { machineDir, machineQuiet } from '../../core/quality/machine-sessions.js'
import { windowWatchRepositoryOf } from '../../core/repositories/window-watch-repository.js'
import { roleStampOf } from '../../policy/role-contract.js'
import { PROJECT_VARIABLE } from '../../ports/client/claude/adapter.js'
import { measuredOr } from '../../ports/client/contract.js'
import { factoryText } from '../../ports/repository-text.js'
import { CARD_VARIABLE, EXIT_REQUEST_VARIABLE, LOOP_PID_VARIABLE, WINDOW_MARK, WINDOW_VARIABLE } from '../../ports/session.js'
import { measureSession } from '../../supervisor/heartbeat.js'
import { LOADED_CORE_VARIABLE, LOADED_ROLE_VARIABLE, NO_TRANSCRIPT } from '../../window/eddies-measure.js'
import { runSession } from '../../window/loop.js'
import { holdsReadBy } from '../../window/watch-holds.js'
import { ownerAnswersOfWaits } from '../../window/watch-owner-answer.js'
import * as store from '../../window/watch-store.js'
import * as watch from '../../window/watch.js'
import { lookAtWindow, WINDOW_BEAT_MS, windowOf, windowSessionOf } from '../../window/window-heartbeat.js'
import * as prs from '../../window/window-prs.js'
import { requestActor } from '../../window/window-requests.js'
import { claudeClient } from '../client/claude-client.js'
import { lastProcessBeatsOn } from './bound-supervisor.js'
import * as heartbeat from './bound-window.js'
import { busActivitySince, recordWindowHeartbeat, windowBeat } from './bound-window.js'
import { busOnFakeStore, watchBusOnFakeStore, watchDepsOnFakeStore } from './bus-fake.js'

const WINDOW_SESSION_BUS = watchBusOnFakeStore(DatabaseSync, Rejection, existsSync)
const productionDeps = watchDepsOnFakeStore(WINDOW_SESSION_BUS, { watch, store, holds, holdsReadBy, repositoryOf: windowWatchRepositoryOf, prs, heartbeat, lastProcessBeatsOn, ownerAnswersOfWaits, requestActor, quiet: () => machineQuiet(machineDir(process.env)), env: process.env })
const { appendEvent, openBus } = busOnFakeStore(DatabaseSync, Rejection)
const { windowActor: WINDOW_ACTOR } = WINDOW_SESSION_BUS

const START = Date.parse('2026-10-20T10:00:00.000Z')
const UNSEEN = { crawlers: { unmeasured: NO_TRANSCRIPT }, skills: { unmeasured: NO_TRANSCRIPT } }
const roots: string[] = []

afterEach(() => {
  vi.unstubAllEnvs()
  for (const root of roots.splice(0))
    rmSync(root, { recursive: true, force: true })
})

function busFile(): string {
  const root = mkdtempSync(path.join(tmpdir(), 'window-beat-'))
  roots.push(root)
  return path.join(root, 'bus.db')
}

function beats(file: string): { ts: string, actor: string }[] {
  const db = openBus(file)
  try {
    return db.prepare('SELECT ts, actor FROM events WHERE type = ? ORDER BY id').all(WINDOW_HEARTBEAT) as { ts: string, actor: string }[]
  }
  finally {
    db.close()
  }
}

function sqliteErrorOf(run: () => void): unknown {
  try {
    run()
  }
  catch (error) {
    return error
  }
  throw new Error('the statement did not fail')
}

function lockedBusError(file: string): unknown {
  const holder = openBus(file)
  const waiter = new DatabaseSync(file, { timeout: 0 })
  try {
    holder.exec('BEGIN IMMEDIATE')
    return sqliteErrorOf(() => waiter.exec('BEGIN IMMEDIATE'))
  }
  finally {
    holder.exec('ROLLBACK')
    waiter.close()
    holder.close()
  }
}

describe('the bus activity of a session', () => {
  it('counts the bus events and their distinct cards from the start of the session on, and reads an absent bus as none', () => {
    const file = busFile()
    expect(busActivitySince(WINDOW_SESSION_BUS, file, '2026-10-15T00:00:00.000Z')).toBeNull()
    const db = openBus(file)
    try {
      for (const [n, ts, card] of [[1, '2026-10-14T23:59:59.000Z', 7], [2, '2026-10-15T00:00:00.000Z', 970], [3, '2026-10-15T00:05:00.000Z', 972], [4, '2026-10-15T00:06:00.000Z', 972], [5, '2026-10-15T00:07:00.000Z', null]] as const)
        appendEvent(db, { ts, type: 'note', actor: 'owner', cardId: card, pr: null, head: null, dedupeKey: `note:${n}`, payload: {}, legacy: false })
    }
    finally {
      db.close()
    }
    expect(busActivitySince(WINDOW_SESSION_BUS, file, '2026-10-15T00:00:00.000Z')).toEqual({ busEvents: 4, cards: 2 })
  })
})

describe('the window heartbeat', () => {
  it('a session the tab launcher marked records a window.heartbeat carrying mode tab', () => {
    const root = mkdtempSync(path.join(tmpdir(), 'tab-tree-'))
    roots.push(root)
    vi.stubEnv('HOME', root)
    vi.stubEnv('CLAUDE_PROJECT_DIR', root)
    vi.stubEnv('CLAUDE_CODE_SESSION_ID', 'tab-1')
    vi.stubEnv(WINDOW_VARIABLE, 'tab')
    vi.stubEnv(LOOP_PID_VARIABLE, undefined)
    vi.stubEnv(EXIT_REQUEST_VARIABLE, undefined)
    vi.stubEnv(CARD_VARIABLE, '')
    const file = busFile()
    productionDeps(root, file, claudeClient).beat()
    const db = openBus(file)
    const row = db.prepare('SELECT actor, payload FROM events WHERE type = ?').get(WINDOW_HEARTBEAT) as { actor: string, payload: string }
    db.close()
    expect(row.actor).toBe(`${WINDOW_ACTOR}tab-1`)
    expect(JSON.parse(row.payload)).toMatchObject({ session: 'tab-1', mode: 'tab' })
    expect(windowOf(claudeClient, { CLAUDE_CODE_SESSION_ID: 'tab-1', CONSTRUCT_CARD: '1265' })).toBeNull()
  })

  it('a window is a session the loop marked and no card: an unmarked session, a card session, a missing session and a session id with a colon beat nothing', () => {
    const marked = { [WINDOW_VARIABLE]: WINDOW_MARK }
    expect(windowSessionOf(claudeClient, { ...marked, CLAUDE_CODE_SESSION_ID: 'abc-1' })).toBe('abc-1')
    expect(windowSessionOf(claudeClient, { ...marked, CLAUDE_CODE_SESSION_ID: 'abc-1', CONSTRUCT_CARD: '' })).toBe('abc-1')
    expect(windowSessionOf(claudeClient, { CLAUDE_CODE_SESSION_ID: 'abc-1' })).toBeNull()
    expect(windowSessionOf(claudeClient, { [WINDOW_VARIABLE]: '', CLAUDE_CODE_SESSION_ID: 'abc-1' })).toBeNull()
    expect(windowSessionOf(claudeClient, { ...marked, CLAUDE_CODE_SESSION_ID: 'abc-1', CONSTRUCT_CARD: '1137' })).toBeNull()
    expect(windowSessionOf(claudeClient, marked)).toBeNull()
    expect(windowSessionOf(claudeClient, { ...marked, CLAUDE_CODE_SESSION_ID: 'a:b' })).toBeNull()
    expect(windowSessionOf(claudeClient, { [LOOP_PID_VARIABLE]: '4242', CLAUDE_CODE_SESSION_ID: 'abc-1' })).toBe('abc-1')
    expect(windowSessionOf(claudeClient, { [EXIT_REQUEST_VARIABLE]: '/h/miko-exit.4242.request', CLAUDE_CODE_SESSION_ID: 'abc-1' })).toBe('abc-1')
  })

  it('a beat is a window sign: written once per ts under the window actor of its session', () => {
    const db = openBus(':memory:')
    const ts = new Date(START).toISOString()
    expect(recordWindowHeartbeat(WINDOW_SESSION_BUS, db, ts, 'abc-1')).toBe(true)
    expect(recordWindowHeartbeat(WINDOW_SESSION_BUS, db, ts, 'abc-1')).toBe(false)
    expect(db.prepare('SELECT actor, card_id FROM events WHERE type = ?').all(WINDOW_HEARTBEAT)).toEqual([{ actor: `${WINDOW_ACTOR}abc-1`, card_id: null }])
  })

  it('a written beat waits the full interval before the next', () => {
    const file = busFile()
    let now = START
    let measures = 0
    const beat = windowBeat(WINDOW_SESSION_BUS, file, { session: 'abc-1', mode: 'loop' }, {}, () => now, () => {
      measures += 1
      return {}
    })
    beat()
    now += WINDOW_BEAT_MS - 1
    beat()
    expect(measures).toBe(1)
    now += 1
    beat()
    expect(beats(file)).toEqual([START, START + WINDOW_BEAT_MS].map(ms => ({ ts: new Date(ms).toISOString(), actor: `${WINDOW_ACTOR}abc-1` })))
  })

  it('a session that is not a window beats nothing', () => {
    const silent = busFile()
    windowBeat(WINDOW_SESSION_BUS, silent, null, {}, () => START, () => ({}))()
    expect(beats(silent)).toEqual([])
  })

  it('a locked bus skips one window beat without throwing', () => {
    const file = busFile()
    const locked = lockedBusError(file)
    expect(locked).toMatchObject({ errcode: 5 })
    const beat = windowBeat(WINDOW_SESSION_BUS, file, { session: 'abc-1', mode: 'loop' }, {}, () => START, () => {
      throw locked
    })
    expect(() => beat()).not.toThrow()
    expect(beats(file)).toEqual([])
  })

  it('a beat lost to a locked bus is retried on the next poll', () => {
    const file = busFile()
    const locked = lockedBusError(file)
    let now = START
    let measures = 0
    const beat = windowBeat(WINDOW_SESSION_BUS, file, { session: 'abc-1', mode: 'loop' }, {}, () => now, () => {
      measures += 1
      if (measures === 1)
        throw locked
      return {}
    })
    beat()
    now += 1
    beat()
    expect(measures).toBe(2)
    expect(beats(file)).toEqual([{ ts: new Date(START + 1).toISOString(), actor: `${WINDOW_ACTOR}abc-1` }])
    now += WINDOW_BEAT_MS - 1
    beat()
    expect(measures).toBe(2)
  })

  it('an error other than a locked bus still throws from the window beat', () => {
    const file = busFile()
    const malformed = sqliteErrorOf(() => new DatabaseSync(':memory:').exec('SELEKT 1'))
    expect(malformed).toMatchObject({ errcode: 1 })
    expect(() => windowBeat(WINDOW_SESSION_BUS, file, { session: 'abc-1', mode: 'loop' }, {}, () => START, () => {
      throw malformed
    })()).toThrow(malformed as Error)
    const broken = new Error('the transcript cannot be read')
    expect(() => windowBeat(WINDOW_SESSION_BUS, file, { session: 'abc-1', mode: 'loop' }, {}, () => START, () => {
      throw broken
    })()).toThrow(broken)
  })

  it('the window heartbeat carries the gauges of the window session transcript', () => {
    const home = mkdtempSync(path.join(tmpdir(), 'window-home-'))
    const root = mkdtempSync(path.join(tmpdir(), 'window-tree-'))
    roots.push(home, root)
    const transcript = path.join(home, '.claude', 'projects', '-repo', 'abc-1.jsonl')
    mkdirSync(path.dirname(transcript), { recursive: true })
    writeFileSync(transcript, `${JSON.stringify({ requestId: 'r1', message: { role: 'assistant', usage: { input_tokens: 2_000, cache_creation_input_tokens: 30_000, cache_read_input_tokens: 10_000 } } })}\n`)
    const file = busFile()
    const look = (window: WindowSession): WindowLook => lookAtWindow(claudeClient, { ...window, root }, {}, home)
    windowBeat(WINDOW_SESSION_BUS, file, { session: 'abc-1', mode: 'loop' }, {}, () => START, session => measureSession(claudeClient, session, { HOME: home, [PROJECT_VARIABLE]: root }), () => {}, look)()
    const db = openBus(file)
    const row = db.prepare('SELECT payload FROM events WHERE type = ?').get(WINDOW_HEARTBEAT) as { payload: string }
    db.close()
    expect(JSON.parse(row.payload)).toEqual({ session: 'abc-1', mode: 'loop', context: 42_000, spent: 2_000 + 30_000 * 1.25 + 10_000 * 0.1, crawlers: [], skills: [] })

    const unread = busFile()
    windowBeat(WINDOW_SESSION_BUS, unread, { session: 'abc-2', mode: 'tab' }, {}, () => START, session => measureSession(claudeClient, session, { HOME: home, [PROJECT_VARIABLE]: root }), () => {}, look)()
    const quiet = openBus(unread)
    expect(quiet.prepare('SELECT payload FROM events WHERE type = ?').all(WINDOW_HEARTBEAT)).toEqual([{ payload: JSON.stringify({ session: 'abc-2', mode: 'tab', reason: NO_TRANSCRIPT, ...UNSEEN }) }])
    quiet.close()
  })

  it('the beat of miko:watch, measured the way the watch measures, writes a window.heartbeat with the context and spend of the window transcript', () => {
    const home = mkdtempSync(path.join(tmpdir(), 'watch-home-'))
    const root = mkdtempSync(path.join(tmpdir(), 'watch-tree-'))
    roots.push(home, root)
    const transcript = path.join(home, '.claude', 'projects', '-repo', 'window-1.jsonl')
    mkdirSync(path.dirname(transcript), { recursive: true })
    writeFileSync(transcript, [
      { requestId: 'r1', message: { role: 'assistant', usage: { input_tokens: 1_000, cache_creation_input_tokens: 20_000, cache_read_input_tokens: 0 } } },
      { requestId: 'r2', message: { role: 'assistant', usage: { input_tokens: 500, cache_creation_input_tokens: 4_000, cache_read_input_tokens: 21_000 } } },
    ].map(line => `${JSON.stringify(line)}\n`).join(''))
    vi.stubEnv('HOME', home)
    vi.stubEnv('CLAUDE_PROJECT_DIR', root)
    vi.stubEnv('CLAUDE_CODE_SESSION_ID', 'window-1')
    vi.stubEnv(WINDOW_VARIABLE, WINDOW_MARK)
    vi.stubEnv(CARD_VARIABLE, '')
    vi.stubEnv(LOADED_CORE_VARIABLE, '7')
    const file = busFile()
    productionDeps(root, file, claudeClient).beat()
    const db = openBus(file)
    const row = db.prepare('SELECT actor, payload FROM events WHERE type = ?').get(WINDOW_HEARTBEAT) as { actor: string, payload: string }
    db.close()
    expect(row.actor).toBe(`${WINDOW_ACTOR}window-1`)
    expect(JSON.parse(row.payload)).toEqual({ session: 'window-1', mode: 'loop', root, context: 25_500, spent: 1_500 + 24_000 * 1.25 + 21_000 * 0.1, core: 7, crawlers: [], skills: [] })
  })
})

describe('a crawler reaches the bus at once', () => {
  const HOOK = path.resolve(import.meta.dirname, '../../../.claude/hooks/window-agents.mjs')
  const SESSION = 'w-1'
  const SECOND = 1_000

  function crawlerTree(): { home: string, root: string, bus: string } {
    const home = mkdtempSync(path.join(tmpdir(), 'crawler-home-'))
    const root = mkdtempSync(path.join(tmpdir(), 'crawler-tree-'))
    roots.push(home, root)
    const transcript = path.join(home, '.claude', 'projects', '-repo', `${SESSION}.jsonl`)
    mkdirSync(path.dirname(transcript), { recursive: true })
    writeFileSync(transcript, `${JSON.stringify({ type: 'user', message: { role: 'user', content: 'go' } })}\n`)
    return { home, root, bus: busFile() }
  }

  function hook(root: string, name: string, id: string): void {
    const input = JSON.stringify({ hook_event_name: name, agent_id: id, agent_type: 'explore', session_id: SESSION })
    execFileSync(process.execPath, [HOOK], { input, env: { ...process.env, CLAUDE_PROJECT_DIR: root, CONSTRUCT_CARD: '' } })
  }

  function crawlerBeats(bus: string): { ts: string, crawlers: string[] }[] {
    const db = openBus(bus)
    try {
      const rows = db.prepare('SELECT ts, payload FROM events WHERE type = ? ORDER BY id').all(WINDOW_HEARTBEAT) as { ts: string, payload: string }[]
      return rows.map(row => ({ ts: row.ts, crawlers: (JSON.parse(row.payload) as { crawlers: { id: string }[] }).crawlers.map(crawler => crawler.id) }))
    }
    finally {
      db.close()
    }
  }

  const at = (ms: number): string => new Date(ms).toISOString()

  it('a SubagentStart beats a window.heartbeat carrying the crawler within seconds, a SubagentStop one without it, and the five-minute schedule stays', () => {
    const { home, root, bus } = crawlerTree()
    let now = START
    const beat = windowBeat(WINDOW_SESSION_BUS, bus, { session: SESSION, mode: 'loop', root }, {}, () => now, () => ({}), () => {}, seen => lookAtWindow(claudeClient, seen, {}, home))
    beat()
    hook(root, 'SubagentStart', 'a1')
    now += 2 * SECOND
    beat()
    now += SECOND
    beat()
    hook(root, 'SubagentStop', 'a1')
    now += 2 * SECOND
    beat()
    now = START + WINDOW_BEAT_MS - 1
    beat()
    now = START + WINDOW_BEAT_MS
    beat()
    expect(crawlerBeats(bus)).toEqual([
      { ts: at(START), crawlers: [] },
      { ts: at(START + 2 * SECOND), crawlers: ['a1'] },
      { ts: at(START + 5 * SECOND), crawlers: [] },
      { ts: at(START + WINDOW_BEAT_MS), crawlers: [] },
    ])
  })

  it('a crawler beat lost to a locked bus is retried on the next poll, not five minutes later', () => {
    const { home, root, bus } = crawlerTree()
    const locked = lockedBusError(bus)
    let now = START
    let lock = false
    const beat = windowBeat(WINDOW_SESSION_BUS, bus, { session: SESSION, mode: 'loop', root }, {}, () => now, () => ({}), () => {}, (seen) => {
      if (lock)
        throw locked
      return lookAtWindow(claudeClient, seen, {}, home)
    })
    beat()
    hook(root, 'SubagentStart', 'a1')
    lock = true
    now += SECOND
    beat()
    lock = false
    now += SECOND
    beat()
    expect(crawlerBeats(bus)).toEqual([
      { ts: at(START), crawlers: [] },
      { ts: at(START + 2 * SECOND), crawlers: ['a1'] },
    ])
  })
})

describe('what the window beat sees of the window session', () => {
  function windowTree(): { home: string, root: string, transcript: string } {
    const home = mkdtempSync(path.join(tmpdir(), 'look-home-'))
    const root = mkdtempSync(path.join(tmpdir(), 'look-tree-'))
    roots.push(home, root)
    const transcript = path.join(home, '.claude', 'projects', '-repo', 'w-1.jsonl')
    mkdirSync(path.join(transcript.replace(/\.jsonl$/, ''), 'subagents'), { recursive: true })
    mkdirSync(path.join(root, '.construct'), { recursive: true })
    return { home, root, transcript }
  }

  function subagent(transcript: string, id: string, meta: object, lines: object[]): void {
    const base = path.join(transcript.replace(/\.jsonl$/, ''), 'subagents', `agent-${id}`)
    writeFileSync(`${base}.meta.json`, JSON.stringify(meta))
    writeFileSync(`${base}.jsonl`, lines.map(line => `${JSON.stringify(line)}\n`).join(''))
  }

  it('a started subagent with an open tool call is CRAWLING, a closed turn is IDLE, a stopped one leaves the list', () => {
    const { home, root, transcript } = windowTree()
    writeFileSync(transcript, `${JSON.stringify({ type: 'assistant', message: { role: 'assistant', content: [{ type: 'tool_use', name: 'Skill', input: { skill: 'intake' } }, { type: 'tool_use', name: 'Skill', input: { skill: 'intake' } }] } })}\n`)
    writeFileSync(path.join(root, '.construct', 'window-agents.jsonl'), [
      { event: 'start', id: 'a1', type: 'general-purpose', session: 'w-1', at: '2026-10-20T09:58:00.000Z' },
      { event: 'start', id: 'a2', type: 'explore', session: 'w-1', at: '2026-10-20T09:59:00.000Z' },
      { event: 'start', id: 'a3', type: 'explore', session: 'w-1', at: '2026-10-20T09:59:00.000Z' },
      { event: 'stop', id: 'a3', session: 'w-1' },
      { event: 'start', id: 'b1', type: 'explore', session: 'other', at: '2026-10-20T09:59:00.000Z' },
    ].map(line => JSON.stringify(line)).join('\n'))
    const usage = { input_tokens: 1_000, cache_creation_input_tokens: 0, cache_read_input_tokens: 0, output_tokens: 10 }
    subagent(transcript, 'a1', { agentType: 'general-purpose', description: 'reads the diff' }, [{ type: 'assistant', requestId: 'r1', message: { role: 'assistant', stop_reason: 'tool_use', usage, content: [{ type: 'tool_use', name: 'Bash', input: {} }] } }])
    subagent(transcript, 'a2', { agentType: 'explore' }, [{ type: 'assistant', requestId: 'r1', message: { role: 'assistant', stop_reason: 'end_turn', usage, content: [{ type: 'text', text: 'done' }] } }])
    const look = lookAtWindow(claudeClient, { session: 'w-1', mode: 'loop', root }, { [LOADED_CORE_VARIABLE]: '9' }, home)
    expect(look.core).toBe(9)
    expect(look.skills).toEqual(['intake'])
    const crawlers = measuredOr(look.crawlers, [])
    expect(crawlers.map(({ id, kind, description, state }) => ({ id, kind, description, state }))).toEqual([
      { id: 'a1', kind: 'general-purpose', description: 'reads the diff', state: 'CRAWLING' },
      { id: 'a2', kind: 'explore', description: null, state: 'IDLE' },
    ])
    expect(crawlers[0]!.ctx).toBeGreaterThan(0)
  })

  it('a subagent the window transcript stopped with TaskStop leaves the list though the hook record never wrote its stop', () => {
    const { home, root, transcript } = windowTree()
    writeFileSync(transcript, `${JSON.stringify({ type: 'assistant', message: { role: 'assistant', content: [{ type: 'tool_use', name: 'TaskStop', input: { task_id: 'a2' } }] } })}\n`)
    writeFileSync(path.join(root, '.construct', 'window-agents.jsonl'), [
      { event: 'start', id: 'a1', type: 'general-purpose', session: 'w-1', at: '2026-10-20T09:58:00.000Z' },
      { event: 'start', id: 'a2', type: 'explore', session: 'w-1', at: '2026-10-20T09:59:00.000Z' },
    ].map(line => JSON.stringify(line)).join('\n'))
    const look = lookAtWindow(claudeClient, { session: 'w-1', mode: 'loop', root }, {}, home)
    expect(measuredOr(look.crawlers, []).map(({ id }) => id)).toEqual(['a1'])
  })

  it('a window with no transcript says its crawlers and skills are not measured, never an empty list, and an unset core is left out', () => {
    const { home, root } = windowTree()
    expect(lookAtWindow(claudeClient, { session: 'w-2', mode: 'loop', root }, {}, home)).toEqual(UNSEEN)
  })
})

describe('the role stamp of a window beat', () => {
  function scratch(): string {
    const dir = mkdtempSync(path.join(tmpdir(), 'role-stamp-'))
    roots.push(dir)
    return dir
  }

  async function envTheLoopGives(dir: string, stampOf?: () => RoleStamp): Promise<NodeJS.ProcessEnv> {
    const seen = path.join(dir, 'seen')
    const command = `sh -c 'printf "%s" "$${LOADED_ROLE_VARIABLE}" > ${seen}'`
    expect(await runSession(command, undefined, path.join(dir, 'request'), process.env, () => null, 20, stampOf)).toEqual({ code: 0, signal: null })
    return { [LOADED_ROLE_VARIABLE]: readFileSync(seen, 'utf8') }
  }

  function beatOf(dir: string, env: NodeJS.ProcessEnv): Record<string, unknown> {
    const file = busFile()
    windowBeat(WINDOW_SESSION_BUS, file, { session: 'w-1', mode: 'loop', root: dir }, env, () => START, () => ({}), () => {}, seen => lookAtWindow(claudeClient, seen, env, dir))()
    const db = openBus(file)
    try {
      return JSON.parse((db.prepare('SELECT payload FROM events WHERE type = ?').get(WINDOW_HEARTBEAT) as { payload: string }).payload) as Record<string, unknown>
    }
    finally {
      db.close()
    }
  }

  const unstamped = (dir: string): Record<string, unknown> => ({ session: 'w-1', mode: 'loop', root: dir, ...UNSEEN })

  it('a window beat carries the role stamp the loop started the window with', async () => {
    const dir = scratch()
    expect(beatOf(dir, await envTheLoopGives(dir))).toEqual({ ...unstamped(dir), ...roleStampOf('window', factoryText) })
  })

  it('an instruction changed under a live window does not change the stamp of its beats', async () => {
    const dir = scratch()
    const instruction = path.join(dir, 'instruction.md')
    const stampNow = (): RoleStamp => roleStampOf('window', () => readFileSync(instruction, 'utf8'))
    writeFileSync(instruction, 'the loaded text')
    const loaded = stampNow()
    const live = await envTheLoopGives(dir, stampNow)
    expect(beatOf(dir, live)).toMatchObject(loaded)

    writeFileSync(instruction, 'the changed text')
    expect(stampNow()).not.toEqual(loaded)
    expect(beatOf(dir, live)).toMatchObject(loaded)
    expect(beatOf(dir, await envTheLoopGives(dir, stampNow))).toMatchObject(stampNow())
  })

  it('a beat names the reason when the loop could not read the instruction', async () => {
    const dir = scratch()
    const unread = roleStampOf('window', () => null)
    expect(unread).toHaveProperty('instruction_unread')
    expect(beatOf(dir, await envTheLoopGives(dir, () => unread))).toEqual({ ...unstamped(dir), ...unread })
  })

  it('a window started without the loop, or with a variable that holds no stamp of the window, beats without a stamp', () => {
    const dir = scratch()
    expect(beatOf(dir, {})).toEqual(unstamped(dir))
    for (const text of ['', 'junk', 'null', '7', '{"role":"window","role_version":1}', '{"role":"window","role_version":"1","instruction_sha":"a"}', '{"role":"launch","role_version":1,"instruction_sha":"a"}'])
      expect(beatOf(dir, { [LOADED_ROLE_VARIABLE]: text }), text).toEqual(unstamped(dir))
  })
})
