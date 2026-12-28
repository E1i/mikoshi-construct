import { spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import process from 'node:process'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, describe, expect, it } from 'vitest'
import { WINDOW_WHO } from '../../../src/card/parking.js'
import { textSha } from '../../../src/card/text-sha.js'
import { CARD_ADMITTED, CARD_ANSWERED, CARD_STARTED, CARD_STOPPED, OWNER_WAIT_OPENED, WINDOW_HEARTBEAT } from '../../core/events/events.js'
import { Rejection } from '../../core/events/stored-event.js'
import { HANDOFF_DIR_VARIABLE } from '../../core/layout/handoff-dir.js'
import { windowTurnAt, windowTurnOf } from '../../core/repositories/window-watch-repository.js'
import { RAISED_VARIABLE } from '../../core/session/roles.js'
import { WINDOW_MARK, WINDOW_VARIABLE, withoutCard } from '../../ports/session.js'
import { MIKO_HANDOFF_NAME, TAB_MODE } from '../../window/loop.js'
import { ENTRYPOINT_VARIABLE, HEADLESS_ENTRYPOINT } from '../../window/tab.js'
import { LIVE_WATCH, NO_LIVE_WATCH, NOT_A_WINDOW, ownCardHasNoPr, realTurnWatchDeps, runTurnWatch, TAB_CONTINUE, TAB_STOPS, watchIsLive } from '../../window/turn-watch.js'
import { ONCE_STORE, OnceStore } from '../../window/watch-cursor-repository.js'
import { WINDOW_BEAT_MS } from '../../window/window-heartbeat.js'
import { recordWindowHeartbeat } from '../bus/bound-window.js'
import { busOnFakeStore, windowSessionBusOnFakeStore } from '../bus/bus-fake.js'
import { projectionsOnTheFake } from '../bus/merge-bench.js'
import { claudeClient } from '../client/claude-client.js'

const { appendEvent, openBus, reduce } = busOnFakeStore(DatabaseSync, Rejection)
const WINDOW_SESSION_BUS = windowSessionBusOnFakeStore(DatabaseSync, Rejection)

const REPO_ROOT = path.join(import.meta.dirname, '..', '..', '..')
const TURN_WATCH = path.join(REPO_ROOT, 'scripts', 'window', 'turn-watch.ts')
const TURN_WATCH_HOOK = path.join(REPO_ROOT, '.claude', 'hooks', 'turn-watch.mjs')
const NOW = Date.parse('2026-10-21T10:00:00.000Z')
const roots: string[] = []

afterEach(() => {
  for (const root of roots.splice(0))
    rmSync(root, { recursive: true, force: true })
})

function busFile(): string {
  const root = mkdtempSync(path.join(tmpdir(), 'turn-watch-'))
  roots.push(root)
  return path.join(root, 'bus.db')
}

function beat(bus: string, session: string, at: number): void {
  const db = openBus(bus)
  try {
    recordWindowHeartbeat(WINDOW_SESSION_BUS, db, new Date(at).toISOString(), session)
  }
  finally {
    db.close()
  }
}

function lastBeatIn(bus: string, session: string): string | null {
  const db = openBus(bus)
  try {
    return windowTurnOf(db, WINDOW_SESSION_BUS).lastBeat(session)
  }
  finally {
    db.close()
  }
}

function holdOnceStore(dir: string): OnceStore {
  return OnceStore.open(WINDOW_SESSION_BUS.openStore, path.join(dir, ONCE_STORE), { file: path.join(dir, 'legacy.json'), text: undefined }, () => ({ offset: 0, busId: 0 }), Date.now)
}

function run(session: string | null, lastBeat: string | null, running = true): { code: number, lines: string[] } {
  const lines: string[] = []
  const code = runTurnWatch({ session, mode: 'loop', status: () => null, lastBeat: () => lastBeat, watchRunning: () => running, ownCard: () => null, now: () => NOW, err: line => lines.push(line) })
  return { code, lines }
}

const OWN_CARD = 1723
const CARD_ACTOR = 'worker:test:turn-watch'

function cardText(who: string): string {
  const line = `#${OWN_CARD} own [implement/construct/XS/cheap/auto] · depends — · blocks —`
  return `card: ${line}\nbranch: feat/${OWN_CARD}\ntouches: scripts/${OWN_CARD}/**\nwho: ${who}\n\ndo ${OWN_CARD}\n`
}

function cardEvent(db: DatabaseSync, type: string, payload: Record<string, unknown>): void {
  appendEvent(db, { ts: new Date(NOW).toISOString(), type, actor: CARD_ACTOR, cardId: OWN_CARD, pr: null, head: null, dedupeKey: `${type}:${OWN_CARD}`, payload, legacy: false })
}

function ownCardAfter(who: string, story: (db: DatabaseSync) => void = () => {}, unreduced: (db: DatabaseSync) => void = () => {}): number | null {
  const db = openBus(busFile())
  try {
    const text = cardText(who)
    cardEvent(db, CARD_ADMITTED, { card: text.split('\n')[0]!.slice('card: '.length), lane: 'lane-1', depends: [], text, textSha: textSha(text) })
    cardEvent(db, CARD_STARTED, { session: 's-window', worktree: `/trees/${OWN_CARD}`, branch: `feat/${OWN_CARD}` })
    story(db)
    reduce(db, 'pending', projectionsOnTheFake())
    unreduced(db)
    return windowTurnOf(db, WINDOW_SESSION_BUS).ownCardWithoutPr()
  }
  finally {
    db.close()
  }
}

function turnWith(ownCard: number | null, mode: 'loop' | 'tab', lastBeat: string | null): { code: number, lines: string[] } {
  const lines: string[] = []
  const code = runTurnWatch({ session: 's-window', mode, status: () => 'CONTINUE', lastBeat: () => lastBeat, watchRunning: () => true, ownCard: () => ownCard, now: () => NOW, err: line => lines.push(line) })
  return { code, lines }
}

describe('a window card with no pull request holds the turn on the card, not on a watch', () => {
  it('a window with its own running card without a pull request and no open owner wait is told to take the next step of the card, not a watch', () => {
    const own = ownCardAfter(WINDOW_WHO)
    expect(own).toBe(OWN_CARD)
    const live = new Date(NOW - 1000).toISOString()
    for (const mode of ['loop', 'tab'] as const) {
      for (const lastBeat of [null, live])
        expect(turnWith(own, mode, lastBeat)).toEqual({ code: 1, lines: [ownCardHasNoPr(OWN_CARD)] })
    }
    expect(ownCardHasNoPr(OWN_CARD)).not.toContain('miko:watch')
  })

  it('a window whose own card waits on the owner is asked for the watch as before', () => {
    const asked = ownCardAfter(WINDOW_WHO, db => cardEvent(db, OWNER_WAIT_OPENED, { id: 'Q1', need: 'command', text: 'the owner runs it', command: 'pnpm intake --admit <parking>/1723.md', card: OWN_CARD }))
    const stopped = ownCardAfter(WINDOW_WHO, db => cardEvent(db, CARD_STOPPED, { reason: 'review' }))
    for (const own of [asked, stopped]) {
      expect(own).toBeNull()
      expect(turnWith(own, 'loop', null)).toEqual({ code: 1, lines: [NO_LIVE_WATCH] })
      expect(turnWith(own, 'tab', null)).toEqual({ code: 1, lines: [TAB_CONTINUE] })
    }
  })

  it('a window whose owner waits are behind their events claims no card without a wait', () => {
    expect(ownCardAfter(WINDOW_WHO, () => {}, db => cardEvent(db, OWNER_WAIT_OPENED, { id: 'Q1', need: 'command', text: 'the owner runs it', command: 'pnpm it', card: OWN_CARD }))).toBeNull()
  })

  it('a window whose cards are behind their events claims no card', () => {
    expect(ownCardAfter(WINDOW_WHO, () => {}, db => cardEvent(db, CARD_ANSWERED, {}))).toBeNull()
  })

  it('a running card the shift takes is not the window card', () => {
    expect(ownCardAfter('shift')).toBeNull()
  })

  it('a running window card that has its pull request is not a card without one', () => {
    expect(ownCardAfter(WINDOW_WHO, () => {}, db => db.prepare('UPDATE cards SET pr = 77 WHERE card_id = ?').run(OWN_CARD))).toBeNull()
  })
})

describe('a window turn ends only while a miko:watch holds the cursor and beats for its session', () => {
  it('a window turn without a window.heartbeat newer than the beat interval is refused', () => {
    expect(run('s-window', null)).toEqual({ code: 1, lines: [NO_LIVE_WATCH] })
    expect(run('s-window', new Date(NOW - WINDOW_BEAT_MS - 1).toISOString())).toEqual({ code: 1, lines: [NO_LIVE_WATCH] })
    expect(run('s-window', 'not a time')).toEqual({ code: 1, lines: [NO_LIVE_WATCH] })
  })

  it('a window turn with a window.heartbeat within the beat interval but no miko:watch holding the cursor is refused', () => {
    expect(run('s-window', new Date(NOW - 1000).toISOString(), false)).toEqual({ code: 1, lines: [NO_LIVE_WATCH] })
    expect(NO_LIVE_WATCH).toContain('pnpm miko:watch --once in the background')
  })

  it('a window turn with a running miko:watch and a window.heartbeat within the beat interval passes', () => {
    expect(run('s-window', new Date(NOW - WINDOW_BEAT_MS).toISOString())).toEqual({ code: 0, lines: [LIVE_WATCH] })
    expect(run('s-window', new Date(NOW - 1000).toISOString())).toEqual({ code: 0, lines: [LIVE_WATCH] })
  })

  it('a session that is not a window is not asked for a watch', () => {
    expect(run(null, null)).toEqual({ code: 0, lines: [NOT_A_WINDOW] })
  })

  it('the beat interval is the boundary', () => {
    expect(watchIsLive(new Date(NOW - WINDOW_BEAT_MS).toISOString(), NOW)).toBe(true)
    expect(watchIsLive(new Date(NOW - WINDOW_BEAT_MS - 1).toISOString(), NOW)).toBe(false)
  })

  it('the last beat is the newest of this session, not of another window session, and not a legacy row', () => {
    const bus = busFile()
    beat(bus, 's-window', NOW - 3 * WINDOW_BEAT_MS)
    beat(bus, 's-window', NOW - 2 * WINDOW_BEAT_MS)
    beat(bus, 's-other', NOW)
    const db = openBus(bus)
    try {
      appendEvent(db, { ts: new Date(NOW).toISOString(), type: WINDOW_HEARTBEAT, actor: 'window:s-window', cardId: null, pr: null, head: null, dedupeKey: 'legacy-beat', payload: { session: 's-window' }, legacy: true })
    }
    finally {
      db.close()
    }
    expect(lastBeatIn(bus, 's-window')).toBe(new Date(NOW - 2 * WINDOW_BEAT_MS).toISOString())
    expect(lastBeatIn(bus, 's-none')).toBeNull()
  })

  it('the last beat of a session is its own, not a newer beat of another session that names it', () => {
    const bus = busFile()
    beat(bus, 's-window', NOW - 2 * WINDOW_BEAT_MS)
    const db = openBus(bus)
    try {
      appendEvent(db, { ts: new Date(NOW).toISOString(), type: WINDOW_HEARTBEAT, actor: 'worker:window:s-other', cardId: null, pr: null, head: null, dedupeKey: 'naming-beat', payload: { session: 's-other', root: '/trees/s-window' }, legacy: false })
    }
    finally {
      db.close()
    }
    expect(lastBeatIn(bus, 's-window')).toBe(new Date(NOW - 2 * WINDOW_BEAT_MS).toISOString())
  })

  it('the CLI exits 1 for a window session with no live watch and 0 once its watch holds the cursor and beats', () => {
    const bus = busFile()
    const handoff = path.dirname(bus)
    const cli = (): ReturnType<typeof spawnSync> => spawnSync(process.execPath, ['--import', 'tsx', TURN_WATCH], {
      cwd: REPO_ROOT,
      env: { ...process.env, CONSTRUCT_BUS_DB: bus, [HANDOFF_DIR_VARIABLE]: handoff, CLAUDE_CODE_SESSION_ID: 's-cli', CONSTRUCT_CARD: '', [WINDOW_VARIABLE]: WINDOW_MARK },
      encoding: 'utf8',
    })
    const refused = cli()
    expect(refused.status).toBe(1)
    expect(refused.stderr).toContain(NO_LIVE_WATCH)
    beat(bus, 's-cli', Date.now())
    const beatOnly = cli()
    expect(beatOnly.status).toBe(1)
    expect(beatOnly.stderr).toContain(NO_LIVE_WATCH)
    const store = holdOnceStore(handoff)
    try {
      const passed = cli()
      expect(passed.status).toBe(0)
      expect(passed.stderr).toContain(LIVE_WATCH)
    }
    finally {
      store.close()
    }
  }, 30_000)
})

describe('the loop window waits on a watch, a tab window on the STATUS of its handoff', () => {
  function hook(env: NodeJS.ProcessEnv): { code: number, lines: string[] } {
    const lines: string[] = []
    const code = runTurnWatch({ ...realTurnWatchDeps({ turnAt: windowTurnAt(WINDOW_SESSION_BUS), busWorktreeHome: WINDOW_SESSION_BUS.busWorktreeHome }, claudeClient, env, () => NOW, tmpdir()), lastBeat: () => null, watchRunning: () => false, ownCard: () => null, now: () => NOW, err: line => lines.push(line) })
    return { code, lines }
  }

  function handoffDir(status: string | null): NodeJS.ProcessEnv {
    const dir = mkdtempSync(path.join(tmpdir(), 'turn-watch-handoff-'))
    roots.push(dir)
    if (status !== null)
      writeFileSync(path.join(dir, MIKO_HANDOFF_NAME), `# Handoff\n\nSTATUS: CONTINUE\n\nSTATUS: ${status}\n`)
    return { [HANDOFF_DIR_VARIABLE]: dir }
  }

  const marked = { [WINDOW_VARIABLE]: WINDOW_MARK }
  const headless = { [ENTRYPOINT_VARIABLE]: HEADLESS_ENTRYPOINT }

  it('a headless reviewer session started withoutCard is not a window and its stop is not blocked, whatever the handoff says', () => {
    const continuing = handoffDir('CONTINUE')
    expect(hook(withoutCard({ ...continuing, ...headless, CLAUDE_CODE_SESSION_ID: 's-reviewer', CONSTRUCT_CARD: '1197' }))).toEqual({ code: 0, lines: [NOT_A_WINDOW] })
    expect(hook(withoutCard({ ...continuing, ...headless, ...marked, CLAUDE_CODE_SESSION_ID: 's-reviewer', CONSTRUCT_CARD: '1197' }))).toEqual({ code: 0, lines: [NOT_A_WINDOW] })
    expect(hook({ ...continuing, CLAUDE_CODE_SESSION_ID: 's-raised', [RAISED_VARIABLE]: '1' })).toEqual({ code: 0, lines: [NOT_A_WINDOW] })
  })

  it('a tab window whose handoff ends STATUS: CONTINUE is blocked with the watch to run, and stops at DONE, STOP or without a handoff', () => {
    expect(hook({ ...handoffDir('CONTINUE'), CLAUDE_CODE_SESSION_ID: 's-tab', [WINDOW_VARIABLE]: TAB_MODE })).toEqual({ code: 1, lines: [TAB_CONTINUE] })
    expect(TAB_CONTINUE).toContain('pnpm miko:watch --once')
    for (const status of ['DONE', 'STOP', null])
      expect(hook({ ...handoffDir(status), CLAUDE_CODE_SESSION_ID: 's-tab', [WINDOW_VARIABLE]: TAB_MODE })).toEqual({ code: 0, lines: [TAB_STOPS] })
  })

  it('a session miko did not start is not asked for a watch, whatever its handoff says', () => {
    expect(hook({ ...handoffDir('CONTINUE'), CLAUDE_CODE_SESSION_ID: 's-bare', [WINDOW_VARIABLE]: '' })).toEqual({ code: 0, lines: [NOT_A_WINDOW] })
  })

  it('a window session with the marker and no live watch is blocked', () => {
    expect(hook({ ...marked, CLAUDE_CODE_SESSION_ID: 's-window' })).toEqual({ code: 1, lines: [NO_LIVE_WATCH] })
  })

  it('a card session is not blocked', () => {
    expect(hook({ ...marked, CLAUDE_CODE_SESSION_ID: 's-card', CONSTRUCT_CARD: '1197' })).toEqual({ code: 0, lines: [NOT_A_WINDOW] })
  })
})

describe('turn-watch tells a tab window from a card session by the tree it runs in', () => {
  function projectUnder(home: string): string {
    const project = path.join(home, 'mc-1436')
    mkdirSync(project, { recursive: true })
    for (const linked of ['scripts', 'node_modules'])
      symlinkSync(path.join(REPO_ROOT, linked), path.join(project, linked))
    return project
  }

  function stop(inCardTree: boolean): { status: number | null, stdout: string } {
    const dir = realpathSync(mkdtempSync(path.join(tmpdir(), 'turn-watch-tree-')))
    roots.push(dir)
    writeFileSync(path.join(dir, MIKO_HANDOFF_NAME), '# Handoff\n\nSTATUS: CONTINUE\n')
    const project = projectUnder(path.join(dir, 'trees'))
    const worktreeHome = inCardTree ? path.dirname(project) : path.join(dir, 'no-card-trees-here')
    const env = { ...process.env, HOME: dir, CONSTRUCT_WORKTREE_HOME: worktreeHome, CONSTRUCT_BUS_DB: path.join(dir, 'bus.db'), CLAUDE_PROJECT_DIR: project, [HANDOFF_DIR_VARIABLE]: dir, CONSTRUCT_HANDOFF: '', CONSTRUCT_CARD: '', [WINDOW_VARIABLE]: TAB_MODE, MIKO_LOOP_PID: '', MIKO_EXIT_REQUEST: '', [RAISED_VARIABLE]: '', [ENTRYPOINT_VARIABLE]: 'cli' }
    const run = spawnSync(process.execPath, [TURN_WATCH_HOOK], { cwd: project, env, input: JSON.stringify({ session_id: 's-tree', stop_hook_active: false }), encoding: 'utf8' })
    return { status: run.status, stdout: run.stdout }
  }

  it('a card session without CONSTRUCT_CARD is not asked for miko:watch by turn-watch', () => {
    expect(stop(true)).toEqual({ status: 0, stdout: '' })
    expect(stop(false)).toEqual({ status: 0, stdout: `${JSON.stringify({ decision: 'block', reason: `[miko] ${TAB_CONTINUE}` })}\n` })
  }, 30_000)
})
