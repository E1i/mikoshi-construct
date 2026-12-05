import type { BusCard, BusFacts } from '../../../src/commands/board/bus.js'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { PLAIN_LORE } from '../../../src/ui/lore.js'
import { busPanel } from '../../cli/board-page/bus-panel.js'
import { ledgerSection } from '../../cli/board-page/ledger.js'

type Ledger = NonNullable<NonNullable<BusFacts['overhead']>['ledger']>
type LedgerCard = Ledger['cards'][number]
type LedgerSession = LedgerCard['sessions'][number]

const MINUTE_MS = 60_000
const NOW = '2026-12-02T03:00:00.000Z'
const WORDS = PLAIN_LORE.boardLedger
const BOARD_PAGE = path.join(import.meta.dirname, '../../cli/board-page.ts')

function session(role: string, id: string, spent: number | 'UNREAD', model = 'opus'): LedgerSession {
  return { session: id, role, model: spent === 'UNREAD' ? 'UNREAD' : model, spent }
}

function card(id: number, size: string, factMinutes: number, sessions: LedgerSession[], split: Partial<LedgerCard> = {}): LedgerCard {
  const planMs = size === 'S' ? 30 * MINUTE_MS : size === 'XS' ? 15 * MINUTE_MS : null
  const factMs = factMinutes * MINUTE_MS
  return { card: id, shape: `implement/construct/${size}/cheap/auto`, endedAt: NOW, planMs, factMs, sessions, workMs: 0, gatesMs: 0, reviewMs: 0, answerMs: 0, waitMs: 0, ciMs: 0, pipelineMs: 0, totalMs: factMs, ...split }
}

function busCard(id: number, line: string): BusCard {
  return { id, state: 'merged', stage: 'merged', lane: null, line, since: NOW, body: true, closed: true, closedAt: NOW } as BusCard
}

function factsOf(ledger: Ledger | undefined, cards: BusCard[] = []): BusFacts {
  return { at: NOW, pulse: NOW, slots: [], waits: [], cards, ...(ledger === undefined ? {} : { overhead: { cards: [], days: [], ledger } }) } as unknown as BusFacts
}

function full(): Ledger {
  return {
    day: '2026-12-02',
    through: 9,
    cards: [
      card(2623, 'S', 36, [session('answer', 'a1', 3_700_000), session('answer', 'a2', 0), session('review', 'r1', 570_000), session('launch', 'l1', 730_000)], { workMs: 12 * MINUTE_MS, waitMs: 10 * MINUTE_MS, ciMs: 6 * MINUTE_MS, reviewMs: 4 * MINUTE_MS, gatesMs: 3 * MINUTE_MS, answerMs: 1 * MINUTE_MS, pipelineMs: 24 * MINUTE_MS }),
      card(2607, 'XS', 10, [session('launch', 'l2', 900_000)], { workMs: 8 * MINUTE_MS, pipelineMs: 2 * MINUTE_MS, ciMs: 2 * MINUTE_MS }),
      card(2645, 'M', 96, [session('launch', 'l3', 1_830_000)], { workMs: 50 * MINUTE_MS, pipelineMs: 46 * MINUTE_MS, waitMs: 46 * MINUTE_MS }),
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
    day: '2026-12-02',
    through: 4,
    cards: [
      card(2701, 'S', 27, [session('launch', 'l1', 'UNREAD'), session('review', 'r1', 400_000)]),
      card(2702, 'S', 27, [session('launch', 'l2', 'UNREAD')]),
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
    expect(html).toContain('<i style="inset-inline-start:50%;inline-size:10%;--_b:var(--signal)"></i></span><span class="v"><b style="color:var(--signal)">+6m</b> (36m / 30m)</span>')
    expect(html).toContain('<span class="dv-track"></span><span class="v">no norm (96m)</span>')
    expect(html).toContain('main overrun: <b>S cards +20% avg</b>')
    const drill = drillOf(html)
    expect(drill).toContain('<details data-tree="ledger" open><summary><span class="oh-sub">DRILL DOWN · TOP CARDS BY EDDIES</span>')
    const branches = [...drill.matchAll(/<details data-tree="ledger-(\d+)"( open)?>/g)].map(match => [match[1], match[2] === ' open'])
    expect(branches).toEqual([['2623', true], ['2645', false], ['2607', false]])
    expect(drill).toContain('<span class="sl">delivered-card-close-route-tail</span>')
    expect(drill).toContain('<div class="rolerow"><b>answer</b><span>× 2</span>')
  })

  it('a day with no closed card renders no section, and the BUS panel carries no overhead tile', () => {
    const empty = { day: '2026-12-02', through: 0, cards: [], eddies: [{ role: 'window', sessions: 1, unread: 0, spent: 5 }] }
    expect(ledgerSection(factsOf(empty))).toBe('')
    expect(ledgerSection(factsOf(undefined))).toBe('')
    const panel = busPanel({ facts: factsOf(empty), freshMs: MINUTE_MS, snapshot: null, startCommand: 'pnpm bus:run' })
    expect(panel).not.toContain('class="oh bevel lg"')
    expect(panel).not.toContain('data-role="overhead"')
    const today = busPanel({ facts: factsOf(full()), freshMs: MINUTE_MS, snapshot: null, startCommand: 'pnpm bus:run' })
    expect(today.indexOf('class="bus-panel')).toBeLessThan(today.indexOf('class="oh bevel lg"'))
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
    const allUnread = { ...gaps(), cards: [card(2702, 'S', 27, [session('launch', 'l2', 'UNREAD')])], eddies: [{ role: 'launch', sessions: 1, unread: 1, spent: 'UNREAD' as const }] }
    const html = ledgerSection(factsOf(allUnread))
    expect(html).toContain('<span class="kchip" data-none>EDDIES [UNREAD <span class="d">/ no norm</span>]</span>')
    expect(html).toContain('<div class="donut empty">')
    expect(html).toContain('<b class="none">UNREAD</b>')
  })

  it('the services slot draws no OVERHEAD ICE tile', () => {
    const page = readFileSync(BOARD_PAGE, 'utf8')
    expect(page).not.toContain('overheadLines')
    expect(page).not.toContain('lineTile(\'overhead\'')
  })
})
