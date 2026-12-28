import type { BusCard, BusFacts } from '../../src/commands/board/bus.js'
import type { OwnerWait } from '../../src/commands/board/index.js'
import type { SeedEvent } from './bus-fixture.js'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import process from 'node:process'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { OWNER } from '../../scripts/core/decisions/inbox.js'
import { CARD_MOVED, CARD_PLANNED, EVENT_PAYLOADS, LANE_ASSIGNED, PLAN_OPENED, SESSION_HEARTBEAT, WINDOW_HEARTBEAT } from '../../scripts/core/events/events.js'
import { payloadOf, Rejection } from '../../scripts/core/events/stored-event.js'
import { planRepositoryOf } from '../../scripts/core/repositories/plan-repository.js'
import { RECUT_ACTOR } from '../../scripts/policy/round-limit-decision.js'
import { BOARD_PAGE_BUS, printBoardOnTheFake } from '../../scripts/tests/bus/board-on-fake.js'
import { busOnFakeStore, sessionBusOnFakeStore } from '../../scripts/tests/bus/bus-fake.js'
import { BUS_CONTRACT } from '../../scripts/tests/bus/merge-bench.js'
import { foldPlanEvent } from '../../scripts/window/plan-folds.js'
import { busReaderAt } from '../../src/commands/board/bus.js'
import { goalOf } from '../../src/commands/board/goal.js'
import { backlogLines, boardScreens, flowLines, waitHint, waitsLines } from '../../src/commands/board/screens.js'
import { factoryLiveness, WINDOW_SILENT_MS } from '../../src/commands/liveness.js'
import { LORE, PLAIN_LORE } from '../../src/ui/lore/index.js'
import { writeBus } from './bus-fixture.js'

const { byId } = BUS_CONTRACT
const { storedByKey } = sessionBusOnFakeStore(DatabaseSync, Rejection, EVENT_PAYLOADS)
const BOARD_BUS = BOARD_PAGE_BUS.board
const LIVENESS_BUS = BOARD_BUS.readOnly
const { appendEvent, openBus } = busOnFakeStore(DatabaseSync, Rejection)

const { RUNNING_VERSION, LOADED_VERSION } = vi.hoisted(() => ({ RUNNING_VERSION: '9.9.9-running', LOADED_VERSION: '0.0.0-loaded' }))

vi.mock('../../src/version.js', async importOriginal => ({ ...await importOriginal<object>(), VERSION: LOADED_VERSION, currentVersion: () => RUNNING_VERSION }))

const GREETING_TWINS = [
  path.join(import.meta.dirname, '../../templates/ai/claude/scripts/construct/window-hooks.mjs'),
  path.join(import.meta.dirname, '../../templates/attach/_construct/window-hooks.mjs'),
]
const NOW = new Date('2026-10-29T12:00:00.000Z')
const OWNER_LIFTED = { lifter: 'owner', decision: null } as const
const MINUTE = 60_000
const roots: string[] = []

beforeEach(() => {
  vi.stubEnv('BUS_RERUN', '')
})

afterEach(() => {
  for (const root of roots.splice(0))
    rmSync(root, { recursive: true, force: true })
})

function ago(milliseconds: number): string {
  return new Date(NOW.getTime() - milliseconds).toISOString()
}

function busWith(events: SeedEvent[], cards: Parameters<typeof writeBus>[1]['cards'] = []): string {
  const root = mkdtempSync(path.join(tmpdir(), 'boardtruth-'))
  roots.push(root)
  const file = writeBus(path.join(root, 'bus.db'), { cards, events: [{ ts: ago(MINUTE), type: 'netwatch.tick', card: null, payload: '{}' }, ...events] })
  const db = new DatabaseSync(file)
  try {
    db.exec('ALTER TABLE card_bodies ADD COLUMN admission_event_id INTEGER; ALTER TABLE card_bodies ADD COLUMN text_sha TEXT NOT NULL DEFAULT \'\'')
  }
  finally {
    db.close()
  }
  return file
}

function pageOf(busPath: string): string {
  let html = ''
  expect(printBoardOnTheFake(busPath, NOW, (text) => {
    html += text
  }, path.join(path.dirname(busPath), 'miko.md'), 'html')).toBe(0)
  return html
}

function factsOf(busPath: string): BusFacts {
  const reading = busReaderAt(busPath, () => NOW)(BOARD_BUS)
  if (reading.status !== 'read')
    throw new Error(`the bus was ${reading.status}`)
  return reading.facts
}

function noFacts(overrides: Partial<BusFacts>): BusFacts {
  return { at: NOW.toISOString(), goal: null, waits: [], pulse: null, slots: [], cards: [], services: [], matrices: [], failure: null, reviewQueue: 0, ...overrides }
}

function liveCard(id: number): BusCard {
  return { id, state: 'queued', stage: 'planned', lane: 'lane-21', line: null, since: null, body: true, closed: false, closedAt: null }
}

function tempDir(): string {
  const root = mkdtempSync(path.join(tmpdir(), 'boardtruth-'))
  roots.push(root)
  return root
}

function greeting(template: string, busFile: string): string {
  const { CONSTRUCT_CARD: _card, CONSTRUCT_BUS_RAISED: _raised, CLAUDE_CODE_ENTRYPOINT: _entrypoint, CONSTRUCT_HANDOFF: _handoff, ...rest } = process.env
  const home = tempDir()
  const run = spawnSync(process.execPath, [template, 'session-start'], {
    input: JSON.stringify({ source: 'startup' }),
    encoding: 'utf8',
    env: { ...rest, HOME: home, CLAUDE_PROJECT_DIR: tempDir(), CONSTRUCT_HANDOFF: path.join(home, 'absent.md'), CONSTRUCT_BUS_DB: busFile },
  })
  return run.stdout === '' ? '' : (JSON.parse(run.stdout) as { hookSpecificOutput: { additionalContext: string } }).hookSpecificOutput.additionalContext
}

function planEvent(db: DatabaseSync, type: string, payload: Record<string, unknown>, cardId: number | null = null): void {
  const dedupeKey = `${type}:${cardId}:${JSON.stringify(payload)}`
  appendEvent(db, { ts: NOW.toISOString(), type, actor: OWNER, cardId, pr: null, head: null, dedupeKey, payload, legacy: false })
  foldPlanEvent(planRepositoryOf(db, { byId }), storedByKey(db, dedupeKey), { owner: OWNER, recut: RECUT_ACTOR, payloadOf })
}

function seedCard(db: DatabaseSync, card: number, lane: string): void {
  const dedupeKey = `card.state:${card}`
  appendEvent(db, { ts: NOW.toISOString(), type: 'card.state', actor: 'netwatch', cardId: null, pr: null, head: null, dedupeKey, payload: {}, legacy: false })
  const eventId = storedByKey(db, dedupeKey).id
  db.prepare('INSERT INTO cards (card_id, state, pr, event_id) VALUES (?, ?, NULL, ?)').run(card, 'queued', eventId)
  db.prepare('INSERT INTO card_bodies (card_id, admission_event_id, text, text_sha, lane) VALUES (?, ?, ?, ?, ?)').run(card, eventId, `card ${card}`, `sha-${card}`, lane)
}

function windowBeat(milliseconds: number): SeedEvent {
  return { ts: ago(milliseconds), type: WINDOW_HEARTBEAT, card: null, payload: '{}' }
}

describe('the board tells the truth and hints', () => {
  it('bus live reads the liveness function: stale heartbeat is offline', () => {
    const fresh = busWith([windowBeat(2 * MINUTE)])
    expect(factoryLiveness(fresh, NOW.getTime(), LIVENESS_BUS).state).toBe('live')
    expect(pageOf(fresh)).toContain('<span class="live" id="bus-live">bus live</span>')
    for (const silent of [busWith([windowBeat(WINDOW_SILENT_MS + MINUTE)]), busWith([])]) {
      expect(factoryLiveness(silent, NOW.getTime(), LIVENESS_BUS).state).toBe('offline')
      const html = pageOf(silent)
      expect(html).toContain('<span class="live" id="bus-live" data-stale>bus offline</span>')
      expect(html).not.toContain('bus live')
    }
  })

  it('every wait carries a hint with a command', () => {
    const since = ago(MINUTE)
    const waits: OwnerWait[] = [
      { id: 'Q1', need: 'decision', text: 'which path?', command: null, card: 10, pr: null, since, ...OWNER_LIFTED },
      { id: 'Q2', need: 'decision', text: 'which release?', command: null, card: null, pr: null, since, ...OWNER_LIFTED },
      { id: 'Q3', need: 'merge', text: 'changes security invariants', command: null, card: 12, pr: 669, since, ...OWNER_LIFTED },
      { id: 'Q4', need: 'command', text: 'card #1407 asks to widen its touches', command: 'pnpm intake --admit parking/lane-21/1407.md', card: 1407, pr: null, since, ...OWNER_LIFTED },
      { id: 'Q5', need: 'command', text: 'the merge queue runs unswitched', command: 'pnpm decisions:add "[owner] allow-live merge"', card: null, pr: null, since, ...OWNER_LIFTED },
    ]
    expect(waits.map(waitHint)).toEqual([
      { who: 'owner', command: 'construct-answer Q1 <option> [comment]' },
      { who: 'owner', command: 'construct-answer Q2 <option> [comment]' },
      { who: 'owner', command: 'merge PR #669 (owner)' },
      { who: 'window', command: 'pnpm intake --admit parking/lane-21/1407.md' },
      { who: 'owner', command: 'construct-answer Q5 <option> [comment]' },
    ])
    const [line] = waitsLines(noFacts({ waits }), PLAIN_LORE)
    for (const wait of waits) {
      const hint = waitHint(wait)
      expect(line).toContain(`${wait.text} · ${hint.who} runs: ${hint.command}`)
    }
  })

  it('cards without a plan hint the registration command', () => {
    const flow = (facts: BusFacts): string[] => boardScreens(facts, PLAIN_LORE).screens[0]!.lines
    expect(flow(noFacts({ cards: [liveCard(1404)] }))[0]).toBe('plan not registered · window runs: pnpm bus:request plan --op open --plan <id> --title <text> --goal <text> --file <absolute plan file>')
    const empty = flow(noFacts({}))
    expect(empty).not.toContain(expect.stringContaining('plan not registered'))
    expect(empty.at(-1)).toBe('nothing in the flow · window runs: pnpm intake --admit <parking>/<N>.md')
  })

  it('a card moved to a parking lane still reads that lane as a fact, and the backlog prints no lane', () => {
    const busPath = busWith([
      { ts: ago(30 * MINUTE), type: LANE_ASSIGNED, card: 1395, payload: JSON.stringify({ lane: 'lane-1', lanes: 4 }) },
      { ts: ago(20 * MINUTE), type: CARD_MOVED, card: 1395, payload: JSON.stringify({ lane: 'lane-21' }) },
      { ts: ago(20 * MINUTE), type: LANE_ASSIGNED, card: 1395, payload: JSON.stringify({ lane: 'lane-21', reason: 'moved', after: [], lanes: 4 }) },
    ], [{ id: 1395, state: 'queued', lane: null, line: '#1395 moved' }])
    const facts = factsOf(busPath)
    expect(facts.cards.map(card => [card.id, card.lane, card.stage])).toEqual([[1395, 'lane-21', 'queue']])
    expect(backlogLines(facts.cards, PLAIN_LORE)).toEqual(['queue (1)', '  #1395 moved · queue'])
  })

  it('service tile readings of six and more digits show whole at any card count and width', () => {
    const cards = Array.from({ length: 24 }, (_, index) => ({ id: 1400 + index, state: 'running', lane: null, line: null }))
    const beats = cards.map((card): SeedEvent => ({ ts: ago(3 * MINUTE), type: SESSION_HEARTBEAT, card: card.id, payload: JSON.stringify({ step: 'launch', session: `s${card.id}`, context: 182_345, spent: 2_950_000 }) }))
    const html = pageOf(busWith(beats, cards))
    const readings = [...html.matchAll(/<span class="edd-v">([^<]+)<\/span>/g)].map(match => match[1]!)
    expect(readings).toHaveLength(cards.length * 2)
    for (const reading of readings)
      expect(reading).toMatch(/^(?:182k|3M)(?:\/\d+(?:\.\d)?[kM])?$/)
    const style = /<style>([\s\S]*?)<\/style>/.exec(html)![1]!
    const edd = /\n\.edd \{([\s\S]*?)\n\}/.exec(style)![1]!
    expect(edd).toMatch(/grid-template-columns: \S+ minmax\(0, 1fr\) max-content;/)
    expect(style).toMatch(/\.edd-v \{[^}]*white-space: nowrap/)
    const outsideTheCardDialog = style.replace(/\ndialog\.drill \{[\s\S]*?\n\}/, '')
    expect(outsideTheCardDialog).not.toMatch(/text-overflow|overflow: hidden/)
  })

  it('the header version is the version of the running construct', () => {
    const html = pageOf(busWith([]))
    expect(html).toContain(`<p class="subtitle" id="slot-subtitle">${LORE.subtitle(RUNNING_VERSION)}</p>`)
    expect(html).not.toContain(LOADED_VERSION)
  })

  it('an absorbed slice parked in a terminal lane leaves planned on the board and in the plan', () => {
    const busPath = busWith([
      { ts: ago(20 * MINUTE), type: CARD_MOVED, card: 1368, payload: JSON.stringify({ lane: 'superseded' }) },
      { ts: ago(20 * MINUTE), type: LANE_ASSIGNED, card: 1368, payload: JSON.stringify({ lane: 'superseded', reason: 'moved', after: [], lanes: 4 }) },
    ], [{ id: 1368, state: 'queued', lane: 'lane-21', line: '#1368 absorbed' }, { id: 1369, state: 'queued', lane: 'archive', line: '#1369 archived' }, { id: 1371, state: 'queued', lane: 'lane-21', line: '#1371 live' }])
    const facts = factsOf(busPath)
    expect(facts.cards.map(card => [card.id, card.stage])).toEqual([[1368, 'dropped'], [1369, 'dropped'], [1371, 'queue']])
    expect(flowLines(facts.cards, PLAIN_LORE)[0]).toBe('planned (0): —')

    const db = openBus(path.join(tempDir(), 'bus.db'))
    try {
      seedCard(db, 1368, 'superseded')
      seedCard(db, 1371, 'lane-21')
      planEvent(db, PLAN_OPENED, { id: 'p-046', title: 'Plan 0.46', goal: 'the board tells the truth', plan_file: '/plans/0.46.md' })
      for (const card of [1368, 1371])
        planEvent(db, CARD_PLANNED, { release: 'p-046' }, card)
      expect(goalOf(db, NOW, BOARD_BUS)!.plans[0]).toMatchObject({ total: 1, remainder: 1, stages: { queued: 1 }, cards: [{ card: 1368, mark: 'dropped' }, { card: 1371, mark: 'queued' }] })
    }
    finally {
      db.close()
    }
  })

  it('a plan the bus opens is picked up on the next reading with its progress bar, and the hint goes', () => {
    const db = openBus(path.join(tempDir(), 'bus.db'))
    try {
      seedCard(db, 1404, 'lane-21')
      const flow = (): string[] => boardScreens(factsOf(db.location()!), PLAIN_LORE).screens[0]!.lines
      expect(flow()[0]).toMatch(/^plan not registered · /)
      planEvent(db, PLAN_OPENED, { id: 'p-046', title: 'Plan 0.46', goal: 'the board tells the truth', plan_file: '/plans/0.46.md' })
      planEvent(db, CARD_PLANNED, { release: 'p-046' }, 1404)
      const [first] = flow()
      expect(first).toMatch(/^\[░{10}\] Plan 0\.46: merged 0 of 1/)
      expect(flow()).not.toContain(expect.stringContaining('plan not registered'))
    }
    finally {
      db.close()
    }
  })

  it('the window greeting names construct board --every and board.html once the factory has a bus', () => {
    const busFile = path.join(tempDir(), 'bus.db')
    for (const template of GREETING_TWINS)
      expect(greeting(template, busFile)).toBe('')
    writeFileSync(busFile, '')
    for (const template of GREETING_TWINS) {
      const context = greeting(template, busFile)
      expect(context).toContain('construct board --every 5')
      expect(context).toContain(path.join(path.dirname(busFile), 'board.html'))
    }
  })
})
