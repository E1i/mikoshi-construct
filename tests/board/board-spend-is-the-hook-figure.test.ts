import type { WindowSession } from '../../scripts/window/window-heartbeat.js'
import { spawnSync } from 'node:child_process'
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import process from 'node:process'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { Rejection } from '../../scripts/core/events/stored-event.js'
import { all as pullRequests } from '../../scripts/core/pr/pr-readings.js'
import { CARD_VARIABLE } from '../../scripts/ports/session.js'
import { STEP_VARIABLE } from '../../scripts/supervisor/heartbeat.js'
import { BOARD_PAGE_BUS } from '../../scripts/tests/bus/board-on-fake.js'
import { runHeartbeatOn, stillSilent } from '../../scripts/tests/bus/bound-supervisor.js'
import { windowBeat } from '../../scripts/tests/bus/bound-window.js'
import { busOnFakeStore, heartbeatBusOnFakeStore, reportBusOnFakeStore, watchBusOnFakeStore, windowBoardReadsOnFakeStore } from '../../scripts/tests/bus/bus-fake.js'
import { projectionsOnTheFake, WINDOW_BOARD_PARTS } from '../../scripts/tests/bus/merge-bench.js'
import { claudeClient } from '../../scripts/tests/client/claude-client.js'
import { readBoard } from '../../scripts/window/board.js'
import { boardFacts } from '../../src/commands/board/bus.js'
import { readEddies } from '../../src/commands/cost/index.js'

const REPO_ROOT = path.resolve(import.meta.dirname, '../..')
const HOOK = path.join(REPO_ROOT, '.claude', 'hooks', 'eddies.mjs')
const LIMITS_FILE = path.join('.claude', 'eddies.json')
const JOURNAL = path.join('.construct', 'eddies.jsonl')
const NOW = new Date('2026-12-29T08:00:00.000Z')
const WINDOW_SESSION = 'spend-window'
const CARD_SESSIONS = [
  { card: 2301, step: 'launch', session: 'spend-launch' },
  { card: 2302, step: 'review', session: 'spend-review' },
  { card: 2303, step: 'answer', session: 'spend-answer' },
]
const SESSIONS = [WINDOW_SESSION, ...CARD_SESSIONS.map(each => each.session)]
const SHARE_OF_THE_THRESHOLD = 0.6

const { openBus } = busOnFakeStore(DatabaseSync, Rejection)
const HEARTBEAT_BUS = heartbeatBusOnFakeStore(DatabaseSync, Rejection)
const WINDOW_BUS = watchBusOnFakeStore(DatabaseSync, Rejection, existsSync)
const boardReads = windowBoardReadsOnFakeStore(Rejection, { ...WINDOW_BOARD_PARTS, stillSilent: db => stillSilent(HEARTBEAT_BUS, db) })
const PROJECTIONS = projectionsOnTheFake()
const REPORTED_PROJECTIONS = { ...PROJECTIONS, report: reportBusOnFakeStore(DatabaseSync, Rejection, { pullRequests, projections: PROJECTIONS }) }
const roots: string[] = []

afterEach(() => {
  vi.unstubAllEnvs()
  for (const root of roots.splice(0))
    rmSync(root, { recursive: true, force: true })
})

function aDir(name: string): string {
  const dir = mkdtempSync(path.join(tmpdir(), `board-spend-${name}-`))
  roots.push(dir)
  return dir
}

function aTree(name: string): string {
  const tree = aDir(name)
  mkdirSync(path.join(tree, '.claude'))
  copyFileSync(path.join(REPO_ROOT, LIMITS_FILE), path.join(tree, LIMITS_FILE))
  return tree
}

function spendThreshold(): number {
  const { sessionSpend, warnRatio } = JSON.parse(readFileSync(path.join(REPO_ROOT, LIMITS_FILE), 'utf8')) as { sessionSpend: number, warnRatio: number }
  return sessionSpend * warnRatio
}

function replyLine(requestId: string, input: number, cacheWrite: number, cacheRead: number): string {
  return `${JSON.stringify({ type: 'assistant', requestId, message: { role: 'assistant', model: 'claude-opus-5-5', usage: { input_tokens: input, cache_creation_input_tokens: cacheWrite, cache_read_input_tokens: cacheRead } } })}\n`
}

function transcriptPastTheThresholdOnlyWithItsSubagent(home: string, session: string): string {
  const share = Math.round(spendThreshold() * SHARE_OF_THE_THRESHOLD) + SESSIONS.indexOf(session)
  const transcript = path.join(home, '.claude', 'projects', '-repo', `${session}.jsonl`)
  const subagents = path.join(home, '.claude', 'projects', '-repo', session, 'subagents')
  mkdirSync(subagents, { recursive: true })
  writeFileSync(transcript, [replyLine('r1', share, 0, 0), replyLine('r1', share, 0, 0), replyLine('r2', 7, 2_003, 30_011)].join(''))
  writeFileSync(path.join(subagents, 'agent-a1.jsonl'), [replyLine('s1', share, 0, 0), replyLine('s2', 5, 1_001, 20_003)].join(''))
  return transcript
}

function hookSpend(tree: string, home: string, session: string): number {
  const transcript = transcriptPastTheThresholdOnlyWithItsSubagent(home, session)
  const input = JSON.stringify({ session_id: session, transcript_path: transcript, tool_name: 'Bash', tool_input: { command: 'ls' } })
  const run = spawnSync(process.execPath, [HOOK, 'guard'], { input, encoding: 'utf8', env: { PATH: process.env.PATH, HOME: home, CLAUDE_PROJECT_DIR: tree, CONSTRUCT_HANDOFF_DIR: tree } })
  expect(run.status, run.stderr).toBe(0)
  const lines = readFileSync(path.join(tree, JOURNAL), 'utf8').trim().split('\n').map(line => JSON.parse(line) as { level?: string, session_id?: string, spent: number })
  const spends = lines.filter(line => line.level === 'session-spend' && line.session_id === session)
  expect(spends).toHaveLength(1)
  return spends[0]!.spent
}

function beatEveryRole(busPath: string, tree: string, home: string): void {
  const window: WindowSession = { session: WINDOW_SESSION, mode: 'loop', root: tree }
  windowBeat(WINDOW_BUS, busPath, window, { CLAUDE_PROJECT_DIR: tree }, () => NOW.getTime())()
  for (const { card, step, session } of CARD_SESSIONS)
    expect(runHeartbeatOn(HEARTBEAT_BUS, claudeClient, { [CARD_VARIABLE]: String(card), [STEP_VARIABLE]: step }, session, busPath, () => NOW, home, tree)).toBe(0)
}

describe('one source of spend for the board, the eddies hook and construct cost', () => {
  it('the board shows the spend the eddies hook wrote for every role', () => {
    const home = aDir('home')
    vi.stubEnv('HOME', home)
    const hookTree = aTree('hook')
    const hookFigures = new Map(SESSIONS.map(session => [session, hookSpend(hookTree, home, session)]))
    expect(new Set(hookFigures.values()).size).toBe(SESSIONS.length)
    const cardFigures = CARD_SESSIONS.map(({ card, session }) => ({ card, spent: hookFigures.get(session) }))

    expect(readEddies(hookTree)).toMatchObject({ status: 'recorded', sessions: SESSIONS.map(session => ({ session, spent: hookFigures.get(session) })), malformed: [] })

    const busPath = path.join(aDir('bus'), 'bus.db')
    openBus(busPath).close()
    beatEveryRole(busPath, aTree('beats'), home)
    const db = openBus(busPath)
    try {
      const board = readBoard({ bus: boardReads(db), now: NOW, watched: [], leaseOrders: {}, projections: REPORTED_PROJECTIONS, pulls: [] })
      expect(board.windowGauges).toMatchObject({ session: WINDOW_SESSION, spent: hookFigures.get(WINDOW_SESSION) })
      expect(board.gauges.map(({ card, spent }) => ({ card, spent }))).toEqual(cardFigures)

      const { services } = boardFacts(BOARD_PAGE_BUS.board, db, NOW)
      expect(cardFigures.map(({ card }) => ({ card, spent: services.find(service => service.task === `#${card}`)?.gauges?.spent }))).toEqual(cardFigures)
    }
    finally {
      db.close()
    }
  })
})
