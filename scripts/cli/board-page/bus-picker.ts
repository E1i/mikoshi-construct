import type { BusGlancer, MachineBus } from '../../core/layout/bus-path.js'
import os from 'node:os'
import { REPO_PARAMETER } from '../../../src/commands/board/server.js'
import { BANNER, BUS_PICKER_MARK, LORE, PLAIN_LORE } from '../../../src/ui/lore/index.js'
import { busFolderOf, busIdOfPath, machineBuses } from '../../core/layout/bus-path.js'
import { escaped } from './session-card.js'

export const BUS_LIST_ID = 'bus-list'
export const BUS_PICKER_ATTRIBUTES = { open: 'data-bus-open', row: 'data-bus' }

export interface BusChoice {
  current: string
  rows: readonly Pick<MachineBus, 'id' | 'label' | 'waits'>[]
  folderKnown: boolean
}

export function busChoiceOf(busPath: string, waits: number, nowMs: number, glance: BusGlancer, home: string = os.homedir()): BusChoice | undefined {
  const current = busIdOfPath(home, busPath)
  if (current === null)
    return undefined
  return { current, rows: machineBuses(home, glance, nowMs, { id: current, waits }), folderKnown: busFolderOf(home, current) !== null }
}

function busRow(row: BusChoice['rows'][number], current: boolean): string {
  const words = PLAIN_LORE.boardBusPicker
  return `<span class="bus-row" role="radio" ${BUS_PICKER_ATTRIBUTES.row}="${escaped(row.id)}" aria-checked="${current}" tabindex="${current ? 0 : -1}"><span class="bus-mark" aria-hidden="true">${words.mark(current)}</span><span class="bus-name">${escaped(row.label)}</span><span class="bus-waits"${row.waits > 0 ? ' data-waiting' : ''}>${escaped(words.waits(row.waits))}</span></span>`
}

function busTree(choice: BusChoice): string {
  const rows = choice.rows.map(row => busRow(row, row.id === choice.current)).join('')
  return `<span class="bus-tree dtree" id="${BUS_LIST_ID}" hidden><span class="daemon-rows" role="radiogroup" aria-label="${escaped(PLAIN_LORE.boardBusPicker.title)}">${rows}</span></span>`
}

export function subtitleSlot(version: string, choice: BusChoice | undefined): string {
  const words = PLAIN_LORE.boardBusPicker
  const label = choice?.rows.find(row => row.id === choice.current)?.label ?? choice?.current ?? ''
  const folder = choice?.folderKnown === false ? `<span class="bus-folder">${escaped(words.folderUnknown(label))}</span>` : ''
  if (choice === undefined || choice.rows.length <= 1)
    return `${escaped(LORE.subtitle(version))}${folder}`
  const button = `<button type="button" class="bus-open" ${BUS_PICKER_ATTRIBUTES.open} data-folded="${escaped(BUS_PICKER_MARK)}" data-unfolded="${escaped(words.unfolded)}" title="${escaped(words.title)}" aria-expanded="false" aria-controls="${BUS_LIST_ID}">${escaped(BUS_PICKER_MARK)}</button>`
  return `${escaped(LORE.subtitle(version, true)).replace(escaped(BUS_PICKER_MARK), button)}${busTree(choice)}${folder}`
}

export interface HeaderSlots {
  kv: string
  goal: string
  waits: string
  subtitle: string
}

export function headerPanel(version: string, slots: HeaderSlots, slotPrefix: string): string {
  return [
    '<header class="panel bevel">',
    `<div class="banner-wrap"><pre class="banner" aria-label="MIKOSHI">${escaped(BANNER.replace(/^\n/, ''))}</pre>`,
    `<p class="subtitle" id="${slotPrefix}subtitle">${slots.subtitle === '' ? escaped(LORE.subtitle(version)) : slots.subtitle}</p></div>`,
    `<div class="head-side"><p class="board-title">construct <span>board</span></p><p class="kv" id="${slotPrefix}kv">${slots.kv}</p></div>`,
    `<div class="goal" id="${slotPrefix}goal">${slots.goal}</div>`,
    '</header>',
    `<div class="waits" id="${slotPrefix}waits">${slots.waits}</div>`,
  ].join('\n')
}

export const BUS_PICKER_SCRIPT = String.raw`;(() => {
  const OPEN = '[${BUS_PICKER_ATTRIBUTES.open}]'
  const ROW = '[${BUS_PICKER_ATTRIBUTES.row}]'
  const STEPS = { ArrowDown: 1, ArrowRight: 1, ArrowUp: -1, ArrowLeft: -1 }
  let unfolded = false
  const opener = () => document.querySelector(OPEN)
  const tree = () => document.getElementById('${BUS_LIST_ID}')
  const rows = () => Array.from(tree().querySelectorAll(ROW))
  const within = (event, selector) => (event.target.closest && event.target.closest(selector)) || null
  const stamp = () => {
    const open = opener()
    const list = tree()
    if (!open || !list)
      return
    const mark = unfolded ? open.dataset.unfolded : open.dataset.folded
    if (open.textContent !== mark)
      open.textContent = mark
    if (open.getAttribute('aria-expanded') !== String(unfolded))
      open.setAttribute('aria-expanded', String(unfolded))
    if (list.hidden === unfolded)
      list.hidden = !unfolded
  }
  const turn = (next) => {
    unfolded = next
    stamp()
    const target = next ? rows().find(row => row.getAttribute('aria-checked') === 'true') || rows()[0] : opener()
    if (target)
      target.focus()
  }
  const choose = (row) => {
    turn(false)
    if (row.getAttribute('aria-checked') === 'true')
      return
    const query = new URLSearchParams(location.search)
    query.set('${REPO_PARAMETER}', row.getAttribute('${BUS_PICKER_ATTRIBUTES.row}'))
    location.search = '?' + query
  }
  const step = (row, by) => {
    const all = rows()
    const next = all[(all.indexOf(row) + by + all.length) % all.length]
    all.forEach(each => each.setAttribute('tabindex', each === next ? '0' : '-1'))
    next.focus()
  }
  document.addEventListener('click', (event) => {
    const row = within(event, ROW)
    if (row)
      choose(row)
    else if (within(event, OPEN))
      turn(!unfolded)
  })
  document.addEventListener('keydown', (event) => {
    if (!unfolded || event.metaKey || event.ctrlKey || event.altKey)
      return
    const row = within(event, ROW)
    if (event.key === 'Escape' && (row || within(event, OPEN)))
      turn(false)
    else if (row && (event.key === 'Enter' || event.key === ' '))
      choose(row)
    else if (row && Object.hasOwn(STEPS, event.key))
      step(row, STEPS[event.key])
    else
      return
    event.preventDefault()
  })
  if (window.MutationObserver)
    document.querySelectorAll('.subtitle').forEach(slot => new MutationObserver(stamp).observe(slot, { subtree: true, childList: true, characterData: true, attributes: true }))
})()`
