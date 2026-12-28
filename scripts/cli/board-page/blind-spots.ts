import type { ModuleDeclaration } from '../../core/layout/declarations.js'
import type { MutationRecord } from '../../core/quality/mutation-record.js'
import type { BoardPage } from '../board-page.js'
import type { BoardMutations } from './bus-port.js'
import type { DialogPart } from './sections.js'
import { mutationsRunAt } from '../../../src/commands/board/filler.js'
import { PLAIN_LORE } from '../../../src/ui/lore/index.js'
import { mutationIdOf } from '../../core/quality/mutation-record.js'
import { contourOfFile, UNKNOWN_CONTOUR } from './card-contour.js'
import { GAPS_FILTER, GAPS_ROW, GAPS_TABLE, GAPS_TEMPLATE_PREFIX, NONE, SETTLED_STAGES } from './constants.js'
import { filterId } from './live-cards.js'
import { cardReference } from './runs-html.js'
import { GAPS_FILE_PREFIX, sectionHash } from './sections.js'
import { escaped } from './session-card.js'

const WORDS = PLAIN_LORE.boardBlindSpots
const PACKED_ID = /\bM([0-9a-f]{64})\b/g
const HEADINGS = ['contour', 'open', 'pack', 'unchecked', 'closed'] as const

export const GAPS_NAMES = { table: GAPS_TABLE.table, row: GAPS_ROW, filePrefix: GAPS_FILE_PREFIX, templatePrefix: GAPS_TEMPLATE_PREFIX, failed: WORDS.failed }

interface Survivor {
  record: MutationRecord
  pack: number | null
}

export interface BlindSpotRow {
  contour: string
  open: Survivor[]
  unchecked: MutationRecord[]
  closed: number
}

type Place = Pick<MutationRecord, 'module' | 'file'>
type PageOfRecords = Pick<BoardPage, 'facts' | 'details' | 'modules'>

function contourOf({ module, file }: Place, modules: readonly ModuleDeclaration[]): string {
  return module ?? contourOfFile(file, modules) ?? UNKNOWN_CONTOUR
}

function packsById({ facts, details }: PageOfRecords): ReadonlyMap<string, number> {
  const open = facts.cards.filter(card => !card.closed && !SETTLED_STAGES.includes(card.stage))
  return new Map(open.flatMap(({ id: card }) => [...(details.get(card)?.contract?.prose ?? '').matchAll(PACKED_ID)].map(([, id]) => [id!, card] as const)))
}

export function blindSpotRows(mutations: BoardMutations, page: PageOfRecords): BlindSpotRow[] {
  const rows = new Map<string, BlindSpotRow>()
  const rowOf = (place: Place): BlindSpotRow => {
    const contour = contourOf(place, page.modules ?? [])
    const row = rows.get(contour) ?? { contour, open: [], unchecked: [], closed: 0 }
    rows.set(contour, row)
    return row
  }
  const records = mutations.openRecords()
  const packs = records.length === 0 ? null : packsById(page)
  for (const record of records)
    rowOf(record).open.push({ record, pack: packs?.get(mutationIdOf(record)) ?? null })
  for (const record of mutations.uncheckedRecords())
    rowOf(record).unchecked.push(record)
  for (const count of mutations.closedCounts())
    rowOf(count).closed += count.closed
  return [...rows.values()].sort((left, right) => right.open.length - left.open.length || (left.contour < right.contour ? -1 : 1))
}

export function pageMutations(mutations: BoardMutations, root: string): Pick<BoardPage, 'mutations' | 'mutationsRun'> {
  return { mutations, mutationsRun: mutationsRunAt(root) }
}

function rowsOf(page: BoardPage): BlindSpotRow[] {
  return page.mutations === undefined ? [] : blindSpotRows(page.mutations, page)
}

function hasRecords({ open, unchecked }: BlindSpotRow): boolean {
  return open.length + unchecked.length > 0
}

function packsOf({ open }: BlindSpotRow): string {
  const packs = [...new Set(open.flatMap(({ pack }) => pack === null ? [] : [pack]))].sort((left, right) => left - right)
  return packs.length === 0 ? NONE : packs.map(card => `#${card}`).join(', ')
}

function cell(column: typeof HEADINGS[number], value: string, html = escaped(value)): string {
  return `<td data-col="${column}" data-value="${escaped(value)}">${html}</td>`
}

function rowHtml(row: BlindSpotRow): string {
  const name = escaped(row.contour)
  const cells = [
    cell('contour', row.contour, hasRecords(row) ? `<button type="button" class="gaps-fold" data-gaps-fold aria-expanded="false">${name}</button>` : name),
    cell('open', String(row.open.length)),
    cell('pack', packsOf(row)),
    cell('unchecked', String(row.unchecked.length)),
    cell('closed', String(row.closed)),
  ]
  return `<tr ${GAPS_ROW}="${sectionHash(row.contour)}">${cells.join('')}<td data-col="records"></td></tr>`
}

export function blindSpotsSlot(page: BoardPage): string {
  const rows = rowsOf(page)
  const off = page.mutationsRun === 'off' ? `<p class="gaps-none">${escaped(PLAIN_LORE.boardMutationsOff)}</p>` : ''
  if (rows.length === 0)
    return off || `<p class="gaps-none">${WORDS.none}</p>`
  const headings = HEADINGS.map(key => `<th scope="col" data-col="${key}"><button type="button" class="sort" data-sort="${key}">${WORDS.columns[key]}</button></th>`)
  return `${off}<table id="${GAPS_TABLE.table}"><thead><tr>${headings.join('')}</tr></thead><tbody>${rows.map(rowHtml).join('')}</tbody></table>`
}

function recordItem({ file, line, source, replacement, card }: MutationRecord, becomes: string, standing: string, page: BoardPage): string {
  const next = replacement === '' ? `<span>${WORDS.removed}</span>` : `<code>${escaped(replacement)}</code>`
  return `<li><span class="place">${escaped(file)}:${line}</span><code>${escaped(source)}</code><span>${becomes}</span> ${next}<div>${WORDS.from(cardReference(card, page))} · ${standing}</div></li>`
}

function recordGroup(kind: 'open' | 'unchecked', title: string, items: string[]): string {
  return items.length === 0 ? '' : `<p class="gaps-group">${title}</p><ul class="gaps-list" data-gaps-group="${kind}">${items.join('')}</ul>`
}

function recordsHtml({ open, unchecked }: BlindSpotRow, page: BoardPage): string {
  return [
    recordGroup('open', WORDS.survivors, open.map(({ record, pack }) => recordItem(record, WORDS.replacement, WORDS.pack(pack === null ? null : cardReference(pack, page)), page))),
    recordGroup('unchecked', WORDS.unchecked, unchecked.map(record => recordItem(record, WORDS.change, escaped(WORDS.reason(record.reason ?? NONE)), page))),
  ].join('')
}

export function blindSpotParts(page: BoardPage): DialogPart[] {
  return rowsOf(page).filter(hasRecords).map(row => [sectionHash(row.contour), recordsHtml(row, page)])
}

export function blindSpotTemplate([name, html]: DialogPart): string {
  return `<template id="${GAPS_TEMPLATE_PREFIX}${name}">${html}</template>`
}

export function blindSpotsChip(): string {
  return `<a class="chip" href="#${filterId(GAPS_FILTER)}" title="${PLAIN_LORE.boardTabBlindSpotsHint}">${PLAIN_LORE.boardTabBlindSpots}</a>`
}

export function blindSpotsFind(): string {
  return `<input type="search" class="find" id="${GAPS_TABLE.find}" placeholder="${WORDS.find}" aria-label="${WORDS.find}" autocomplete="off" spellcheck="false">`
}
