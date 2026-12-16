import type { BusGlancer, MachineBus } from '../../core/bus-path.js'
import os from 'node:os'
import { REPO_PARAMETER } from '../../../src/commands/board/server.js'
import { BANNER, BUS_PICKER_MARK, LORE, PLAIN_LORE } from '../../../src/ui/lore/index.js'
import { busFolderOf, busIdOfPath, machineBuses } from '../../core/bus-path.js'
import { escaped } from './session-card.js'

export const BUS_LIST_ID = 'bus-list'
export const BUS_PICKER_ATTRIBUTES = { open: 'data-bus-open', list: 'data-bus-list' }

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

function busOptions(choice: BusChoice): string {
  return choice.rows.map(row => `<option value="${escaped(row.id)}"${row.waits > 0 ? ' class="bus-waits"' : ''}${row.id === choice.current ? ' selected' : ''}>${escaped(PLAIN_LORE.boardBusPicker.row(row.label, row.waits, row.id === choice.current))}</option>`).join('')
}

export function subtitleSlot(version: string, choice: BusChoice | undefined): string {
  const words = PLAIN_LORE.boardBusPicker
  const label = choice?.rows.find(row => row.id === choice.current)?.label ?? choice?.current ?? ''
  const folder = choice?.folderKnown === false ? `<span class="bus-folder">${escaped(words.folderUnknown(label))}</span>` : ''
  if (choice === undefined || choice.rows.length <= 1)
    return `${escaped(LORE.subtitle(version))}${folder}`
  const button = `<button type="button" class="bus-open" ${BUS_PICKER_ATTRIBUTES.open} title="${escaped(words.title)}" aria-controls="${BUS_LIST_ID}">${escaped(BUS_PICKER_MARK)}</button>`
  const list = `<select class="bus-list" id="${BUS_LIST_ID}" ${BUS_PICKER_ATTRIBUTES.list} size="${choice.rows.length}" aria-label="${escaped(words.title)}" hidden>${busOptions(choice)}</select>`
  return `${escaped(LORE.subtitle(version, true)).replace(escaped(BUS_PICKER_MARK), button)}${list}${folder}`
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
  document.addEventListener('click', (event) => {
    const open = event.target.closest && event.target.closest('[${BUS_PICKER_ATTRIBUTES.open}]')
    const list = open && document.getElementById(open.getAttribute('aria-controls'))
    if (!list)
      return
    list.hidden = !list.hidden
    if (!list.hidden)
      list.focus()
  })
  document.addEventListener('change', (event) => {
    const list = event.target.closest && event.target.closest('[${BUS_PICKER_ATTRIBUTES.list}]')
    if (!list || !list.value)
      return
    const query = new URLSearchParams(location.search)
    query.set('${REPO_PARAMETER}', list.value)
    location.search = '?' + query
  })
})()`
