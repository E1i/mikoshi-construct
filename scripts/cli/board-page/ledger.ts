import type { Ledger, LedgerCard, LedgerEddies, LedgerSession, OverheadSplit } from '../../../src/commands/board/ledger-reading.js'
import { SIZES } from '../../../src/card/grammar.js'
import { median } from '../../../src/commands/cost/sample.js'
import { PLAIN_LORE } from '../../../src/ui/lore/index.js'
import { compact, escaped } from './session-card.js'

interface CardLine {
  id: number
  line: string | null
}

export interface LedgerFacts {
  overhead?: { ledger?: Ledger }
  cards: readonly CardLine[]
}

interface Slice {
  colour: string
  value: number
}

interface TimePart {
  key: keyof OverheadSplit
  word: keyof typeof WORDS.parts
  colour: string
}

const WORDS = PLAIN_LORE.boardLedger
const PIPELINE_OVER_WORK = 2
const MINUTE_MS = 60_000
const HOUR_MINUTES = 60
const FULL_TURN = 360
const SLICE_GAP_DEG = 1.2
const HALF_TRACK = 50
const PERCENT = 100
const TOP_CARDS = 5
const SHAPE_SEPARATOR = '/'
const CARD_SLUG = /^\D*#\d+\s*(\S*)/
const DIM_WIRE = 'oklch(from var(--wire) calc(l - 0.3) calc(c * 0.5) h)'
const OFF = 'var(--off)'
const PANEL = 'var(--panel)'
const NONE = '—'
const TIME_PARTS: readonly TimePart[] = [
  { key: 'workMs', word: 'work', colour: 'var(--ok)' },
  { key: 'waitMs', word: 'wait', colour: 'var(--amber)' },
  { key: 'ciMs', word: 'ci', colour: 'var(--dim)' },
  { key: 'reviewMs', word: 'review', colour: DIM_WIRE },
  { key: 'gatesMs', word: 'gates', colour: 'var(--wire)' },
  { key: 'answerMs', word: 'answer', colour: 'var(--signal)' },
]
const ROLE_COLOURS: ReadonlyMap<string, string> = new Map([['launch', 'var(--wire)'], ['answer', 'var(--signal)'], ['review', DIM_WIRE], ['window', 'var(--hijack)']])

function roleColour(role: string): string {
  return ROLE_COLOURS.get(role) ?? 'var(--dim)'
}

function minutes(ms: number): number {
  return Math.round(ms / MINUTE_MS)
}

function clock(ms: number): string {
  const total = minutes(ms)
  const hours = Math.floor(total / HOUR_MINUTES)
  return hours === 0 ? `${total}m` : `${hours}h ${total % HOUR_MINUTES}m`
}

function share(part: number, whole: number): number {
  return Math.round(part / whole * PERCENT)
}

function read(spent: LedgerSession['spent']): number | null {
  return typeof spent === 'number' ? spent : null
}

function sum(values: readonly number[]): number {
  return values.reduce((total, value) => total + value, 0)
}

function spentOf(sessions: readonly LedgerSession[]): number | null {
  const known = sessions.flatMap(session => read(session.spent) ?? [])
  return known.length === 0 ? null : sum(known)
}

function deg(value: number): string {
  return `${value.toFixed(1)}deg`
}

function conic(slices: readonly Slice[]): string {
  const total = sum(slices.map(slice => slice.value))
  const ends = slices.map((_, index) => sum(slices.slice(0, index + 1).map(slice => slice.value)) / total * FULL_TURN)
  return `conic-gradient(${slices.map((slice, index) => {
    const start = index === 0 ? 0 : ends[index - 1]!
    const end = ends[index]!
    return `${slice.colour} ${deg(start)} ${deg(end - SLICE_GAP_DEG)}, ${PANEL} ${deg(end - SLICE_GAP_DEG)} ${deg(end)}`
  }).join(', ')})`
}

function donut(slices: readonly Slice[], big: string, small: string, centre?: string): string {
  const live = slices.filter(slice => slice.value > 0)
  if (live.length === 0)
    return `<div class="donut empty"><span><b>${NONE}</b><small>${escaped(small)}</small></span></div>`
  const tint = centre === undefined ? '' : `;--_c:${centre}`
  return `<div class="donut" style="--_g:${conic(live)}${tint}"><span><b>${escaped(big)}</b><small>${escaped(small)}</small></span></div>`
}

function kvr(colour: string, label: string, value: string, tone = ''): string {
  return `<div class="kvr" style="--_k:${colour}"><span>${escaped(label)}</span><b${tone === '' ? '' : ` class="${tone}"`}>${escaped(value)}</b></div>`
}

function gapKvr(label: string, value: string): string {
  return `<div class="kvr none" style="--_k:${OFF}"><span>${escaped(label)}</span><b>${escaped(value)}</b></div>`
}

function legend(entries: readonly { colour: string, text: string }[]): string {
  return `<div class="dn-leg">${entries.map(entry => `<span style="--_k:${entry.colour}">${escaped(entry.text)}</span>`).join('')}</div>`
}

function cap(title: string, value: string): string {
  return `<div class="lg-cap"><span>${escaped(title)}</span>${value}</div>`
}

function column(...parts: string[]): string {
  return `<div class="lg-col">${parts.join('')}</div>`
}

function summedSplit(cards: readonly LedgerCard[]): OverheadSplit {
  const of = (key: keyof OverheadSplit): number => sum(cards.map(card => card[key]))
  return { workMs: of('workMs'), gatesMs: of('gatesMs'), reviewMs: of('reviewMs'), answerMs: of('answerMs'), waitMs: of('waitMs'), ciMs: of('ciMs'), pipelineMs: of('pipelineMs'), totalMs: of('totalMs') }
}

function partsMs(split: OverheadSplit): number {
  return sum(TIME_PARTS.map(part => split[part.key]))
}

function timeColumn(split: OverheadSplit): string {
  const head = cap(WORDS.timeCap, `<b>${clock(split.totalMs)}</b>`)
  const whole = partsMs(split)
  if (whole === 0) {
    const rows = `<div class="kv-rows">${kvr('var(--ok)', WORDS.cardTime, clock(split.totalMs))}${gapKvr(WORDS.workVsPipeline, WORDS.notOnBus)}</div>`
    return column(head, `<div class="dn-row">${donut([], NONE, WORDS.noSplit)}${rows}</div>`, legend([{ colour: OFF, text: WORDS.noSplitLine }]))
  }
  const slices = TIME_PARTS.map(part => ({ colour: part.colour, value: split[part.key] }))
  const allowed = PIPELINE_OVER_WORK * split.workMs
  const driver = TIME_PARTS.filter(part => part.key !== 'workMs').reduce((top, part) => split[part.key] > split[top.key] ? part : top)
  const rows = [
    kvr('var(--ok)', WORDS.cardWork, clock(split.workMs)),
    kvr('var(--wire)', WORDS.pipelineOverWork(PIPELINE_OVER_WORK), `${clock(split.pipelineMs)} / ${clock(allowed)}`, split.pipelineMs > allowed ? 'no' : 'ok'),
    split[driver.key] === 0 ? '' : kvr('var(--amber)', WORDS.topDriver, `${WORDS.parts[driver.word]} ${clock(split[driver.key])} · ${share(split[driver.key], whole)}%`, 'am'),
  ].join('')
  const shown = TIME_PARTS.filter(part => split[part.key] > 0).map(part => ({ colour: part.colour, text: `${WORDS.parts[part.word]} ${share(split[part.key], whole)}%` }))
  return column(head, `<div class="dn-row">${donut(slices, `${share(split.workMs, whole)}%`, WORDS.parts.work)}<div class="kv-rows">${rows}</div></div>`, legend(shown))
}

function eddiesColumn(ledger: Ledger): string {
  const known = ledger.eddies.flatMap(row => read(row.spent) === null ? [] : [{ role: row.role, spent: read(row.spent)! }])
  const total = sum(known.map(row => row.spent))
  const unread = sum(ledger.eddies.map(row => row.unread))
  const capValue = known.length === 0 ? `<b class="none">${unread === 0 ? NONE : WORDS.unread}</b>` : `<b>${compact(total)}${unread === 0 ? '' : ` ${escaped(WORDS.plusUnread(unread))}`}</b>`
  const slices = known.map(row => ({ colour: roleColour(row.role), value: row.spent }))
  const cardSessions = ledger.cards.flatMap(card => card.sessions)
  const cardSpent = spentOf(cardSessions)
  const top = known.reduce<{ role: string, spent: number } | null>((best, row) => best === null || row.spent > best.spent ? row : best, null)
  const rows = [
    cardSpent === null ? '' : kvr('var(--wire)', WORDS.perCard, compact(Math.round(cardSpent / ledger.cards.length))),
    unread === 0 ? '' : gapKvr(WORDS.unreadSessions, WORDS.unreadWhy(unread)),
    cardSessions.length === 0 ? gapKvr(WORDS.sessionsPerCard, WORDS.notOnBus) : kvr('var(--dim)', WORDS.sessionsPerCard, (cardSessions.length / ledger.cards.length).toFixed(1)),
    top === null || total === 0 ? '' : kvr('var(--signal)', WORDS.topSpender, `${top.role.toUpperCase()} ${compact(top.spent)} · ${share(top.spent, total)}%`, 'no'),
  ].join('')
  const entries = [...known.filter(row => row.spent > 0).map(row => ({ colour: roleColour(row.role), text: `${row.role.toUpperCase()} ${compact(row.spent)}` })), ...unread === 0 ? [] : [{ colour: OFF, text: `${WORDS.unread} ${unread}` }]]
  return column(cap(WORDS.eddiesCap, capValue), `<div class="dn-row">${donut(slices, compact(total), WORDS.eddies, 'var(--wire)')}<div class="kv-rows">${rows}</div></div>`, legend(entries))
}

function sizeOf(card: LedgerCard): string | null {
  return card.shape.split(SHAPE_SEPARATOR).find(part => (SIZES as readonly string[]).includes(part)) ?? null
}

interface SizeRow {
  size: string
  cards: number
  planMs: number | null
  withoutWaitMs: number
  factMs: number
  workMs: number
  waitMs: number
  idleMs: number
}

function idleMsOf(card: LedgerCard): number {
  return Math.max(0, card.factMs - card.workMs - card.waitMs)
}

function sizeRows(cards: readonly LedgerCard[]): SizeRow[] {
  return SIZES.flatMap((size) => {
    const sized = cards.filter(card => sizeOf(card) === size)
    if (sized.length === 0)
      return []
    const medianOf = (ms: (card: LedgerCard) => number): number => median(sized.map(ms))
    return [{
      size,
      cards: sized.length,
      planMs: sized[0]!.planMs,
      withoutWaitMs: medianOf(card => card.workMs + idleMsOf(card)),
      factMs: medianOf(card => card.factMs),
      workMs: medianOf(card => card.workMs),
      waitMs: medianOf(card => card.waitMs),
      idleMs: medianOf(idleMsOf),
    }]
  })
}

function signed(ms: number): string {
  const value = minutes(ms)
  return `${value > 0 ? '+' : value < 0 ? '-' : '±'}${Math.abs(value)}m`
}

function sizeParts(row: SizeRow): string {
  return legend([
    { colour: 'var(--wire)', text: WORDS.sizeParts.fact(clock(row.factMs)) },
    { colour: 'var(--ok)', text: WORDS.sizeParts.work(clock(row.workMs)) },
    { colour: 'var(--amber)', text: WORDS.sizeParts.ownerWait(clock(row.waitMs)) },
    { colour: 'var(--dim)', text: WORDS.sizeParts.idle(clock(row.idleMs)) },
  ])
}

function sizeRow(row: SizeRow): string {
  const size = `<span class="sz"><b>${row.size}</b> <span>${escaped(WORDS.sizeCount(row.cards))}</span></span>`
  if (row.planMs === null)
    return `<div class="dv-row">${size}<span class="dv-track"></span><span class="v">${escaped(WORDS.noNormFact(`${minutes(row.withoutWaitMs)}m`))}</span></div>${sizeParts(row)}`
  const over = row.withoutWaitMs > row.planMs
  const colour = over ? 'var(--signal)' : 'var(--ok)'
  const width = Math.min(HALF_TRACK, Math.round(Math.abs(row.withoutWaitMs - row.planMs) / row.planMs * HALF_TRACK))
  const bar = `<i style="${over ? 'inset-inline-start' : 'inset-inline-end'}:50%;inline-size:${width}%;--_b:${colour}"></i>`
  return `<div class="dv-row">${size}<span class="dv-track">${bar}</span><span class="v"><b style="color:${colour}">${signed(row.withoutWaitMs - row.planMs)}</b> (${minutes(row.withoutWaitMs)}m / ${minutes(row.planMs)}m)</span></div>${sizeParts(row)}`
}

function planNote(rows: readonly SizeRow[]): string {
  const overruns = rows.flatMap(row => row.planMs === null || row.withoutWaitMs <= row.planMs ? [] : [{ size: row.size, by: share(row.withoutWaitMs - row.planMs, row.planMs) }])
  const main = overruns.reduce<{ size: string, by: number } | null>((top, row) => top === null || row.by > top.by ? row : top, null)
  if (main !== null)
    return `<span>${escaped(WORDS.overrun)} <b>${escaped(WORDS.overrunBy(main.size, main.by))}</b></span>`
  const absent = SIZES.filter(size => !rows.some(row => row.size === size))
  return absent.length === 0 ? '<span></span>' : `<span>${escaped(WORDS.sizesAbsent(absent))}</span>`
}

function planColumn(cards: readonly LedgerCard[]): string {
  const rows = sizeRows(cards)
  return column(cap(WORDS.planCap, `<i>${escaped(WORDS.planAxis)}</i>`), `<div class="dv">${rows.map(sizeRow).join('')}</div>`, `<div class="dv-note">${planNote(rows)}<span>${escaped(WORDS.centre)}</span></div>`)
}

function spark(ratio: number, colour?: string): string {
  const tint = colour === undefined ? '' : `;background:${colour}`
  return `<span class="spark"><i style="inline-size:${Math.round(ratio * PERCENT)}%${tint}"></i></span>`
}

function spentCell(spent: number | null, bold: boolean): string {
  if (spent === null)
    return `<span class="num none">${WORDS.unread}</span>`
  return bold ? `<span class="num"><b>${compact(spent)}</b></span>` : `<span class="num">${compact(spent)}</span>`
}

function roleRows(card: LedgerCard, cardSpent: number | null): string {
  const roles = [...new Set(card.sessions.map(session => session.role))]
  return roles.map((role) => {
    const sessions = card.sessions.filter(session => session.role === role)
    const spent = spentOf(sessions)
    const ratio = spent === null || cardSpent === null || cardSpent === 0 ? 0 : spent / cardSpent
    return `<li><div class="rolerow"><b>${escaped(role)}</b><span>× ${sessions.length}</span>${spark(ratio, roleColour(role))}${spentCell(spent, true)}<span class="num none">${NONE}</span></div></li>`
  }).join('')
}

function slugOf(card: number, cards: readonly CardLine[]): string {
  const line = cards.find(each => each.id === card)?.line ?? null
  return line === null ? '' : CARD_SLUG.exec(line)?.[1] ?? ''
}

function cardBranch(card: LedgerCard, first: boolean, most: number, cards: readonly CardLine[]): string {
  const spent = spentOf(card.sessions)
  const summary = [
    `<span class="id">#${card.card}</span>`,
    `<span class="sz">${escaped(sizeOf(card) ?? NONE)}</span>`,
    `<span class="sz">${card.sessions.length}×</span>`,
    `<span class="sl">${escaped(slugOf(card.card, cards))}</span>`,
    spark(spent === null || most === 0 ? 0 : spent / most),
    spentCell(spent, false),
    `<span class="num d">${minutes(card.factMs)}m</span>`,
  ].join('')
  return `<li><details data-tree="ledger-${card.card}"${first ? ' open' : ''}><summary class="cardsum">${summary}</summary><ul>${roleRows(card, spent)}</ul></details></li>`
}

function drillDown(ledger: Ledger, cards: readonly CardLine[]): string {
  const ranked = [...ledger.cards].sort((a, b) => (spentOf(b.sessions) ?? -1) - (spentOf(a.sessions) ?? -1) || a.card - b.card).slice(0, TOP_CARDS)
  const most = spentOf(ranked[0]?.sessions ?? []) ?? 0
  const branches = ranked.map((card, index) => cardBranch(card, index === 0, most, cards)).join('')
  return `<div class="lg-drill mtree"><details data-tree="ledger" open><summary><span class="oh-sub">${escaped(WORDS.drill)}</span><span class="d">${escaped(WORDS.drillHint)}</span></summary><ul>${branches}</ul></details></div>`
}

function chip(word: string, value: string, norm: string, mark: string): string {
  return `<span class="kchip"${mark}>${word} [${escaped(value)} <span class="d">/ ${escaped(norm)}</span>]</span>`
}

function chips(split: OverheadSplit, eddies: readonly LedgerEddies[]): string {
  const ratio = split.workMs === 0 ? null : split.pipelineMs / split.workMs
  const timeMark = ratio === null ? ' data-none' : ratio > PIPELINE_OVER_WORK ? ' data-over' : ''
  const known = eddies.flatMap(row => read(row.spent) ?? [])
  const eddiesValue = known.length === 0 ? (eddies.length === 0 ? NONE : WORDS.unread) : compact(sum(known))
  return `<span class="chips">${chip(WORDS.time, ratio === null ? NONE : `${ratio.toFixed(1)}×`, WORDS.timeNorm(PIPELINE_OVER_WORK), timeMark)}${chip(WORDS.eddies, eddiesValue, WORDS.noNorm, known.length === 0 ? ' data-none' : ' data-c="wire"')}</span>`
}

export function ledgerSection(facts: LedgerFacts): string {
  const ledger = facts.overhead?.ledger
  if (ledger === undefined)
    return ''
  const split = summedSplit(ledger.cards)
  const sessions = sum(ledger.eddies.map(row => row.sessions))
  const meta = `<span class="m">${WORDS.today} · <b>${ledger.cards.length}</b> ${WORDS.cardsClosed} · <b>${sessions}</b> ${WORDS.sessions} · ${WORDS.planVsFact}</span>`
  const head = `<div class="lg-head"><span class="t">${WORDS.title}</span>${meta}${chips(split, ledger.eddies)}</div>`
  const columns = `<div class="lg-cols">${timeColumn(split)}${eddiesColumn(ledger)}${planColumn(ledger.cards)}</div>`
  return `<section class="oh bevel lg" role="region" aria-label="ledger">${head}${columns}${drillDown(ledger, facts.cards)}</section>`
}
