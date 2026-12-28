import { execFileSync } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import process from 'node:process'
import { afterEach, describe, expect, it } from 'vitest'
import { WINDOW_HEARTBEAT } from '../../core/events/events.js'
import { agentsFileText, agentsMarkOf, liveAgentStarts } from '../../window/agents-journal.js'
import { scheduledBeat, WINDOW_BEAT_MS } from '../../window/beat-schedule.js'
import { BusFake } from './bus-fake.js'

const HOOK = path.resolve(import.meta.dirname, '../../../.claude/hooks/window-agents.mjs')
const SESSION = 'w-1'
const SECOND = 1_000
const START = Date.parse('2026-10-20T10:00:00.000Z')

const roots: string[] = []

afterEach(() => {
  for (const root of roots.splice(0))
    rmSync(root, { recursive: true, force: true })
})

function windowRoot(): string {
  const root = mkdtempSync(path.join(tmpdir(), 'crawler-beat-'))
  roots.push(root)
  return root
}

function hook(root: string, name: string, id: string): void {
  const input = JSON.stringify({ hook_event_name: name, agent_id: id, agent_type: 'explore', session_id: SESSION })
  execFileSync(process.execPath, [HOOK], { input, env: { ...process.env, CLAUDE_PROJECT_DIR: root, CONSTRUCT_CARD: '' } })
}

function heartbeatWriter(bus: BusFake, root: string, locked: () => boolean): (at: number) => void {
  return (at) => {
    if (locked())
      throw new Error('database is locked')
    const ts = new Date(at).toISOString()
    bus.append({ ts, type: WINDOW_HEARTBEAT, actor: `worker:window:${SESSION}`, cardId: null, pr: null, head: null, dedupeKey: `${WINDOW_HEARTBEAT}:${SESSION}:${ts}`, payload: { session: SESSION, crawlers: [...liveAgentStarts(agentsFileText(root), SESSION).keys()] }, legacy: false })
  }
}

function crawlerBeats(bus: BusFake): { ts: string, crawlers: string[] }[] {
  return bus.all([WINDOW_HEARTBEAT]).map(row => ({ ts: row.ts, crawlers: (JSON.parse(row.payload) as { crawlers: string[] }).crawlers }))
}

const at = (ms: number): string => new Date(ms).toISOString()

describe('a crawler reaches the bus at once', () => {
  it('a SubagentStart beats a window.heartbeat carrying the crawler within seconds, a SubagentStop one without it, and the five-minute schedule stays', () => {
    const root = windowRoot()
    const bus = new BusFake()
    let now = START
    const beat = scheduledBeat(() => now, () => agentsMarkOf(root), heartbeatWriter(bus, root, () => false))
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
    expect(WINDOW_BEAT_MS).toBe(5 * 60_000)
    expect(crawlerBeats(bus)).toEqual([
      { ts: at(START), crawlers: [] },
      { ts: at(START + 2 * SECOND), crawlers: ['a1'] },
      { ts: at(START + 5 * SECOND), crawlers: [] },
      { ts: at(START + WINDOW_BEAT_MS), crawlers: [] },
    ])
  })

  it('a crawler beat lost to a locked bus is retried on the next poll, not five minutes later', () => {
    const root = windowRoot()
    const bus = new BusFake()
    let now = START
    let lock = false
    const beat = scheduledBeat(() => now, () => agentsMarkOf(root), heartbeatWriter(bus, root, () => lock))
    beat()
    hook(root, 'SubagentStart', 'a1')
    lock = true
    now += SECOND
    expect(() => beat()).toThrow('database is locked')
    lock = false
    now += SECOND
    beat()
    expect(crawlerBeats(bus)).toEqual([
      { ts: at(START), crawlers: [] },
      { ts: at(START + 2 * SECOND), crawlers: ['a1'] },
    ])
  })
})
