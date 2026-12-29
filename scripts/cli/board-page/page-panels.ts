import type { BusCard, BusFacts, CardsAtStage } from '../../../src/commands/board/bus.js'
import type { PlanProgress, ReleaseStage } from '../../../src/commands/board/goal.js'
import type { OwnerWait } from '../../../src/commands/board/index.js'
import type { CardStage } from '../../../src/commands/board/live-view.js'
import type { CardStanding } from '../../../src/commands/board/screens.js'
import type { BoardPage } from './page-model.js'
import { droppedLine, planLine } from '../../../src/commands/board/goal.js'
import { laneTree } from '../../../src/commands/board/lane-chains.js'
import { CARD_STAGES } from '../../../src/commands/board/live-view.js'
import { backlogCards, byStage, counted, inLiveView, isLive, isQueued, liftedByTheWindow, markedName, QUEUE_STAGE, standingLine, standingOf, tallyLine, taskGroupLine, taskGroups, taskTally } from '../../../src/commands/board/screens.js'
import { PLAIN_LORE } from '../../../src/ui/lore/index.js'
import { constructCommand } from '../../core/command-registry/owner-commands.js'
import { FRESH_MS } from '../../window/board.js'
import { blindSpotsChip, blindSpotsFind } from './blind-spots.js'
import { busFresh, pulseAgeMs, waitHtml } from './bus-panel.js'
import { cardContour } from './card-contour.js'
import { ALL_FILTER, BACKLOG, BACKLOG_FIND, BACKLOG_SAME, BACKLOG_SCROLL, BUS_LIVE, COLUMNS, DECISIONS_DIALOG, FACTORY_LIVE, FLOW_META, GAPS_FILTER, GAPS_SLOT, HANDOFF_DIALOG, NONE, OFFLINE_READING, OPEN_HINT, PULL_TITLE, PULSE_ELEMENT_ID, QUEUE_FILTER, QUEUE_SLOT, REFRESH_IN, SETTLED_STAGES, SLOT_PREFIX, WAIT_NEEDS } from './constants.js'
import { cappedCell, cappedReferences, filterId, filterRule, LIVE_FILTER, uiReading, waitsBlock } from './live-cards.js'
import { queueChip, queueTreeHtml } from './queue-tree.js'
import { cardDialog, cardFields, cardReference, opener } from './runs-html.js'
import { escaped, MINUTE_MS } from './session-card.js'

export interface BoardSlots {
  kv: string
  goal: string
  waits: string
  services: string
  queue: string
  flow: string
  backlog: string
  rows: string
  gaps: string
  status: string
  subtitle: string
}

export const PROGRESS_ORDER: readonly CardStage[] = ['merged', 'ready', 'answer/changes', 'review', 'in work', 'planned', 'stopped', 'dropped']
export const RELEASE_PROGRESS_ORDER: readonly ReleaseStage[] = ['delivered', 'review', 'in_progress', 'queued']

function liveAttribute(facts: BusFacts): string {
  return busFresh(facts, FRESH_MS) ? '' : ' data-stale'
}

function failureSpan(facts: BusFacts): string {
  return `<span class="fail"${facts.failure === null ? ' data-none' : ''}>last failure <b>${escaped(facts.failure ?? 'none')}</b></span>`
}

function shownStages(facts: BusFacts): CardsAtStage[] {
  const shown = backlogCards(facts.cards, facts.at, false)
  return CARD_STAGES.map(stage => ({ stage, cards: shown.filter(card => card.stage === stage).map(card => card.id) }))
}

function flowStages(facts: BusFacts, stages = shownStages(facts)): CardsAtStage[] {
  return PROGRESS_ORDER.flatMap(stage => stages.filter(entry => entry.stage === stage))
}

function swatch(stage: CardStage | ReleaseStage, count?: number): string {
  return `<i class="sw" data-stage="${escaped(stage)}"${count === undefined ? '' : ` style="--_n: ${count}" title="${escaped(stage)}: ${count}"`}></i>`
}

function legendRow(entry: CardsAtStage, page: BoardPage): string {
  const ids = SETTLED_STAGES.includes(entry.stage) || entry.cards.length === 0 ? '' : `<span class="ids">${entry.cards.map(card => cardReference(card, page)).join('')}</span>`
  return `<div class="stage"${entry.cards.length === 0 ? ' data-empty' : ''}>${swatch(entry.stage)}<span class="name">${escaped(entry.stage)}</span><span class="n">${entry.cards.length}</span>${ids}</div>`
}

function planBlock(plan: PlanProgress, backlog: number): string {
  const dropped = droppedLine(plan, PLAIN_LORE)
  const bar = `<div class="bar" role="img" aria-label="Release cards by stage">${RELEASE_PROGRESS_ORDER.filter(stage => plan.stages[stage] > 0).map(stage => swatch(stage, plan.stages[stage])).join('')}</div>`
  return `<div class="goal-top"><span class="goal-k">release</span><span class="goal-name">${escaped(planLine(plan, backlog))}</span></div>${bar}${dropped === null ? '' : `<div class="goal-dropped">${escaped(dropped)}</div>`}`
}

export function goalSlot(facts: BusFacts): string {
  const { goal } = facts
  return goal === null ? '' : goal.plans.map(plan => planBlock(plan, goal.backlog)).join('')
}

function waitItem(wait: OwnerWait, page: BoardPage): string {
  const inner = `<span class="kind">${WAIT_NEEDS[wait.need]}</span><span class="what">${waitHtml(wait)}</span>`
  return wait.card !== null && page.details.has(wait.card) ? `<button type="button" class="ask"${opener(cardDialog(wait.card))}>${inner}${OPEN_HINT}</button>` : `<span class="ask" data-static>${inner}</span>`
}

export function waitsSlot(page: BoardPage): string {
  const { waits, waitsStale } = page.facts
  return waitsBlock([
    { tab: 'you', label: 'waits for you', items: [...waitsStale === undefined ? [] : [`<button type="button" class="ask" data-pull title="${PULL_TITLE}">${escaped(waitsStale)}<span class="open-hint">re-read now ›</span></button>`], ...waits.filter(wait => !liftedByTheWindow(wait)).map(wait => waitItem(wait, page))] },
    { tab: 'miko', label: 'waits for Miko', items: waits.filter(liftedByTheWindow).map(wait => waitItem(wait, page)) },
    { tab: 'warn', label: 'warnings', items: page.warnings.map(warning => `<span class="warning" data-level="${warning.level}">${escaped(warning.text)}</span>`) },
  ])
}

export function flowSlot(page: BoardPage): string {
  const { facts } = page
  return [
    `<div class="panel-head"><h2 id="h-flow">${PLAIN_LORE.boardTabFlow}</h2><span class="meta">${FLOW_META}</span></div>`,
    '<div class="flow">',
    ...flowStages(facts).map(entry => legendRow(entry, page)),
    `<div class="flow-note"><span>review queue <b>${facts.reviewQueue}</b></span>${failureSpan(facts)}${facts.cardsStale === undefined ? '' : `<span data-static>${escaped(facts.cardsStale)}</span>`}</div>`,
    '</div>',
  ].join('\n')
}

function headingOf(column: string): string {
  return column === '' ? '<th scope="col"></th>' : `<th scope="col" data-col="${column}"><button type="button" class="sort" data-sort="${column}">${column}</button></th>`
}

function markedCell(column: string, value: string, cell: string): string {
  return `<td data-col="${column}" data-value="${escaped(value)}"${cell.slice('<td'.length)}`
}

function contourCell(card: BusCard, { details, modules = [] }: BoardPage): string {
  const contract = details.get(card.id)?.contract
  const { contour, others } = cardContour(contract?.touches ?? [], contract?.creates ?? [], modules)
  const [title, more] = others.length === 0 ? ['', ''] : [` title="${escaped(others.join(', '))}"`, ` <span class="more">+${others.length}</span>`]
  return markedCell('contour', contour, `<td${title}><button type="button" class="contour" data-keep="${escaped(contour)}" aria-pressed="false">${escaped(contour)}</button>${more}</td>`)
}

function fieldCell(column: string, field: string): string {
  return markedCell(column, field, column === 'depends' ? cappedReferences(escaped(field)) : `<td${column === 'slug' ? ' class="slug"' : ''}>${escaped(field)}</td>`)
}

function cardRowOf(page: BoardPage, standing: CardStanding): (card: BusCard) => string {
  const { facts } = page
  return (card) => {
    const id = markedCell('card', `#${card.id}`, `<td class="id">${escaped(markedName(`#${card.id}`, card))}</td>`)
    const cells = cardFields(card).map((field, at) => [COLUMNS[at + 1]!, field] as const).map(([column, field]) => column === 'contour' ? contourCell(card, page) : fieldCell(column, field)).join('')
    const [stage, why] = [escaped(card.stage), standingLine(card, facts, standing, PLAIN_LORE)]
    return `<tr data-card="${card.id}" data-stage="${stage}"${inLiveView(card, standing) ? ' data-live' : ''}${opener(cardDialog(card.id))}>${id}${cells}${markedCell('state', card.stage, cappedCell(`<span class="st" data-stage="${stage}">${stage}</span>${why === null ? '' : `<span class="why">${escaped(why)}</span>`}`))}<td>${OPEN_HINT}</td></tr>`
  }
}

function wholeCardsBody(cards: BusCard[], cardRow: (card: BusCard) => string, [queue, rest] = [cards.filter(isQueued), cards.filter(card => !isQueued(card))]): string[] {
  const queueBody = `<tbody class="task-group" data-task="${QUEUE_STAGE}" data-collapsed><tr class="task"><th colspan="11" scope="rowgroup"><button type="button" class="task-fold" data-fold="${QUEUE_STAGE}" aria-expanded="false">${escaped(PLAIN_LORE.boardLaneLine(QUEUE_STAGE, queue.length))}</button></th></tr>${queue.map(cardRow).join('')}</tbody>`
  return [...rest.length === 0 ? [] : [`<tbody>${byStage(rest).map(cardRow).join('')}</tbody>`], ...queue.length === 0 ? [] : [queueBody]]
}

function stagesOf(cards: BusCard[]): string[] {
  const present = new Set(cards.map(card => card.stage))
  return CARD_STAGES.filter(stage => present.has(stage))
}

function backlogFilters(facts: BusFacts): string[] {
  return [LIVE_FILTER, ...stagesOf(backlogCards(facts.cards, facts.at, true)).filter(stage => stage !== QUEUE_STAGE)]
}

export function filterTargetIds(facts: BusFacts): string[] {
  return [ALL_FILTER, ...backlogFilters(facts), QUEUE_FILTER, GAPS_FILTER].map(filterId)
}

export function backlogSlot(facts: BusFacts): string {
  const cards = backlogCards(facts.cards, facts.at, true)
  const filters = backlogFilters(facts)
  const chip = (filter: string): string => `<a class="chip" href="#${filterId(filter)}">${escaped(filter)}</a>`
  return [
    `<style>${filters.map(filterRule).join('\n')}</style>`,
    `<div class="panel-head"><h2 id="h-backlog">${PLAIN_LORE.boardTabBacklog}</h2><span class="meta">${counted(cards.length, 'card')} · ordered by state, slices under their task</span></div>`,
    `<div class="narrow"><input type="search" class="find" id="${BACKLOG_FIND}" placeholder="${PLAIN_LORE.boardTable.find}" aria-label="${PLAIN_LORE.boardTable.find}" autocomplete="off" spellcheck="false">${blindSpotsFind()}<nav class="filters" aria-label="Filter by stage">${chip(ALL_FILTER)}${filters.map(chip).join('')}${queueChip()}${blindSpotsChip()}</nav></div>`,
  ].join('\n')
}

function taskBody(group: ReturnType<typeof taskGroups>[number], cardRow: (card: BusCard) => string): string {
  return `<tbody class="task-group" data-task="${group.task}" data-collapsed><tr class="task"${group.waits.length === 0 ? '' : ' data-waits'}><th colspan="11" scope="rowgroup"><button type="button" class="task-fold" data-fold="${group.task}" aria-expanded="false">${escaped(taskGroupLine(group))}</button></th></tr>${group.slices.map(cardRow).join('')}</tbody>`
}

export function rowsSlot(page: BoardPage): string {
  const { facts, held = new Map() } = page
  const cards = backlogCards(facts.cards, facts.at, true)
  const cardRow = cardRowOf(page, standingOf(facts, held))
  return [
    `<thead><tr>${COLUMNS.map(headingOf).join('')}</tr></thead>`,
    ...taskGroups(cards, facts.cards, facts.waits).map(group => taskBody(group, cardRow)),
    ...wholeCardsBody(cards.filter(card => card.parent === undefined), cardRow),
  ].join('\n')
}

export function queueSlot(page: BoardPage): string {
  const cardsOfPrs = new Map([...page.details].flatMap(([card, { pr }]) => pr === null ? [] : [[pr, card] as const]))
  const tree = laneTree(page.facts, { priorityOf: card => page.details.get(card)?.contract?.priority ?? null, cardOfPr: pr => cardsOfPrs.get(pr) ?? null })
  return queueTreeHtml(tree, { slugOf: card => cardFields(card)[0]!, openerOf: card => page.details.has(card.id) ? `${opener(cardDialog(card.id))} role="button"` : '' })
}

export function backlogPanel(filters: readonly string[], slots: BoardSlots): string {
  return [
    `<section class="panel backlog bevel" id="${BACKLOG}" aria-labelledby="h-backlog">`,
    ...filters.map(id => `<span class="filter-target" id="${id}"></span>`),
    `<div id="${SLOT_PREFIX}backlog">${slots.backlog}</div>`,
    `<div class="scroll" id="${BACKLOG_SCROLL}"><table id="${SLOT_PREFIX}rows">`,
    slots.rows,
    `</table></div><div class="same" id="${BACKLOG_SAME}" role="group" aria-label="${PLAIN_LORE.boardTable.same}" hidden></div><div class="scroll" id="${QUEUE_SLOT}">${slots.queue}</div><div class="scroll" id="${GAPS_SLOT}">${slots.gaps}</div></section>`,
  ].join('\n')
}

export function headerReadings(page: BoardPage): string {
  const { facts } = page
  return [
    `<span>${PLAIN_LORE.boardHeaderReadings.model} <b>${page.modelVersion === null ? NONE : `v${page.modelVersion}`}</b></span>${uiReading()}`,
    `<span>written <b>${escaped(facts.at)}</b></span><span>live <b>${escaped(tallyLine(taskTally(facts.cards.filter(isLive))))}</b></span>`,
    `<span>${PLAIN_LORE.boardHeaderReadings.refresh} <b class="countdown" id="${REFRESH_IN}">${page.tickMs === null ? NONE : `${page.tickMs / 1000}s`}</b></span>`,
    `<span>load <b><span data-count="${page.machine.load.toFixed(1)}">${page.machine.load.toFixed(1)}</span> / ${page.machine.cores} cores</b></span>`,
    `<span class="live" id="${BUS_LIVE}"${page.liveness === FACTORY_LIVE ? '' : ' data-stale'}>${page.liveness === FACTORY_LIVE ? 'bus live' : OFFLINE_READING}</span>`,
  ].join('')
}

function pulseReading(facts: BusFacts): string {
  const age = pulseAgeMs(facts)
  return age === null ? 'no pulse' : `pulse ${Math.round(age / MINUTE_MS)} min`
}

export function statusSlot(facts: BusFacts): string {
  const readings = ['<span class="mode">BOARD</span>', `<span>subnet <b class="live" id="${PULSE_ELEMENT_ID}"${liveAttribute(facts)}>${pulseReading(facts)}</b></span>`, `<span>agents <b>${facts.services.length}</b></span>`, `<span>review queue <b>${facts.reviewQueue}</b></span>`, failureSpan(facts)]
  const buttons = [`<button type="button"${opener(HANDOFF_DIALOG)}><kbd>H</kbd> handoff ›</button>`, `<button type="button"${opener(DECISIONS_DIALOG)}><kbd>D</kbd> decisions ›</button>`]
  return [...readings, ...buttons, '<span>geek mode <b>--geek</b></span>', `<span class="cursor">${constructCommand('board')}</span>`].join('')
}
