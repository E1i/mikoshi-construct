import { readFileSync } from 'node:fs'
import path from 'node:path'
import { PLAIN_LORE } from '../../../src/ui/lore/index.js'

export const MERGED_SHOWN_HOURS = 24
export const BOARD_HISTORY_FILE = 'board-history.html'
export const LIVE_FILTER = 'live'
export const FILTER_ATTRIBUTE = 'data-filter'
export const UI_VERSION_FILE = path.join(import.meta.dirname, 'ui-version.json')
export const CAPPED_CLASS = 'capped'
const HOUR_MS = 3_600_000
const NO_REASON = 'the hold names no reason'
const REFERENCE_SEPARATOR = /[\s,]+/

export interface UiVersionPin {
  version: number
  hash: string
}

export function readUiVersionPin(file: string = UI_VERSION_FILE): UiVersionPin {
  return JSON.parse(readFileSync(file, 'utf8')) as UiVersionPin
}

export const BOARD_UI_VERSION = `v${readUiVersionPin().version}`

export function uiReading(): string {
  return `<span>${PLAIN_LORE.boardHeaderReadings.ui} <b>${BOARD_UI_VERSION}</b></span>`
}

type WaitsTabName = 'you' | 'miko' | 'warn'
export const WAITS_FOLD = 'fold'
export const WAITS_RADIO_NAME = 'waits-tab'

export interface WaitsTab {
  tab: WaitsTabName
  label: string
  items: readonly string[]
}

function waitsRadioId(tab: string): string {
  return `${WAITS_RADIO_NAME}-${tab}`
}

function waitsRadio(tab: string, className: string, checked: boolean): string {
  return `<input class="vh ${className}" id="${waitsRadioId(tab)}" type="radio" name="${WAITS_RADIO_NAME}" data-waits-tab="${tab}"${checked ? ' checked' : ''}>`
}

function waitsTabLabel(target: string, role: string, { label, items }: WaitsTab): string {
  return `<label for="${waitsRadioId(target)}" class="${role}"><span class="l">${label}<span class="n">${items.length}</span></span></label>`
}

function waitsTabHead(tab: WaitsTab, checked: boolean): string {
  return `<span class="wtab" data-tab="${tab.tab}">${waitsRadio(tab.tab, `wtab-${tab.tab}`, checked)}${waitsTabLabel(tab.tab, 'to-open', tab)}${waitsTabLabel(WAITS_FOLD, 'to-fold', tab)}</span>`
}

export function waitsBlock(tabs: readonly WaitsTab[]): string {
  const shown = tabs.filter(tab => tab.items.length > 0)
  if (shown.length === 0)
    return ''
  const heads = shown.map((tab, at) => waitsTabHead(tab, at === 0)).join('')
  const panes = shown.map(tab => `<div class="wpane" data-tab="${tab.tab}">${tab.items.join('')}</div>`).join('')
  return `<section class="waits-block bevel wA" aria-label="Waits"><div class="wtabs">${heads}${waitsRadio(WAITS_FOLD, 'wfold-r', false)}</div>${panes}</section>`
}

export function cappedCell(inner: string): string {
  return `<td><span class="${CAPPED_CLASS}">${inner}</span></td>`
}

export function cappedReferences(escapedText: string): string {
  return cappedCell(escapedText.split(REFERENCE_SEPARATOR).filter(part => part !== '').map(part => `<span>${part}</span>`).join(''))
}

interface ShownCard {
  id: number
  stage: string
  since: string | null
  closed: boolean
  closedAt: string | null
  parent?: { card: number }
}

function mergedWithin(card: ShownCard, at: string): boolean {
  const mergedAt = card.closedAt ?? card.since
  const age = mergedAt === null ? Number.NaN : Date.parse(at) - Date.parse(mergedAt)
  return !Number.isNaN(age) && age <= MERGED_SHOWN_HOURS * HOUR_MS
}

function onThePage(card: ShownCard, at: string): boolean {
  if (card.stage === 'merged')
    return mergedWithin(card, at)
  return card.stage !== 'dropped' && !card.closed
}

export function liveCardsOf<Card extends ShownCard>(cards: readonly Card[], at: string): Card[] {
  const shown = new Set(cards.filter(card => onThePage(card, at)).map(card => card.id))
  const openTasks = new Set(cards.flatMap(card => shown.has(card.id) && card.parent !== undefined ? [card.parent.card] : []))
  return cards.filter(card => shown.has(card.id) || (card.parent !== undefined && openTasks.has(card.parent.card)))
}

export interface HoldEvent {
  id: number
  card: number | null
  fields: { readonly reason?: unknown, readonly takeover?: unknown }
}

type HoldLayer = 'owner' | 'takeover'

function latestLayer(layers: Map<HoldLayer, { id: number, reason: string }>): HoldLayer | null {
  const [owner, takeover] = [layers.get('owner'), layers.get('takeover')]
  if (owner === undefined)
    return takeover === undefined ? null : 'takeover'
  return takeover === undefined || owner.id > takeover.id ? 'owner' : 'takeover'
}

export function ownerHolds(held: readonly HoldEvent[], released: readonly HoldEvent[], stoppedOutside: ReadonlyMap<number, string> = new Map()): Map<number, string> {
  const releases = new Set(released.map(event => event.id))
  const cards = new Map<number, Map<HoldLayer, { id: number, reason: string }>>()
  for (const event of [...held, ...released].sort((a, b) => a.id - b.id)) {
    if (event.card === null)
      continue
    const layers = cards.get(event.card) ?? new Map<HoldLayer, { id: number, reason: string }>()
    cards.set(event.card, layers)
    const latest = latestLayer(layers)
    if (releases.has(event.id)) {
      if (latest !== null)
        layers.delete(latest)
      continue
    }
    const layer: HoldLayer = event.fields.takeover == null ? 'owner' : 'takeover'
    const reason = typeof event.fields.reason === 'string' && event.fields.reason !== '' ? event.fields.reason : stoppedOutside.get(event.card) ?? NO_REASON
    layers.set(layer, { id: layers.get(layer)?.id ?? event.id, reason })
  }
  return new Map([...cards].flatMap(([card, layers]) => latestLayer(layers) === 'owner' ? [[card, layers.get('owner')!.reason] as const] : []))
}

export function filterId(filter: string): string {
  return `show-${filter.replace(/\W/g, '_')}`
}

export function filterRule(filter: string): string {
  const id = filterId(filter)
  const shown = filter === LIVE_FILTER ? '[data-live]' : `[data-stage="${filter.replace(/["\\<>]/g, '')}"]`
  return `.backlog[${FILTER_ATTRIBUTE}="${id}"] { & tr[data-card]:not(${shown}), & tbody:not(:has(tr${shown})) { display: none; } & .chip[href="#${id}"] { --_bg: var(--wire); --_fg: var(--void); --_bd: var(--wire); } }`
}
