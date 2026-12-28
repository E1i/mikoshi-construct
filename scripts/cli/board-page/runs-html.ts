import type { WitnessField } from '../../../src/card/witness-fields.js'
import type { BusCard, BusMatrix } from '../../../src/commands/board/bus.js'
import type { CheckCatalog } from '../../ci/card-runs.js'
import type { LayerMap } from '../../core/quality/layer-map.js'
import type { WitnessRecordOnHead, WitnessTable } from '../../intake/witness-fields-backfill.js'
import type { BoardPage, CardDetail } from '../board-page.js'
import type { CardChain } from '../card-chain.js'
import { createHash } from 'node:crypto'
import path from 'node:path'
import { RUNS_PREFIX } from '../../../src/card/grammar.js'
import { fieldCommand } from '../../../src/card/witness-fields.js'
import { dependsOf } from '../../../src/commands/board/lane-chains.js'
import { isUnsettled } from '../../../src/commands/board/live-view.js'
import { counted } from '../../../src/commands/board/screens.js'
import { LORE } from '../../../src/ui/lore/index.js'
import { cardRunsOf } from '../../ci/card-runs.js'
import { pnpmCommand } from '../../core/command-registry/owner-commands.js'
import { statusLineOf } from '../../core/session/handoff-status.js'
import { narrowestMask } from '../../policy/touch-scope.js'
import { GREEN, RED, UNCHECKED } from '../../policy/witness-denial.js'
import { note } from './bus-panel.js'
import { CARD_PREFIX, CARD_REFERENCE, CODE_SPAN, COULD_NOT_CHECK_ON_HEAD, DIALOG_PREFIX, FIELD_COUNT, HANDOFF_LINE, LIST_ITEM, NEGATED_RUN, NONE, NOT_REACHED_ON_HEAD, NOT_RUN_ON_HEAD, PUNCH_DIGITS, WINDOW_PLAIN_TITLE, WITNESS_COLUMNS, WITNESS_ID_COLUMN } from './constants.js'
import { REASON_MARK } from './miko-panel.js'
import { escaped } from './session-card.js'

export interface RunsGroup { name: string, files: string[], derived: boolean }

export interface RunsReading {
  full: string | null
  groups: RunsGroup[]
  paths: string[]
}

export const LAYER_ENTRY = 'layer:'
export const TOUCHED_TESTS = 'touched tests'
const SETTLED_ON_HEAD: Readonly<Partial<Record<string, string>>> = { [GREEN]: GREEN, [UNCHECKED]: COULD_NOT_CHECK_ON_HEAD }
const GLOB_SUFFIX = '/**'
const DERIVED_READING = 'derived from touches'
const WHOLE_FOLDER = 'whole folder'
const ROOT_FOLDER = '.'

interface RunsLane {
  head: string
  names: string[]
}

function isMask(entry: string): boolean {
  return entry.endsWith(GLOB_SUFFIX)
}

function headsItsLane(entry: string): boolean {
  return isMask(entry) || entry.startsWith(LAYER_ENTRY)
}

function folderOf(file: string): string {
  const slash = file.lastIndexOf('/')
  return slash === -1 ? ROOT_FOLDER : file.slice(0, slash)
}

function runsLanesOf(entries: readonly string[]): RunsLane[] {
  const masks = entries.filter(isMask)
  const lanes = new Map<string, Set<string>>()
  for (const entry of entries) {
    const head = headsItsLane(entry) ? entry : narrowestMask(entry, masks) ?? folderOf(entry)
    const names = lanes.get(head) ?? new Set<string>()
    lanes.set(head, names)
    if (!headsItsLane(entry))
      names.add(entry.slice(entry.lastIndexOf('/') + 1))
  }
  return [...lanes].map(([head, names]) => ({ head, names: [...names] }))
}

function runsTags(names: readonly string[]): string {
  return names.map(name => `<span class="tag">${escaped(name)}</span>`).join(' ')
}

function runsLaneHtml({ head, names }: RunsLane): string {
  const mask = isMask(head)
  const name = mask && names.length === 0 ? `${head} · ${WHOLE_FOLDER}` : head
  const files = names.length === 0 ? '' : `<p>${runsTags(names)}</p>`
  return `<div class="runs-group" data-lane="${escaped(head)}"${mask ? ' data-glob' : ''}><p class="runs-name">${escaped(name)}</p>${files}</div>`
}

function runsLanesHtml(entries: readonly string[]): string {
  return runsLanesOf(entries).map(runsLaneHtml).join('')
}

function runsGroupHtml(group: RunsGroup): string {
  const name = group.name === TOUCHED_TESTS ? TOUCHED_TESTS : `layer ${group.name}`
  return `<div class="runs-group" data-group="${escaped(group.name)}"${group.derived ? ' data-derived' : ''}><p class="runs-name">${escaped(name)}${group.derived ? ` · ${DERIVED_READING}` : ''}</p>${runsLanesHtml(group.files)}</div>`
}

export function runsHtml(reading: RunsReading | null, marksNone: boolean): string {
  if (reading === null)
    return ''
  const full = reading.full === null ? '' : `<p class="runs-full">full run: ${escaped(reading.full)}</p>`
  const none = marksNone && reading.groups.length === 0 ? `<p>runs: ${NONE}</p>` : ''
  const paths = reading.paths.length === 0 ? none : `<p>runs:</p>${runsLanesHtml(reading.paths)}`
  return `${full}${reading.groups.map(runsGroupHtml).join('')}${paths}`
}

export function writtenEntries(named: readonly string[], masks: readonly string[]): string[] {
  return [...named, ...masks.map(mask => `${LAYER_ENTRY}${mask}`)]
}

function groupsOf(layers: readonly string[], tests: readonly string[], masks: readonly string[], catalog: CheckCatalog): RunsGroup[] {
  return layers.map(layer => ({ name: layer, files: tests.filter(test => catalog.testLayers.get(test)?.includes(layer)), derived: !masks.includes(layer) }))
}

export function runsReadingOf(touches: readonly string[], named: readonly string[], masks: readonly string[], catalog: CheckCatalog, map: LayerMap): RunsReading {
  const reading = cardRunsOf({ touches, runs: named, masks }, catalog, map)
  if ('full' in reading)
    return { full: reading.why, groups: [], paths: writtenEntries(named, masks) }
  const groups = groupsOf(reading.layers, reading.tests, masks, catalog)
  const shown = new Set([...groups.flatMap(group => group.files), ...reading.paths])
  const touched = reading.tests.filter(test => !shown.has(test))
  return { full: null, groups: touched.length === 0 ? groups : [...groups, { name: TOUCHED_TESTS, files: touched, derived: true }], paths: reading.paths }
}

export function opener(dialog: string): string {
  return ` data-open="${dialog}" tabindex="0" aria-haspopup="dialog"`
}

export function cardDialog(card: number): string {
  return `card-${card}`
}

export function cardReference(card: number, page: BoardPage): string {
  return page.details.has(card) ? `<button type="button" class="cid"${opener(cardDialog(card))}>#${card} ›</button>` : `#${card}`
}

function linked(text: string, page: BoardPage): string {
  return escaped(text).replace(CARD_REFERENCE, (_, card: string) => cardReference(Number(card), page)).replace(CODE_SPAN, '<code>$1</code>')
}

function relation(parts: string[], name: string): string {
  return parts.find(part => part.startsWith(`${name} `))?.slice(name.length + 1).trim() || NONE
}

export function cardFields(card: BusCard): string[] {
  const parts = (card.line ?? '').replace(CARD_PREFIX, '').split(' · ')
  const words = parts[0]!.split(' ').filter(word => !word.startsWith('#') && word !== '')
  const tagWord = words.find(word => word.startsWith('['))
  const tags = (tagWord ?? '').replace(/^\[|\]$/g, '').split('/')
  const fields = Array.from({ length: FIELD_COUNT }, (_, at) => tags[at] || NONE)
  return [words.find(word => word !== tagWord) ?? NONE, ...fields, relation(parts, 'depends'), relation(parts, 'blocks')]
}

type PunchValue = string | number | null | undefined | readonly string[]

function punchField(label: string, value: PunchValue, page: BoardPage, wide = false): string {
  const empty = value === null || value === undefined || value === '' || value === NONE || (Array.isArray(value) && value.length === 0)
  const shown = empty ? NONE : Array.isArray(value) ? value.map(item => `<span class="tag">${linked(item, page)}</span>`).join(' ') : linked(String(value), page)
  return `<div class="pf"${wide ? ' data-wide' : ''}><span class="pf-k">${escaped(label)}</span><span class="pf-v"${empty ? ' data-none' : ''}>${shown}</span></div>`
}

function holes(sha: string): string {
  return [...sha.slice(0, PUNCH_DIGITS)].flatMap(digit => Number.parseInt(digit, 16).toString(2).padStart(4, '0').split('')).map(bit => `<i${bit === '1' ? ' data-on' : ''}></i>`).join('')
}

function punch(label: string, sha: string, fields: string[]): string {
  return `<div class="punch"><span class="punch-label">${escaped(label)}</span><div class="punch-holes" aria-hidden="true">${holes(sha)}</div><div class="punch-grid">${fields.join('')}</div></div>`
}

function divider(name: string): string {
  return `<div class="divider">${name}</div>`
}

function paragraphs(text: string, page: BoardPage): string {
  return text.split(/\n\s*\n/).map(part => part.trim()).filter(part => part !== '').map(part => `<p>${linked(part, page)}</p>`).join('')
}

function listed(heading: string, items: readonly string[], page: BoardPage): string {
  return items.length === 0 ? '' : `<h3>${heading}</h3><ul>${items.map(item => `<li>${linked(item, page)}</li>`).join('')}</ul>`
}

function dialogHead(kind: string, id: string, name: string, state: string, idTitle = ''): string {
  return `<div class="drill-head"><span class="drill-kind">${kind}</span><span class="drill-id" id="drill-title"${idTitle}>${escaped(id)}</span><span class="drill-name">${escaped(name)}</span>${state}<form method="dialog"><button class="drill-close" value="close">esc · close</button></form></div>`
}

function cardPunch(card: BusCard, detail: CardDetail, page: BoardPage): string {
  const [slug, kind, contour, size, cardPath, gate, depends, blocks] = cardFields(card)
  const contract = detail.contract
  const narrow: [string, PunchValue][] = [['kind', kind], ['contour', contour], ['size', size], ['path', cardPath], ['gate', gate], ['milestone', contract?.milestone], ['decision', contract?.decision], ['who', contract?.who], ['priority', contract?.priority], ['risk', contract?.risk], ['continue', contract?.continue], ['depends', depends], ['blocks', blocks]]
  const wide: [string, PunchValue][] = [['branch', contract?.branch], ['card line', contract?.cardLine ?? card.line], ['touches', contract?.touches], ['creates', contract?.creates]]
  const tail: [string, PunchValue][] = [['seam', contract?.seam], ['slice', contract?.slice], ['text_sha', contract?.textSha], ['admission', contract?.admissionEventId], ['last heartbeat', contract?.lastHeartbeat?.ts]]
  const fields = [...narrow.map(([label, value]) => punchField(label, value, page)), ...wide.map(([label, value]) => punchField(label, value, page, true)), ...tail.map(([label, value]) => punchField(label, value, page))]
  return punch(`card · ${slug === NONE ? `#${card.id}` : slug}`, contract?.textSha ?? card.id.toString(16).padStart(PUNCH_DIGITS, '0'), fields)
}

function lastWitnessResult(field: WitnessField, record: WitnessRecordOnHead | null): string {
  if (record === null)
    return NOT_RUN_ON_HEAD
  const command = fieldCommand(field).replace(NEGATED_RUN, '')
  return SETTLED_ON_HEAD[record.verdict] ?? ([command, `! ${command}`].some(named => record.detail.includes(`\`${named}\``)) ? RED : NOT_REACHED_ON_HEAD)
}

function witnessRow(field: WitnessField, record: WitnessRecordOnHead | null, page: BoardPage): string {
  const expected = `${escaped(field.head)}/${escaped(field.base)} · last ${lastWitnessResult(field, record)}`
  return `<tr><th scope="row">${escaped(field.id)}</th><td><code>${escaped(field.run)}</code></td><td>${escaped(field.test ?? NONE)}</td><td>${expected}</td><td>${linked(field.proves, page)}</td></tr>`
}

function witnessTableHtml(table: WitnessTable, page: BoardPage): string {
  const head = WITNESS_COLUMNS.map(column => `<th scope="col">${column}</th>`).join('')
  const rows = table.witnesses.map(field => witnessRow(field, table.record, page)).join('')
  return `<h3>Witnesses</h3><div class="mx-wrap"><table class="mx" data-witnesses><thead><tr><th scope="col">${WITNESS_ID_COLUMN}</th>${head}</tr></thead><tbody>${rows}</tbody></table></div>`
}

function withoutRunsLine(prose: string): string {
  return prose.split('\n').filter(line => !line.trim().startsWith(RUNS_PREFIX)).join('\n')
}

function cardProse(detail: CardDetail, page: BoardPage): string {
  const contract = detail.contract
  if (contract === null)
    return note('The bus holds no admitted card text for this card.')
  const table = detail.witnessTable
  const witnesses = `${table === null ? listed('Witnesses', contract.witnesses, page) : witnessTableHtml(table, page)}${runsHtml(detail.runs, table !== null)}`
  return `<div class="prose">${paragraphs(withoutRunsLine(contract.prose), page)}${witnesses}${listed('Unclear', contract.unclear, page)}</div>`
}

function matrixRows(rows: [string, string][]): string {
  return `<div class="mx-wrap"><table class="mx"><tbody>${rows.map(([key, value]) => `<tr><th scope="row">${escaped(key)}</th><td>${escaped(value)}</td></tr>`).join('')}</tbody></table></div>`
}

function pullLink(pr: number, page: BoardPage): string {
  return page.repository === null ? `PR #${pr}` : `<a data-link href="${escaped(`${page.repository}/pull/${pr}`)}">PR #${pr} ›</a>`
}

function matrixHasData(matrix: BusMatrix): boolean {
  return matrix.killed + matrix.survived + matrix.notRun > 0 || matrix.full !== null
}

function cardMatrix(detail: CardDetail, page: BoardPage): string {
  const matrix: BusMatrix | undefined = page.facts.matrices.find(entry => entry.pr === detail.pr)
  if (matrix === undefined || !matrixHasData(matrix))
    return ''
  const contract = detail.contract
  const check = matrixRows([['pull request', `PR #${matrix.pr}`], ['head', matrix.head ?? NONE], ['killed', String(matrix.killed)], ['survived', String(matrix.survived)], ['not run', String(matrix.notRun)], ['full run', matrix.full ?? NONE]])
  const risk = matrixRows([['risk', contract?.risk ?? NONE], ['seam', contract?.seam.join(', ') || NONE], ['slice', contract?.slice.join(', ') || NONE]])
  return `${divider('matrix')}<div><p class="mx-title">check matrix · ${pullLink(matrix.pr, page)}</p>${check}</div><div><p class="mx-title">risk matrix</p>${risk}</div>`
}

function verdictText(verdict: unknown): string {
  return typeof verdict === 'string' ? verdict : JSON.stringify(verdict) ?? NONE
}

function chainEntries(chain: CardChain): [number, string][] {
  const entries: [number, string][] = chain.versions.map(event => [event, 'card text admitted'])
  if (chain.verdict !== null)
    entries.push([chain.verdict.event, `review recorded · ${verdictText(chain.verdict.verdict)}`])
  if (chain.proof !== null)
    entries.push([chain.proof, 'card verified'])
  return entries.sort((a, b) => a[0] - b[0])
}

function cardChainHtml(card: BusCard, detail: CardDetail): string {
  const command = `<code>${pnpmCommand('card', `${card.id} --chain`)}</code>`
  if (detail.chain === null)
    return note(`No chain: the bus holds no admitted text for this card (${command}).`)
  const entries = chainEntries(detail.chain).map(([event, what]) => `<li><span class="when">event ${event}</span><span class="dot"></span><span class="ev">${escaped(what)}</span></li>`)
  const decisions = detail.chain.decisions.length === 0 ? '' : note(`decisions named: ${escaped(detail.chain.decisions.join(', '))}`)
  return `<ol class="chain">${entries.join('')}</ol>${decisions}${note(`the same fact as ${command}`)}`
}

export function openDependents(cards: readonly BusCard[]): Map<number, string[]> {
  const dependents = new Map<number, string[]>()
  for (const card of cards.filter(isUnsettled)) {
    for (const needed of new Set(dependsOf(card))) {
      if (needed !== card.id)
        dependents.set(needed, [...dependents.get(needed) ?? [], `#${card.id}`])
    }
  }
  return dependents
}

function cardDropHtml(card: BusCard, page: BoardPage): string {
  if (!isUnsettled(card))
    return ''
  const words = LORE.boardCardDrop
  const field = `drop-reason-${card.id}`
  const dependents = openDependents(page.facts.cards).get(card.id) ?? []
  const behind = dependents.length === 0 ? '' : `<p data-drop-dependents>${escaped(words.dependents(dependents))}</p>`
  const data = `data-card-drop="${card.id}" data-drop-sending="${escaped(words.sending)}" data-drop-done="${escaped(words.dropped)}" data-drop-asked="${escaped(words.asked)}" data-drop-refused="${escaped(words.refused(REASON_MARK))}" data-drop-unreachable="${escaped(words.unreachable)}" data-drop-absent="${escaped(words.absent)}"`
  return `<form class="card-drop" ${data} hidden><label for="${field}">${escaped(words.label)}</label><textarea id="${field}" name="reason" rows="2" required></textarea>${behind}<button type="submit" name="send">${escaped(words.send(card.id))}</button><p data-drop-line role="status"></p></form>`
}

export function cardDialogHtml(card: BusCard, detail: CardDetail, page: BoardPage): string {
  const stage = escaped(card.stage)
  return [
    dialogHead('card', `#${card.id}`, cardFields(card)[0]!, `<span class="st" data-stage="${stage}">${stage}</span>`),
    '<div class="drill-body">',
    cardPunch(card, detail, page),
    divider('prose'),
    cardProse(detail, page),
    cardMatrix(detail, page),
    divider('chain'),
    cardChainHtml(card, detail),
    cardDropHtml(card, page),
    '</div>',
  ].join('')
}

interface HandoffParts {
  fields: [string, string[]][]
  prose: string[]
}

function handoffParts(text: string): HandoffParts {
  const parts: HandoffParts = { fields: [], prose: [] }
  let field: [string, string[]] | null = null
  for (const line of text.split(/\r?\n/)) {
    const labelled = HANDOFF_LINE.exec(line)
    if (labelled !== null) {
      field = [labelled[1]!, labelled[2] === undefined ? [] : [labelled[2]]]
      parts.fields.push(field)
    }
    else if (field !== null && LIST_ITEM.test(line)) {
      field[1].push(line.replace(LIST_ITEM, ''))
    }
    else if (line.trim() !== '') {
      field = null
      parts.prose.push(line.trim())
    }
  }
  return parts
}

function handoffHead(name: string, state: string): string {
  return dialogHead('handoff', LORE.boardWindowName, name, state, WINDOW_PLAIN_TITLE)
}

export function handoffDialogHtml(page: BoardPage): string {
  const name = path.basename(page.handoff.file)
  if (page.handoff.text === null)
    return `${handoffHead(name, '')}<div class="drill-body">${note(`No ${escaped(name)} to read.`)}</div>`
  const { fields, prose } = handoffParts(page.handoff.text)
  const status = statusLineOf(page.handoff.text)?.value
  const punchFields = fields.map(([label, values]) => punchField(label, values.length === 1 ? values[0] : values, page, values.length > 1))
  return [
    handoffHead(name, status === undefined ? '' : `<span class="st">${escaped(status)}</span>`),
    '<div class="drill-body">',
    punch(`handoff · ${name}`, createHash('sha256').update(page.handoff.text).digest('hex'), punchFields),
    divider('prose'),
    prose.length === 0 ? note(`${escaped(name)} carries no prose.`) : `<div class="prose">${prose.map(line => `<p>${linked(line, page)}</p>`).join('')}</div>`,
    '</div>',
  ].join('')
}

export function decisionsDialogHtml(page: BoardPage): string {
  const rows = (page.decisions.stale === null ? page.decisions.rows : []).map(decision => `<div><b>D-${decision.decisionId}</b><span>${linked(decision.text, page)}</span></div>`)
  return [
    dialogHead('decisions', 'in force', page.decisions.stale === null ? counted(rows.length, 'owner decision') : page.decisions.stale, ''),
    '<div class="drill-body">',
    page.decisions.stale !== null ? note(escaped(page.decisions.stale)) : rows.length === 0 ? note('The bus holds no owner decision in force.') : `<div class="dec">${rows.join('')}</div>`,
    '</div>',
  ].join('')
}

export function dialogTemplate(dialog: string, html: string): string {
  return `<template id="${DIALOG_PREFIX}${dialog}">${html}</template>`
}
