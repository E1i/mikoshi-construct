import type { BusService } from '../../../src/commands/board/bus.js'
import type { SeedEvent } from '../../../tests/board/bus-fixture.js'
import type { MikoPanelParts, MikoPresence } from '../../cli/board-page/miko-panel.js'
import type { SessionCardParts, SessionView } from '../../cli/board-page/session-card.js'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, describe, expect, it } from 'vitest'
import { readTranscript } from '../../../src/commands/liveness.js'
import { LORE } from '../../../src/ui/lore/index.js'
import { writeBus } from '../../../tests/board/bus-fixture.js'
import { escaped } from '../../cli/board-page.js'
import { mikoPanel } from '../../cli/board-page/miko-panel.js'
import { ROUND_COLOURS, roundColour, sessionCard, terminalOf } from '../../cli/board-page/session-card.js'
import { recordedFactory } from '../../contract/factory/by-concept.js'
import { ANSWER_STEP, CARD_ADMITTED, CARD_SESSION_ENDED, CARD_STARTED, MERGE_DONE, SESSION_HEARTBEAT, SHARD_EXPIRED, SHARD_ISSUED, SHARD_REVOKED, TASK_LEASED, WINDOW_HEARTBEAT, WITNESS_PHASE, WITNESS_RECORDED } from '../../core/events/events.js'
import { promptTokens } from '../../ports/client/claude/adapter.js'
import { printBoardOnTheFake } from './board-on-fake.js'
import { busVersionOfTheContract } from './bus-fake.js'

const BUS_VERSION = busVersionOfTheContract(JSON.stringify(recordedFactory(path.resolve(import.meta.dirname, '../../..'))))
const NOW = new Date('2026-10-20T08:00:00.000Z')
const CARD = 861
const EXPECTED_MS = 20 * 60_000
const SERVICE: BusService = { role: 'answer', task: `#${CARD}`, tree: null, step: 'answer · pulse 1 min ago · now Bash ls for 2 min', session: 's-one' }
const PARTS: SessionCardParts = { opener: '', hint: '', bars: '', agents: '', over: false, now: NOW.toISOString() }

const WINDOW: BusService = { role: 'window', task: 'miko', tree: null, step: 'window · awake' }
const PRESENCE: MikoPresence = { model: null, core: null, status: null, handoffBytes: null, handoffTokens: null, shard: null, skills: [], crawlers: [] }
const PANEL: MikoPanelParts = { windows: [WINDOW], bars: () => ({ ctx: '', spent: '' }), presence: PRESENCE, now: NOW.toISOString(), words: { role: 'FIXER', name: 'Miko', plainTitle: '', tree: LORE.boardMikoTree }, opener: '', hint: '', idle: null }

const roots: string[] = []

afterEach(() => {
  for (const root of roots.splice(0))
    rmSync(root, { recursive: true, force: true })
})

function minutesAgo(minutes: number): string {
  return new Date(NOW.getTime() - minutes * 60_000).toISOString()
}

function viewAt(share: number, expectedMs: number | null = EXPECTED_MS): SessionView {
  return { startedAt: new Date(NOW.getTime() - share * EXPECTED_MS).toISOString(), expectedMs, steps: [], terminal: null }
}

function roundOf(html: string): string {
  return /<div class="round"[\s\S]*?<div class="round-meta">[^<]*<\/div><\/div>/.exec(html)![0]
}

function transcript(id: string, command: string, ended: boolean): string {
  const use = { timestamp: minutesAgo(6), message: { content: [{ type: 'tool_use', id, name: 'Bash', input: { command } }] } }
  const result = { timestamp: minutesAgo(1), message: { content: [{ type: 'tool_result', tool_use_id: id }] } }
  return [use, ...ended ? [result] : []].map(line => JSON.stringify(line)).join('\n')
}

function terminalIn(text: string): ReturnType<typeof terminalOf> {
  return terminalOf(text, read => readTranscript(read).actions)
}

function pageOf(events: SeedEvent[], roles: { role: string, status: string, state: string }[] = [], handoff: string | null = null): string {
  const root = mkdtempSync(path.join(tmpdir(), 'board-session-card-'))
  roots.push(root)
  const busPath = path.join(root, 'bus.db')
  writeBus(busPath, { cards: [{ id: CARD, state: 'changes', lane: 'lane-1', line: `#${CARD} answered [implement/construct/M/cheap/auto]`, since: minutesAgo(20) }], tasks: [{ queue: 'answer', card: CARD, pr: 15, head: 'abc1234', state: 'leased' }], roles, events })
  const db = new DatabaseSync(busPath)
  db.exec('ALTER TABLE card_bodies ADD COLUMN admission_event_id INTEGER; ALTER TABLE card_bodies ADD COLUMN text_sha TEXT NOT NULL DEFAULT \'\'')
  db.close()
  const eddiesFile = path.join(root, 'eddies.json')
  writeFileSync(eddiesFile, JSON.stringify({ contextLimit: 1_000_000, sessionSpend: 10_000_000, agentSpend: 1_000_000, warnRatio: 0.8 }))
  if (handoff !== null)
    writeFileSync(path.join(root, 'miko.md'), handoff)
  let html = ''
  expect(printBoardOnTheFake(busPath, NOW, (text) => {
    html += text
  }, path.join(root, 'miko.md'), 'html', eddiesFile)).toBe(0)
  return html
}

describe('the round timer of a session card', () => {
  it('a session card at 50, 90 and 130 percent of the expected round is blue, yellow-red and red OVER TIME', () => {
    const calm = roundOf(sessionCard(SERVICE, viewAt(0.5), PARTS))
    expect(calm).toContain('data-phase="calm"')
    expect(calm).toContain(`--_round: ${roundColour(0.5)}`)
    expect(calm).toContain('ROUND TIME REMAINING')
    expect(calm).toContain('<span class="round-clock">10:00.00</span>')
    expect(calm).toContain('--_left: 50%')
    expect(calm).toContain('round of ~20 min')
    const warn = roundOf(sessionCard(SERVICE, viewAt(0.9), PARTS))
    expect(warn).toContain('data-phase="warn"')
    expect(warn).toContain(`--_round: ${roundColour(0.9)}`)
    expect(roundColour(0.8)).toBe(ROUND_COLOURS.warn)
    expect(roundColour(0)).toBe(ROUND_COLOURS.calm)
    expect([roundColour(0.9), roundColour(0.5)]).not.toContain(ROUND_COLOURS.over)
    const over = roundOf(sessionCard(SERVICE, viewAt(1.3), PARTS))
    expect(over).toContain('data-phase="over"')
    expect(over).toContain(`--_round: ${ROUND_COLOURS.over}`)
    expect(over).toContain('OVER TIME')
    expect(over).toContain('<span class="round-clock">+06:00.00</span>')
    expect(over).toContain('--_left: 0%')
  })

  it('a session card at exactly 100 percent of the expected round is OVER TIME, not a countdown', () => {
    const edge = roundOf(sessionCard(SERVICE, viewAt(1), PARTS))
    expect(edge).toContain('data-phase="over"')
    expect(edge).toContain('OVER TIME')
    expect(edge).toContain('<span class="round-clock">+00:00.00</span>')
  })

  it('a session card with no measured round shows the elapsed time and no data without an alarm colour', () => {
    const round = roundOf(sessionCard(SERVICE, viewAt(0.5, null), PARTS))
    expect(round).toContain('data-phase="none"')
    expect(round).toContain('<span class="round-clock">10:00.00</span>')
    expect(round).toContain('no data')
    expect(round).not.toContain('--_round')
    expect(round).not.toContain('OVER TIME')
    expect(round).not.toContain('data-round-expected-ms')
  })
})

describe('the terminal block of a session card', () => {
  it('the terminal block shows the whole current command wrapped, not cut', () => {
    const command = `pnpm exec vitest run ${'scripts/tests/bus/a-long-test-name.test.ts '.repeat(6)}--reporter <dot> && echo "done"`
    const running = sessionCard(SERVICE, { ...viewAt(0.2), terminal: terminalIn(transcript('t-1', command, false)) }, PARTS)
    expect(running).toContain(`<pre class="term-cmd">$ ${escaped(command)}<span class="term-cursor"></span></pre>`)
    expect(running).toContain('NOW · BASH · 6 MIN')
    const ended = sessionCard(SERVICE, { ...viewAt(0.2), terminal: terminalIn(transcript('t-2', 'ls', true)) }, PARTS)
    expect(ended).toContain(`LAST · BASH · ENDED ${minutesAgo(1).slice(11, 19)}`)
  })
})

describe('the Miko strip', () => {
  it('each crawler of Miko is a numbered branch with its kind, state chip, age, and its task and usage inside', () => {
    const crawlers = [
      { id: 'a1', kind: 'review', description: 'reading the diff', startedAt: new Date(NOW.getTime() - 4 * 60_000).toISOString(), state: 'CRAWLING', context: 100_000, spent: 50_000 },
      { id: 'a2', kind: 'implementer', description: null, startedAt: null, state: 'IDLE', context: null, spent: null },
    ]
    const html = mikoPanel({ ...PANEL, presence: { ...PRESENCE, crawlers } })
    const branch = html.slice(html.indexOf('<details open data-tree="miko-crawlers">'))
    expect(branch).toContain([
      '<li><details data-tree="miko-crawlers-01"><summary><span><b>#01</b> · review</span><span class="chipd" data-state="crawling">CRAWLING</span><span class="d">4 min</span></summary>',
      '<ul><li><div class="row"><span class="k">task</span><span>reading the diff · 4 min</span></div></li><li><div class="row"><span class="k">ctx</span><span class="d">100k</span></div></li><li><div class="row"><span class="k">spent</span><span class="d">50k</span></div></li></ul></details></li>',
      '<li><div class="flat"><span><b>#02</b> · implementer</span><span class="chipd" data-state="idle">IDLE</span></div></li>',
    ].join(''))
    expect(mikoPanel(PANEL)).not.toContain('data-tree="miko-crawlers"')
    expect(mikoPanel(PANEL)).toContain('FLATLINED')
  })

  it('the window shard of the bus and the handoff file land in the tree', () => {
    const until = '2026-10-20T17:53:00.000Z'
    const html = pageOf([
      { ts: minutesAgo(2), type: WINDOW_HEARTBEAT, card: null, payload: JSON.stringify({ session: 'w-1', core: 7, crawlers: [] }) },
      { ts: minutesAgo(30), type: SHARD_ISSUED, card: null, payload: JSON.stringify({ id: 'sh-1', by: 'owner', scope: 'merge', until, window: true }) },
    ], [{ role: 'miko', status: 'idle', state: 'awake' }], 'STATUS: CONTINUE\nbody\n')
    expect(html).toContain('<span class="scope-chip">merge</span> <span class="d">· ends</span>')
    expect(html).toContain('<span class="d">· 9h 53m left</span>')
    expect(html).toContain(`<span class="tok">${promptTokens('STATUS: CONTINUE\nbody\n')} tok</span>`)
    expect(html).toContain('<span class="ver">v7</span>')
  })

  it('an expired or revoked shard, one not for the window and one past its end read NO SHARD, and a missing handoff reads NONE', () => {
    const shard = (type: string, minutes: number, payload: Record<string, unknown>): SeedEvent => ({ ts: minutesAgo(minutes), type, card: null, payload: JSON.stringify(payload) })
    const html = pageOf([
      shard(SHARD_ISSUED, 40, { id: 'sh-1', scope: 'merge', until: '2026-10-20T17:00:00.000Z', window: true }),
      shard(SHARD_EXPIRED, 35, { id: 'sh-1' }),
      shard(SHARD_ISSUED, 30, { id: 'sh-2', scope: 'merge', until: '2026-10-20T17:00:00.000Z', window: 1 }),
      shard(SHARD_REVOKED, 25, { id: 'sh-2' }),
      shard(SHARD_ISSUED, 20, { id: 'sh-3', scope: 'merge', until: '2026-10-20T17:00:00.000Z' }),
      shard(SHARD_ISSUED, 15, { id: 'sh-4', scope: 'merge', until: minutesAgo(1), window: true }),
    ], [{ role: 'miko', status: 'idle', state: 'awake' }])
    expect(html).toContain('<span class="none-chip">NO SHARD</span>')
    expect(html).toContain('<span class="none-chip">NONE</span>')
  })

  it('the Miko panel carries no bus column', () => {
    expect(mikoPanel(PANEL)).not.toMatch(/miko-bus|BUS LIVE|BUS STALE/)
  })
})

describe('the round steps of a session card', () => {
  it('a step under a minute old reads in seconds', () => {
    const view: SessionView = { startedAt: new Date(NOW.getTime() - 75_000).toISOString(), expectedMs: null, steps: [{ step: 'lease', seconds: 30 }], terminal: null }
    expect(sessionCard(SERVICE, view, PARTS)).toContain('<span class="round-step-now">tree · 45s</span>')
  })
})

describe('the board page', () => {
  it('the board has no BUS card and the bus panel sits full width under the Miko panel', () => {
    const html = pageOf([
      { ts: minutesAgo(1), type: 'netwatch.tick', card: null, payload: '{}' },
      { ts: minutesAgo(2), type: WINDOW_HEARTBEAT, card: null, payload: JSON.stringify({ session: 'w-1', context: 64_000, spent: 97_000 }) },
    ], [{ role: 'miko', status: 'idle', state: 'awake' }])
    expect(html).not.toContain('<div class="svc bevel" data-role="bus"')
    const strip = /<div class="svc bevel" data-role="window"[^>]*data-strip>[\s\S]*?(?=<\/section>)/.exec(html)![0]
    expect(strip).toContain('<span class="svc-kind">FIXER</span><span class="lore">MIKO</span>')
    expect(strip).not.toContain('miko-bus')
    expect(strip.indexOf('data-strip')).toBeLessThan(strip.indexOf('<div class="bus-panel bevel" role="region" aria-label="bus">'))
    expect(strip).toContain(`BUS LIVE V${BUS_VERSION}`)
    const services = html.slice(html.indexOf('id="slot-services"'), html.indexOf('</section>', html.indexOf('id="slot-services"')))
    expect(services.match(/data-role="window"/g)).toHaveLength(1)
    expect(services).not.toMatch(/data-role="bus"|<span class="lore">Subnet<\/span>/)
  })

  it('a window crawler takes its kind, description and age from the crawler list of window.heartbeat', () => {
    const crawlers = [{ id: 'a1', kind: 'review', description: 'reading the diff', started_at: minutesAgo(3), state: 'CRAWLING', ctx: 10_000, spent: 2_000 }]
    const html = pageOf([
      { ts: minutesAgo(1), type: 'netwatch.tick', card: null, payload: '{}' },
      { ts: minutesAgo(2), type: WINDOW_HEARTBEAT, card: null, payload: JSON.stringify({ session: 'w-1', crawlers }) },
    ], [{ role: 'miko', status: 'idle', state: 'awake' }])
    expect(html).toContain('<div class="row"><span class="k">task</span><span>reading the diff · 3 min</span></div>')
  })

  it('a live answer round shows its passed steps and the current one from answer.step', () => {
    const html = pageOf([
      { ts: minutesAgo(1), type: 'netwatch.tick', card: null, payload: '{}' },
      { ts: minutesAgo(8), type: TASK_LEASED, card: CARD, payload: JSON.stringify({ queue: 'answer', task_key: 'k', lease_gen: 1 }) },
      { ts: minutesAgo(7), type: ANSWER_STEP, card: CARD, payload: JSON.stringify({ step: 'lease', seconds: 30 }) },
      { ts: minutesAgo(7), type: ANSWER_STEP, card: CARD, payload: JSON.stringify({ step: 'tree', seconds: 30 }) },
      { ts: minutesAgo(1), type: SESSION_HEARTBEAT, card: CARD, payload: JSON.stringify({ step: 'answer', session: 's-one', context: 100_000 }) },
    ])
    const card = /<div class="svc bevel" data-role="answer"[\s\S]*?(?=<div class="svc bevel" |<\/section>)/.exec(html)![0]
    expect(card).toContain('<li data-passed>lease</li><li data-passed>tree</li><li data-current>spawn</li>')
    expect(card).toContain('<span class="round-step-now">spawn · 7 min</span>')
    expect(card).toContain(`data-round-start="${minutesAgo(8)}"`)
    expect(card).toContain('no data · started 07:52:00 · pulse 1 min ago')
  })
})

const NODE_TRANSCRIPT_CAPTIONS = /NO TRANSCRIPT READ|LAST · |NOW · |CAUSE UNKNOWN|class="term/

function nodePageOf(queue: string, events: SeedEvent[]): string {
  const root = mkdtempSync(path.join(tmpdir(), 'board-node-tile-'))
  roots.push(root)
  const busPath = path.join(root, 'bus.db')
  writeBus(busPath, { cards: [{ id: CARD, state: 'review', lane: 'lane-1', line: `#${CARD} sessionless [implement/construct/M/cheap/auto]`, since: minutesAgo(30) }], tasks: [{ queue, card: CARD, pr: 15, head: 'abc1234', state: 'leased' }], events })
  const db = new DatabaseSync(busPath)
  db.exec('ALTER TABLE card_bodies ADD COLUMN admission_event_id INTEGER; ALTER TABLE card_bodies ADD COLUMN text_sha TEXT NOT NULL DEFAULT \'\'')
  db.close()
  const eddiesFile = path.join(root, 'eddies.json')
  writeFileSync(eddiesFile, JSON.stringify({ contextLimit: 1_000_000, sessionSpend: 10_000_000, agentSpend: 1_000_000, warnRatio: 0.8 }))
  let html = ''
  expect(printBoardOnTheFake(busPath, NOW, (text) => {
    html += text
  }, path.join(root, 'miko.md'), 'html', eddiesFile)).toBe(0)
  const start = html.indexOf(`<div class="svc bevel" data-role="${queue}"`)
  expect(start).toBeGreaterThanOrEqual(0)
  const next = html.indexOf('<div class="svc bevel"', start + 1)
  return html.slice(start, next === -1 ? undefined : next)
}

function nodeEvent(type: string, minutes: number, payload: Record<string, unknown>): SeedEvent {
  return { ts: minutesAgo(minutes), type, card: CARD, payload: JSON.stringify(payload) }
}

describe('a sessionless node tile on the board page', () => {
  it('a witness tile reads its own lease and steps from the bus and never the launch session transcript', () => {
    const tile = nodePageOf('witness', [
      nodeEvent(CARD_STARTED, 20, { session: 'launch-session', worktree: '/nowhere/861' }),
      nodeEvent(TASK_LEASED, 6, { queue: 'witness' }),
      nodeEvent(WITNESS_PHASE, 5, { phase: 'base', witness: 'W1', task_key: 'witness:861' }),
      nodeEvent(WITNESS_PHASE, 2, { phase: 'head', witness: 'W1', task_key: 'witness:861' }),
    ])
    expect(tile).toContain('<div class="round-steps" data-node="witness"><ol><li data-passed>base</li><li data-current>head</li><li>verdict</li></ol><span class="round-step-now">W1 · head · 2 min</span></div>')
    expect(tile).toContain('<div class="svc-state" data-state="acting">RUNNING · W1 ON HEAD</div>')
    expect(tile).not.toMatch(NODE_TRANSCRIPT_CAPTIONS)
  })

  it('a merge tile shows its lease time, then its recorded outcome, and no transcript line', () => {
    const leased = nodePageOf('merge', [nodeEvent(CARD_STARTED, 20, { session: 'launch-session', worktree: '/nowhere/861' }), nodeEvent(TASK_LEASED, 3, { queue: 'merge' })])
    expect(leased).toContain('<div class="round-steps" data-node="merge"><span class="round-step-now">leased · 3 min</span></div>')
    expect(leased).toContain('ROUND TIME ELAPSED')
    expect(leased).not.toMatch(NODE_TRANSCRIPT_CAPTIONS)
    const merged = nodePageOf('merge', [nodeEvent(TASK_LEASED, 3, { queue: 'merge' }), nodeEvent(MERGE_DONE, 1, { commit: 'f'.repeat(40) })])
    expect(merged).toContain('<span class="round-step-now">merged · recorded 07:59:00</span>')
    expect(merged).toContain('RECORDED · MERGED')
  })

  it('a witness tile shows no step or outcome the bus recorded before its own lease', () => {
    const tile = nodePageOf('witness', [
      nodeEvent(WITNESS_PHASE, 30, { phase: 'base', witness: 'W9', task_key: 'witness:861' }),
      nodeEvent(WITNESS_RECORDED, 29, { verdict: 'red' }),
      nodeEvent(MERGE_DONE, 28, { commit: 'e'.repeat(40) }),
      nodeEvent(TASK_LEASED, 6, { queue: 'witness' }),
      nodeEvent(WITNESS_PHASE, 5, { phase: 'base', witness: 'W1', task_key: 'witness:861' }),
    ])
    expect(tile).toContain('<span class="round-step-now">W1 · base · 5 min</span>')
    expect(tile).not.toContain('W9')
    expect(tile).not.toContain('RECORDED · RED')
  })

  it('a witness tile shows the latest of two verdicts recorded after its lease', () => {
    const tile = nodePageOf('witness', [
      nodeEvent(TASK_LEASED, 6, { queue: 'witness' }),
      nodeEvent(WITNESS_RECORDED, 4, { verdict: 'red' }),
      nodeEvent(WITNESS_RECORDED, 1, { verdict: 'green' }),
    ])
    expect(tile).toContain('RECORDED · GREEN')
    expect(tile).toContain('<span class="round-step-now">green · recorded 07:59:00</span>')
    expect(tile).not.toContain('RECORDED · RED')
  })
})

describe('a launch round tile on the board page', () => {
  it('a launch tile shows the expected round of its size measured from launch rounds, not no data', () => {
    const measuredCards = [901, 902, 903]
    const rounds = measuredCards.flatMap((card, index) => [
      { ts: minutesAgo(200), type: CARD_ADMITTED, card, payload: JSON.stringify({ text: `card: #${card} measured [implement/construct/M/ladder/auto] · depends — · blocks —\n` }) },
      { ts: minutesAgo(150), type: CARD_STARTED, card, payload: JSON.stringify({ session: `launch-${card}`, pid: card }) },
      { ts: minutesAgo(150 - [10, 20, 30][index]!), type: CARD_SESSION_ENDED, card, payload: JSON.stringify({ session: `launch-${card}`, stopped: false }) },
    ])
    const tile = nodePageOf('launch', [
      ...rounds,
      nodeEvent(CARD_ADMITTED, 40, { text: `card: #${CARD} sessionless [implement/construct/M/cheap/auto] · depends — · blocks —\n` }),
      nodeEvent(TASK_LEASED, 5, { queue: 'launch' }),
    ])
    expect(tile).toContain('round of ~30 min')
    expect(tile).toContain(`data-round-expected-ms="${30 * 60_000}"`)
    expect(tile).not.toContain('no data')
  })
})
