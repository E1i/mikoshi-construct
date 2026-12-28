import type { LedgerFacts } from '../../cli/board-page/ledger.js'
import type { LedgerEvent, LedgerQuery } from '../../window/card-overhead.js'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { PLAIN_LORE } from '../../../src/ui/lore/index.js'
import { ledgerSection } from '../../cli/board-page/ledger.js'
import { CARD_STARTED, MERGE_DONE, WINDOW_HEARTBEAT } from '../../core/events/events.js'
import { DayLedger, normMsOf } from '../../window/card-overhead.js'

type Ledger = NonNullable<NonNullable<LedgerFacts['overhead']>['ledger']>
type LedgerCard = Ledger['cards'][number]
type LedgerSession = LedgerCard['sessions'][number]

const MINUTE_MS = 60_000
const WORDS = PLAIN_LORE.boardLedger
const BOARD_PAGE = path.join(import.meta.dirname, '../../cli/board-page.ts')
const SCREENS = path.join(import.meta.dirname, '../../../src/commands/board/screens.ts')
const BUS_PANEL = path.join(import.meta.dirname, '../../cli/board-page/bus-panel.ts')

function session(role: string, spent: number | 'UNREAD'): LedgerSession {
  return { session: `s-${role}`, role, model: spent === 'UNREAD' ? 'UNREAD' : 'claude-opus-5-5', spent }
}

function card(id: number, size: string, factMinutes: number, sessions: LedgerSession[], split: Partial<LedgerCard> = {}): LedgerCard {
  const shape = `implement/construct/${size}/cheap/auto`
  const factMs = factMinutes * MINUTE_MS
  return { card: id, endedAt: '2026-12-05T12:00:00.000Z', shape, planMs: normMsOf(shape), factMs, sessions, workMs: 0, gatesMs: 0, reviewMs: 0, answerMs: 0, waitMs: 0, ciMs: 0, pipelineMs: 0, totalMs: factMs, ...split }
}

function timed(id: number, size: string, fact: number, work: number, wait: number): LedgerCard {
  return card(id, size, fact, [], { workMs: work * MINUTE_MS, waitMs: wait * MINUTE_MS })
}

function busCard(id: number, line: string): LedgerFacts['cards'][number] {
  return { id, line }
}

function factsOf(ledger: Ledger | undefined, cards: LedgerFacts['cards'] = []): LedgerFacts {
  return { cards, ...(ledger === undefined ? {} : { overhead: { ledger } }) }
}

function full(): Ledger {
  return {
    day: '2026-12-05',
    through: 1,
    cards: [
      card(2623, 'S', 36, [session('answer', 3_700_000), session('answer', 0), session('review', 570_000), session('launch', 730_000)], { workMs: 12 * MINUTE_MS, waitMs: 10 * MINUTE_MS, ciMs: 6 * MINUTE_MS, reviewMs: 4 * MINUTE_MS, gatesMs: 3 * MINUTE_MS, answerMs: 1 * MINUTE_MS, pipelineMs: 24 * MINUTE_MS }),
      card(2607, 'XS', 10, [session('launch', 900_000)], { workMs: 8 * MINUTE_MS, pipelineMs: 2 * MINUTE_MS, ciMs: 2 * MINUTE_MS }),
      card(2645, 'M', 96, [session('launch', 1_830_000)], { workMs: 50 * MINUTE_MS, pipelineMs: 46 * MINUTE_MS, waitMs: 46 * MINUTE_MS }),
    ],
    eddies: [
      { role: 'launch', sessions: 3, unread: 0, spent: 3_460_000 },
      { role: 'answer', sessions: 2, unread: 0, spent: 3_700_000 },
      { role: 'review', sessions: 1, unread: 0, spent: 570_000 },
      { role: 'window', sessions: 1, unread: 0, spent: 1_200_000 },
    ],
  }
}

function gaps(): Ledger {
  return {
    day: '2026-12-05',
    through: 1,
    cards: [
      card(2701, 'S', 27, [session('launch', 'UNREAD'), session('review', 400_000)]),
      card(2702, 'S', 27, [session('launch', 'UNREAD')]),
    ],
    eddies: [
      { role: 'launch', sessions: 2, unread: 2, spent: 'UNREAD' },
      { role: 'review', sessions: 1, unread: 0, spent: 400_000 },
    ],
  }
}

function drillOf(html: string): string {
  return html.slice(html.indexOf('<div class="lg-drill mtree">'))
}

describe('the ledger under BUS', () => {
  it('renders in the mockup classes with the TIME and EDDIES chips, both donuts, plan vs fact bars and a drill down folded except the first', () => {
    const html = ledgerSection(factsOf(full(), [busCard(2623, '#2623 delivered-card-close-route-tail [implement/construct/S/cheap/auto]')]))
    expect(html).toMatch(/^<section class="oh bevel lg" role="region" aria-label="ledger"><div class="lg-head"><span class="t">LEDGER<\/span>/)
    expect(html).toContain(`<span class="m">today · <b>3</b> cards closed · <b>7</b> sessions · plan vs fact</span>`)
    expect(html).toContain('<span class="kchip">TIME [1.0× <span class="d">/ ≤ 2×</span>]</span>')
    expect(html).toContain('<span class="kchip" data-c="wire">EDDIES [8.9M <span class="d">/ no norm</span>]</span>')
    expect(html.match(/<div class="donut" style="--_g:conic-gradient\(/g)).toHaveLength(2)
    expect(html).toContain('<small>WORK</small>')
    expect(html).toContain('<small>EDDIES</small>')
    expect(html).toContain('<span style="--_k:var(--hijack)">WINDOW 1.2M</span>')
    expect(html).toContain('<span style="--_k:var(--wire)">LAUNCH 3.5M</span>')
    expect(html).toContain(`<span>${WORDS.topDriver}</span><b class="am">WAIT 56m`)
    expect(html).toContain('<div class="dv-row"><span class="sz"><b>XS</b> <span>· 1c</span></span><span class="dv-track"><i style="inset-inline-end:50%;inline-size:17%;--_b:var(--ok)"></i></span><span class="v"><b style="color:var(--ok)">-5m</b> (10m / 15m)</span></div>')
    expect(html).toContain('<i style="inset-inline-end:50%;inline-size:7%;--_b:var(--ok)"></i></span><span class="v"><b style="color:var(--ok)">-4m</b> (26m / 30m)</span>')
    expect(html).toContain('<i style="inset-inline-start:50%;inline-size:33%;--_b:var(--signal)"></i></span><span class="v"><b style="color:var(--signal)">+20m</b> (50m / 30m)</span>')
    expect(html).toContain('main overrun: <b>M cards +67% median</b>')
    const drill = drillOf(html)
    expect(drill).toContain('<details data-tree="ledger" open><summary><span class="oh-sub">DRILL DOWN · TOP CARDS BY EDDIES</span>')
    const branches = [...drill.matchAll(/<details data-tree="ledger-(\d+)"( open)?>/g)].map(match => [match[1], match[2] === ' open'])
    expect(branches).toEqual([['2623', true], ['2645', false], ['2607', false]])
    expect(drill).toContain('<span class="sl">delivered-card-close-route-tail</span>')
    expect(drill).toContain('<div class="rolerow"><b>answer</b><span>× 2</span>')
  })

  it('a size row compares the median without the owner wait with the norm, and one outlier does not move it', () => {
    const usual = [timed(1, 'S', 60, 20, 24), timed(2, 'S', 90, 30, 57)]
    const besides = (third: LedgerCard): string => ledgerSection(factsOf({ ...full(), cards: [...usual, third] }))
    for (const html of [besides(timed(3, 'S', 40, 40, 0)), besides(timed(3, 'S', 4000, 40, 0))]) {
      expect(html).toContain('<i style="inset-inline-start:50%;inline-size:10%;--_b:var(--signal)"></i></span><span class="v"><b style="color:var(--signal)">+6m</b> (36m / 30m)</span>')
      expect(html).toContain('main overrun: <b>S cards +20% median</b>')
    }
    const workedWhileWaiting = ledgerSection(factsOf({ ...full(), cards: [timed(4, 'S', 50, 40, 45)] }))
    expect(workedWhileWaiting).toContain('+10m</b> (40m / 30m)')
  })

  it('a size row shows the medians of the fact, work, owner wait and idle', () => {
    const cards = [timed(1, 'M', 50, 10, 5), timed(2, 'M', 80, 25, 40), timed(3, 'M', 100, 20, 60)]
    const parts = '<div class="dn-leg"><span style="--_k:var(--wire)">fact 1h 20m</span><span style="--_k:var(--ok)">work 20m</span><span style="--_k:var(--amber)">owner wait 40m</span><span style="--_k:var(--dim)">idle 20m</span></div>'
    expect(ledgerSection(factsOf({ ...full(), cards }))).toContain(`(40m / 30m)</span></div>${parts}`)
    const noNorm = ledgerSection(factsOf({ ...full(), cards: cards.map(each => ({ ...each, planMs: null })) }))
    expect(noNorm).toContain(`<span class="dv-track"></span><span class="v">no norm (40m)</span></div>${parts}`)
  })

  it('a board projection on a bus with cost events renders the ledger section on an owner day with no closed card', () => {
    const now = Date.parse('2026-12-08T17:20:00.000Z')
    const rows: LedgerEvent[] = [
      { id: 1, ts: '2026-12-08T15:00:00.000Z', type: CARD_STARTED, card_id: 2860, pr: null, data: {} },
      { id: 2, ts: '2026-12-08T16:30:00.000Z', type: MERGE_DONE, card_id: 2860, pr: 2340, data: {} },
      { id: 3, ts: '2026-12-08T17:10:00.000Z', type: WINDOW_HEARTBEAT, card_id: null, pr: null, data: { session: 'w', spent: 5_000, model: 'opus' } },
    ]
    const read = (query: LedgerQuery): LedgerEvent[] => {
      const found = rows.filter(row => query.types.includes(row.type)
        && (query.card === undefined || row.card_id === query.card)
        && (query.since === undefined || row.id > query.since)
        && (query.before === undefined || row.id < query.before)
        && (query.from === undefined || row.ts >= query.from)
        && (query.withCard !== true || row.card_id !== null))
      const ordered = query.newestFirst === true ? [...found].reverse() : found
      return query.limit === undefined ? ordered : ordered.slice(0, query.limit)
    }
    const { ledger } = new DayLedger(read).readingAt(now)
    expect(ledger.cards).toEqual([])
    const html = ledgerSection(factsOf(ledger))
    expect(html).toMatch(/^<section class="oh bevel lg" role="region" aria-label="ledger">/)
    expect(html).toContain(`<span class="m">today · <b>0</b> cards closed · <b>1</b> sessions · plan vs fact</span>`)
    expect(html).toContain('<span style="--_k:var(--hijack)">WINDOW 5k</span>')
    expect(html).not.toContain('NaN')
    expect(html).not.toContain('Infinity')
  })

  it('no ledger reading renders no section', () => {
    expect(ledgerSection(factsOf(undefined))).toBe('')
  })

  it('missing data renders not on the bus yet or UNREAD and never 0', () => {
    const html = ledgerSection(factsOf(gaps()))
    expect(html).toContain('<span class="kchip" data-none>TIME [— <span class="d">/ ≤ 2×</span>]</span>')
    expect(html).toContain(`<div class="donut empty"><span><b>—</b><small>${WORDS.noSplit}</small></span></div>`)
    expect(html).toContain(`<div class="kvr none" style="--_k:var(--off)"><span>${WORDS.workVsPipeline}</span><b>${WORDS.notOnBus}</b></div>`)
    expect(html).toContain(`<div class="kvr none" style="--_k:var(--off)"><span>${WORDS.unreadSessions}</span><b>2 · no model, no spend</b></div>`)
    expect(html).toContain('<span style="--_k:var(--off)">UNREAD 2</span>')
    expect(html).toContain('<b>400k + 2 unread</b>')
    expect(drillOf(html)).toContain('<span class="num none">UNREAD</span>')
    expect(html).toContain('no XS or M or L card closed today')
    expect(html).not.toMatch(/>0[mkM%]?</)
    expect(html).not.toContain('>0.0<')
  })

  it('an eddies reading with every session unread puts UNREAD on the chip, not 0', () => {
    const allUnread = { ...gaps(), cards: [card(2702, 'S', 27, [session('launch', 'UNREAD')])], eddies: [{ role: 'launch', sessions: 1, unread: 1, spent: 'UNREAD' as const }] }
    const html = ledgerSection(factsOf(allUnread))
    expect(html).toContain('<span class="kchip" data-none>EDDIES [UNREAD <span class="d">/ no norm</span>]</span>')
    expect(html).toContain('<div class="donut empty">')
    expect(html).toContain('<b class="none">UNREAD</b>')
  })

  it('reads the eddies column: per closed card, sessions per card and the top spender', () => {
    const html = ledgerSection(factsOf(full()))
    expect(html).toContain(`<span>${WORDS.perCard}</span><b>2.6M</b>`)
    expect(html).toContain(`<span>${WORDS.sessionsPerCard}</span><b>2.0</b>`)
    expect(html).toContain(`<span>${WORDS.topSpender}</span><b class="no">ANSWER 3.7M \u00B7 41%</b>`)
  })

  it('marks the TIME chip and the pipeline row over the norm only when the pipeline passes 2\u00D7 work', () => {
    const within = ledgerSection(factsOf(full()))
    expect(within).toContain(`<span>${WORDS.pipelineOverWork(2)}</span><b class="ok">1h 12m / 2h 20m</b>`)
    expect(within).not.toContain('data-over')
    const over = { ...full(), cards: [card(2701, 'S', 40, [session('launch', 100_000)], { workMs: 10 * MINUTE_MS, waitMs: 30 * MINUTE_MS, pipelineMs: 30 * MINUTE_MS })] }
    const html = ledgerSection(factsOf(over))
    expect(html).toContain('<span class="kchip" data-over>TIME [3.0\u00D7 <span class="d">/ \u2264 2\u00D7</span>]</span>')
    expect(html).toContain(`<span>${WORDS.pipelineOverWork(2)}</span><b class="no">30m / 20m</b>`)
  })

  it('the drill down shows the top five cards by eddies and no more', () => {
    const cards = Array.from({ length: 7 }, (_, index) => card(2800 + index, 'S', 20, [session('launch', (index + 1) * 100_000)]))
    const drill = drillOf(ledgerSection(factsOf({ ...full(), cards })))
    const shown = [...drill.matchAll(/<details data-tree="ledger-(\d+)"/g)].map(match => match[1])
    expect(shown).toEqual(['2806', '2805', '2804', '2803', '2802'])
  })

  it('the services slot draws no OVERHEAD ICE tile', () => {
    const page = readFileSync(BOARD_PAGE, 'utf8')
    expect(page).not.toContain('overheadLines')
    expect(page).not.toContain('lineTile(\'overhead\'')
    expect(readFileSync(BUS_PANEL, 'utf8')).toContain('ledgerSection(parts.facts)')
    expect(readFileSync(SCREENS, 'utf8')).not.toMatch(/export function overheadLines\(/)
  })
})
