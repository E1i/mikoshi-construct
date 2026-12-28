import type { BusCard, BusFacts, BusService, CardsAtStage } from '../../src/commands/board/bus.js'
import type { CardMark, PlanProgress, ReleaseStage } from '../../src/commands/board/goal.js'
import type { BoardReading, OwnerWait } from '../../src/commands/board/index.js'
import type { CardStage } from '../../src/commands/board/live-view.js'
import type { CardStanding } from '../../src/commands/board/screens.js'
import type { FactoryState, TranscriptReader } from '../../src/commands/liveness.js'
import type { ModuleDeclaration } from '../core/layout/declarations.js'
import type { RoundReads } from '../core/repositories/round-repository.js'
import type { CardFields } from '../intake/card-contract.js'
import type { WitnessTable } from '../intake/witness-fields-backfill.js'
import type { RoundKind, RoundSample } from '../supervisor/expected-time.js'
import type { BoardMemory } from './board-page/board-memory.js'
import type { BoardSnapshot, Handoff } from './board-page/bus-panel.js'
import type { BoardDecisions, BoardMutations, BoardPageFile, BoardPageRepository } from './board-page/bus-port.js'
import type { ConfigReading } from './board-page/config-tree.js'
import type { RunsGroup, RunsReading } from './board-page/runs-html.js'
import type { DialogPart, Viewing } from './board-page/sections.js'
import type { EddiesLimits, EventSlices, Gauges, SessionView } from './board-page/session-card.js'
import type { BoardWarning, SessionContext } from './board-warnings.js'
import type { CardChain } from './card-chain.js'
import { existsSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import process from 'node:process'
import { Worker } from 'node:worker_threads'
import { DROPPED, droppedLine, MARK_WORDS, planLine } from '../../src/commands/board/goal.js'
import { laneTree } from '../../src/commands/board/lane-chains.js'
import { CARD_STAGES } from '../../src/commands/board/live-view.js'
import { backlogCards, byStage, counted, inLiveView, isLive, isQueued, liftedByTheWindow, markedName, matrixLines, QUEUE_STAGE, screenLines, sliceMark, slotsReading, standingLine, standingOf, tallyLine, taskGroupLine, taskGroups, taskTally } from '../../src/commands/board/screens.js'
import { BOARD_FILE, boardDirectoryOf, REPO_PARAMETER } from '../../src/commands/board/server.js'
import { clientTranscriptReader, readTranscript } from '../../src/commands/liveness.js'
import { LORE, PLAIN_LORE } from '../../src/ui/lore/index.js'
import { currentVersion } from '../../src/version.js'
import { checkCatalogOf } from '../ci/card-runs.js'
import { constructCommand, pnpmCommand } from '../core/command-registry/owner-commands.js'
import { CARD_STOPPED, TASK_LEASED, WINDOW_HEARTBEAT } from '../core/events/events.js'
import { builtEntry, repositoryRoot } from '../core/layout/built-entry.js'
import { readDeclarations } from '../core/layout/declarations.js'
import { defaultHandoffDir } from '../core/layout/handoff-dir.js'
import { readLayerMap } from '../core/quality/layer-map.js'
import { statusLineOf } from '../core/session/handoff-status.js'
import { cardContract } from '../intake/card-contract.js'
import { recordedWitnessFieldsBackfill, witnessTableOf } from '../intake/witness-fields-backfill.js'
import { promptTokens } from '../ports/client/claude/adapter.js'
import { ghApi } from '../ports/github.js'
import { sessionHostsOnMain } from '../ports/session-hosts.js'
import { cardSizeIn } from '../ports/session.js'
import { cardSessionOf, expectedMinutes, roundSamples, shapeOf } from '../supervisor/expected-time.js'
import { FRESH_MS } from '../window/board.js'
import { mikoHandoff } from '../window/loop.js'
import { planMarkdown } from '../window/plan-export.js'
import { WINDOW_GAUGE_FIELDS, windowGauges } from '../window/window-heartbeat.js'
import { blindSpotParts, blindSpotsChip, blindSpotsFind, blindSpotsSlot, blindSpotTemplate, GAPS_NAMES, pageMutations } from './board-page/blind-spots.js'
import { busDownJson, busDownOf, busDownText, busFresh, busPanel, pageHead, pulseAgeMs, readHandoff, readSnapshot, renderBusDown, snapshotFileOf, waitHtml } from './board-page/bus-panel.js'
import { BUS_PICKER_SCRIPT, busChoiceOf, headerPanel, subtitleSlot } from './board-page/bus-picker.js'
import { cardContour } from './board-page/card-contour.js'
import { busLimitChanges } from './board-page/config-tree.js'
import { AGENT_WORDS, ALL_FILTER, BACKLOG, BACKLOG_FIND, BACKLOG_SAME, BACKLOG_SCROLL, BACKLOG_TABLE, BOARD_DATA_FILE, BOARD_DATA_PREFIX, BOARD_ICON, BOARD_STAMP_PREFIX, BOARD_TIMER_BUS_PATH, BOARD_TIMER_PERIOD, BOARD_TIMER_PREFIX, BUS_LIVE, COLUMNS, DECISIONS_DIALOG, DIALOG_PREFIX, DRILL, DRILL_CONTENT, EVENTS_PER_CARD, FACTORY_LIVE, FLOW_META, GAPS_FILTER, GAPS_SLOT, GAPS_TABLE, HANDOFF_DIALOG, MODEL_FILE, NONE, OFFLINE_READING, OPEN_HINT, PACKAGE_FILE, PLAN_FLAG, PREFIX, PULL_TITLE, PULSE_ELEMENT_ID, QUEUE_FILTER, QUEUE_SLOT, REFRESH_IN, SETTLED_STAGES, SLOT_PREFIX, STALE_READING, STALE_TICKS, VIEW_KEY, WAIT_NEEDS, WINDOW_PLAIN_TITLE, WINDOW_ROLE } from './board-page/constants.js'
import { BOARD_HISTORY_FILE, cappedCell, cappedReferences, FILTER_ATTRIBUTE, filterId, filterRule, LIVE_FILTER, liveCardsOf, uiReading, waitsBlock } from './board-page/live-cards.js'
import { HandoffTokens, mikoBay, mikoPanel, mikoTerminal, processNames, TERMINAL_NAMES, TERMINAL_SCRIPT, XTERM_ASSETS } from './board-page/miko-panel.js'
import { PAGE_SCRIPTS } from './board-page/page-scripts.js'
import { POPOVER_PLACEMENT_SCRIPT } from './board-page/popover-placement.js'
import { questionLines } from './board-page/question-options.js'
import { queueChip, queueTreeHtml } from './board-page/queue-tree.js'
import { cardDialog, cardDialogHtml, cardFields, cardReference, decisionsDialogHtml, dialogTemplate, handoffDialogHtml, openDependents, opener, runsReadingOf, writtenEntries } from './board-page/runs-html.js'
import { ALWAYS_VIEWED, BOARD_STAMP_FILE, BuildCursor, CardCache, DIALOG_FILE_PREFIX, DIALOG_SCRIPTS, GAPS_SCRIPTS, LastValue, SECTION_FILE_PREFIX, SectionWriter, viewedOnDisk } from './board-page/sections.js'
import { agentsLine, CARD_TASK, compact, eddiesBar, escaped, MINUTE_MS, modelLabel, NO_SESSION_VIEW, nodeViewOf, percent, positive, ROUND_COLOURS, ROUND_LABELS, sessionCard, SESSIONLESS_ROLES, STEPPED_ROLE, stepsAfter, terminalOf } from './board-page/session-card.js'
import { boardWarnings, MainUpToDate, openPrCountOf, openPrLimitOf, outsideTouchesStopsReadBy, overheadBusFacts, plannedStallLines, savingOff, stalePassCountOf, stallLines } from './board-warnings.js'
import { cardChain } from './card-chain.js'

export const HANDOFF_FILE = mikoHandoff(defaultHandoffDir())
export const EDDIES_FILE = path.join(repositoryRoot(import.meta.dirname, '../..'), '.claude/eddies.json')
const NO_LIMITS: EddiesLimits = { contextLimit: null, cardContextLine: null, sessionSpend: null, agentSpend: null, warnRatio: null, modelWindows: new Map() }

function positiveEntriesOf(value: unknown): ReadonlyMap<string, number> {
  if (value === null || typeof value !== 'object')
    return new Map()
  return new Map(Object.entries(value).flatMap(([model, size]): [string, number][] => {
    const window = positive(size)
    return window === null ? [] : [[model, window]]
  }))
}

export function readEddiesLimits(file: string = EDDIES_FILE): EddiesLimits {
  try {
    const config = JSON.parse(readFileSync(file, 'utf8')) as Record<string, unknown> | null
    return config === null || typeof config !== 'object' ? NO_LIMITS : { contextLimit: positive(config.contextLimit), cardContextLine: positive(config.cardContextLine), cardLineBySize: positiveEntriesOf(config.cardContextLineBySize), sessionSpend: positive(config.sessionSpend), agentSpend: positive(config.agentSpend), warnRatio: positive(config.warnRatio), modelWindows: positiveEntriesOf(config.modelWindows) }
  }
  catch {
    return NO_LIMITS
  }
}

export interface BoardFiles {
  write: (file: string, text: string) => void
  rename: (from: string, to: string) => void
  remove?: (file: string) => void
  list?: (dir: string) => string[]
}

export const DISK_FILES: BoardFiles = { write: (file, text) => writeFileSync(file, text), rename: renameSync, remove: file => rmSync(file, { force: true }), list: dir => readdirSync(dir) }

export { BOARD_DATA_FILE, BOARD_TIMER_BUS_PATH, BOARD_TIMER_PERIOD, BOARD_TIMER_PREFIX, busDownOf, escaped, FLOW_META, renderBusDown, VIEW_KEY }
export type { EddiesLimits, Gauges, RunsGroup, RunsReading }

export interface CardDetail {
  contract: CardFields | null
  chain: CardChain | null
  pr: number | null
  witnessTable: WitnessTable | null
  runs: RunsReading | null
}

export interface MachineLoad {
  load: number
  cores: number
}

export function machineLoad(): MachineLoad {
  return { load: os.loadavg()[0]!, cores: os.availableParallelism() }
}

export interface BoardPage {
  version: string
  machine: MachineLoad
  liveness: FactoryState
  modelVersion: number | null
  facts: BusFacts
  windowGauges: Gauges | null
  limits: EddiesLimits
  details: Map<number, CardDetail>
  modules?: readonly ModuleDeclaration[]
  decisions: BoardDecisions
  handoff: Handoff
  repository: string | null
  tickMs: number | null
  warnings: BoardWarning[]
  sessions?: ReadonlyMap<string, SessionView>
  snapshot?: BoardSnapshot | null
  held?: ReadonlyMap<number, string>
  config?: ConfigReading
  mutations?: BoardMutations
  mutationsRun?: BoardReading['mutations']
  buses?: ReturnType<typeof busChoiceOf>
  busVersion?: number
}

const ROUND_QUEUES: Readonly<Partial<Record<string, RoundKind>>> = { answer: 'answer', review: 'review', launch: 'launch' }
const EXPORT_ORDER: readonly CardMark[] = ['delivered', 'in_progress', 'review', 'queued', DROPPED]
export const PROGRESS_ORDER: readonly CardStage[] = ['merged', 'ready', 'answer/changes', 'review', 'in work', 'planned', 'stopped', 'dropped']
export const RELEASE_PROGRESS_ORDER: readonly ReleaseStage[] = ['delivered', 'review', 'in_progress', 'queued']

export function readModelVersion(file: string = MODEL_FILE): number | null {
  try {
    const model = JSON.parse(readFileSync(file, 'utf8')) as { modelVersion?: unknown } | null
    return Number.isInteger(model?.modelVersion) ? model!.modelVersion as number : null
  }
  catch {
    return null
  }
}

export function readRepositoryUrl(file: string = PACKAGE_FILE): string | null {
  try {
    const url = (JSON.parse(readFileSync(file, 'utf8')) as { repository?: { url?: unknown } } | null)?.repository?.url
    return typeof url === 'string' ? url.replace(/^git\+/, '').replace(/\.git$/, '') : null
  }
  catch {
    return null
  }
}

function cardDetails(board: BoardPageRepository, facts: BusFacts, kept: (card: number) => CardDetail | undefined): Map<number, CardDetail> {
  const cards = board.cards()
  const prs = cards.linkedPrs()
  const bodies = board.bodies()
  const witnesses = board.witnesses()
  const backfill = recordedWitnessFieldsBackfill(witnesses)
  const catalog = checkCatalogOf(board.catalog())
  const map = readLayerMap()
  const chainReads = board.chains()
  return new Map(facts.cards.map((card): [number, CardDetail] => {
    const reused = kept(card.id)
    if (reused !== undefined)
      return [card.id, reused]
    const contract = cardContract(bodies, cards, card.id)
    const pr = prs.get(card.id) ?? null
    const witnessTable = witnessTableOf(witnesses, contract, pr, board.headOf, backfill)
    const named = witnessTable?.runs ?? contract?.runs ?? []
    const runs = contract === null
      ? null
      : SETTLED_STAGES.includes(card.stage)
        ? { full: null, groups: [], paths: writtenEntries(named, contract.masks) }
        : runsReadingOf(contract.touches, named, contract.masks, catalog, map)
    return [card.id, { contract, chain: cardChain(chainReads, card.id, board.pullRequestsOfCard(card.id)), pr, witnessTable, runs }]
  }))
}

function cardLineOf(limits: EddiesLimits, task: string, facts: Pick<BusFacts, 'cards'>): Pick<EddiesLimits, 'contextLimit' | 'warnRatio'> {
  const size = cardSizeIn(facts.cards.find(card => card.id === Number(CARD_TASK.exec(task)?.[1]))?.line ?? null)
  const line = (size === null ? undefined : limits.cardLineBySize?.get(size)) ?? limits.cardContextLine
  return line === null ? limits : { contextLimit: line, warnRatio: 1 }
}

function sessionViewOf(board: BoardPageRepository, rounds: Pick<RoundReads, 'sessionOfCard'>, service: BusService, cardLine: string | null, samples: () => readonly RoundSample[], transcripts: TranscriptReader): SessionView {
  const card = Number(CARD_TASK.exec(service.task)?.[1])
  const slices: EventSlices = (type, fields, from, last) => board.slices({ card, from }, type, fields, last ? 'last' : 'all')
  if (SESSIONLESS_ROLES.has(service.role))
    return nodeViewOf(slices, service.role)
  const session = cardSessionOf(rounds, card)
  const lease = board.slices({ card }, TASK_LEASED, ['queue'], 'last')[0]
  const kind = ROUND_QUEUES[service.role]
  const expected = kind === undefined ? null : expectedMinutes(samples(), kind, shapeOf(cardLine))
  const sessionId = service.session ?? session?.session ?? null
  const text = session?.worktree == null || sessionId === null ? null : transcripts(session.worktree, sessionId)
  const steps = lease === undefined || service.role !== STEPPED_ROLE ? [] : stepsAfter(slices, lease.id)
  return { startedAt: lease?.ts ?? session?.startedAt ?? null, expectedMs: expected === null ? null : expected * MINUTE_MS, steps, terminal: terminalOf(text, transcript => readTranscript(transcript).actions) }
}

function sessionViewsOf(board: BoardPageRepository, facts: Pick<BusFacts, 'services' | 'cards'>, transcripts: TranscriptReader = clientTranscriptReader): Map<string, SessionView> {
  const rounds = board.rounds()
  let samples: readonly RoundSample[] | null = null
  const measured = (): readonly RoundSample[] => samples ??= roundSamples(rounds)
  const lineOf = (task: string): string | null => facts.cards.find(card => `#${card.id}` === task)?.line ?? null
  return new Map(facts.services.filter(service => CARD_TASK.test(service.task)).map(service => [`${service.role} ${service.task}`, sessionViewOf(board, rounds, service, lineOf(service.task), measured, transcripts)]))
}

function contextBar(service: BusService, gauges: Gauges, limits: EddiesLimits, facts: Pick<BusFacts, 'cards'>): string {
  const line = service.role === WINDOW_ROLE ? limits : cardLineOf(limits, service.task, facts)
  const denominator = gauges.model === null ? null : limits.modelWindows.get(gauges.model) ?? null
  return eddiesBar('ctx', gauges.context, denominator, line.contextLimit, line.warnRatio)
}

type GaugeSources = Pick<BoardPage, 'windowGauges'>

function gaugesOf(service: BusService, sources: GaugeSources): Gauges | null | undefined {
  if (service.role === WINDOW_ROLE)
    return sources.windowGauges
  return service.gauges
}

function sessionContexts(services: readonly BusService[], sources: GaugeSources, liveness: FactoryState): SessionContext[] {
  const contexts = new Map<string, number>()
  for (const service of services) {
    const context = gaugesOf(service, sources)?.context
    const windowGone = service.role === WINDOW_ROLE && liveness !== FACTORY_LIVE
    if (context != null && !windowGone) {
      const who = service.role === WINDOW_ROLE ? WINDOW_ROLE : service.task
      contexts.set(who, Math.max(contexts.get(who) ?? 0, context))
    }
  }
  return [...contexts].map(([who, context]) => ({ who, context }))
}

function tileDialog(service: BusService, page: BoardPage): string | null {
  if (service.role === WINDOW_ROLE)
    return HANDOFF_DIALOG
  const card = CARD_TASK.exec(service.task)?.[1]
  return card !== undefined && page.details.has(Number(card)) ? cardDialog(Number(card)) : null
}

function gaugeBars(service: BusService, page: BoardPage) {
  const gauges = gaugesOf(service, page)
  return gauges == null ? { ctx: '', spent: '' } : { ctx: contextBar(service, gauges, page.limits, page.facts), spent: eddiesBar('spent', gauges.spent, page.limits.sessionSpend, page.limits.sessionSpend, page.limits.warnRatio) }
}

function serviceTile(service: BusService, page: BoardPage): string {
  const bars = Object.values(gaugeBars(service, page)).join('')
  const dialog = tileDialog(service, page)
  const parts = { opener: `${dialog === null ? '' : `${opener(dialog)} role="button"`} data-svc="${escaped(service.session ?? `${service.role} ${service.task}`)}"`, hint: dialog === null ? '' : OPEN_HINT, bars, agents: agentsLine(service, page.facts.at, page.limits, AGENT_WORDS), over: bars.includes(' data-over'), now: page.facts.at }
  return sessionCard(service, page.sessions?.get(`${service.role} ${service.task}`) ?? NO_SESSION_VIEW, parts)
}

const lineTile = (role: string, line: string): string => `<div class="svc bevel" data-role="${role}"><div class="svc-top"><span class="svc-kind">${role}</span> <span class="lore">ICE</span></div><div class="svc-line">${escaped(line)}</div></div>`

function mikoStrip(page: BoardPage, { facts } = page): string {
  const windows = facts.services.filter(service => service.role === WINDOW_ROLE)
  const words = { role: LORE.boardWindowRole, name: LORE.boardWindowName, plainTitle: WINDOW_PLAIN_TITLE, tree: LORE.boardMikoTree }
  const handoff = page.handoff.text
  const presence = { model: modelLabel(page.windowGauges?.model), core: facts.window?.core ?? null, status: handoff === null ? null : statusLineOf(handoff)?.status ?? null, handoffBytes: handoff === null ? null : new TextEncoder().encode(handoff).length, handoffTokens: page.handoff.tokens ?? null, shard: facts.window?.shard ?? null, skills: facts.window?.skills ?? [], crawlers: facts.window?.crawlers ?? [] }
  return mikoPanel({ windows, bars: service => gaugeBars(service, page), presence, now: facts.at, words, opener: `${opener(HANDOFF_DIALOG)} role="button"`, hint: OPEN_HINT, idle: facts.services.length === 0 ? PLAIN_LORE.boardNoServices : null, bay: mikoBay(process.cwd(), presence.skills, LORE, page.config), terminal: mikoTerminal(process.cwd(), PLAIN_LORE.boardTerminal, constructCommand('board')) })
}

function liveAttribute(facts: BusFacts): string {
  return busFresh(facts, FRESH_MS) ? '' : ' data-stale'
}

function servicesMeta(page: BoardPage): string {
  const { facts, limits } = page
  const warn = limits.warnRatio === null ? 'eddies: no warn line' : `eddies: warn line <b>${percent(limits.warnRatio)}</b>`
  const cardLine = limits.cardContextLine === null ? '' : ` · card line <b>${compact(limits.cardContextLine)}</b>`
  const sizedLines = [...limits.cardLineBySize ?? []].filter(([, line]) => line !== limits.cardContextLine).map(([size, line]) => ` · ${escaped(size)} <b>${compact(line)}</b>`).join('')
  return `<span class="meta">quickhacks on the subnet · agents at work <b>${facts.services.length}</b> · slots <b>${escaped(slotsReading(facts))}</b></span><span class="meta right edd-note">${warn}${cardLine}${sizedLines}</span>`
}

function servicesSlot(page: BoardPage): string {
  const { facts } = page
  return [
    `<div class="panel-head"><h2 id="h-services">${PLAIN_LORE.boardTabServices}</h2>${servicesMeta(page)}</div>`,
    '<div class="svc-wrap" data-svc-wrap><div class="svc-grid">',
    ...facts.services.filter(service => service.role !== WINDOW_ROLE).map(service => serviceTile(service, page)),
    ...matrixLines(facts, PLAIN_LORE).map(line => lineTile('matrix', line)),
    '</div></div>',
    mikoStrip(page),
    busPanel({ facts, freshMs: FRESH_MS, snapshot: page.snapshot ?? null, startCommand: pnpmCommand('bus:run'), version: page.busVersion }),
  ].join('\n')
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

function goalSlot(facts: BusFacts): string {
  const { goal } = facts
  return goal === null ? '' : goal.plans.map(plan => planBlock(plan, goal.backlog)).join('')
}

function waitItem(wait: OwnerWait, page: BoardPage): string {
  const inner = `<span class="kind">${WAIT_NEEDS[wait.need]}</span><span class="what">${waitHtml(wait)}</span>`
  return wait.card !== null && page.details.has(wait.card) ? `<button type="button" class="ask"${opener(cardDialog(wait.card))}>${inner}${OPEN_HINT}</button>` : `<span class="ask" data-static>${inner}</span>`
}

function waitsSlot(page: BoardPage): string {
  const { waits, waitsStale } = page.facts
  return waitsBlock([
    { tab: 'you', label: 'waits for you', items: [...waitsStale === undefined ? [] : [`<button type="button" class="ask" data-pull title="${PULL_TITLE}">${escaped(waitsStale)}<span class="open-hint">re-read now ›</span></button>`], ...waits.filter(wait => !liftedByTheWindow(wait)).map(wait => waitItem(wait, page))] },
    { tab: 'miko', label: 'waits for Miko', items: waits.filter(liftedByTheWindow).map(wait => waitItem(wait, page)) },
    { tab: 'warn', label: 'warnings', items: page.warnings.map(warning => `<span class="warning" data-level="${warning.level}">${escaped(warning.text)}</span>`) },
  ])
}

function flowSlot(page: BoardPage): string {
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

function filterTargetIds(facts: BusFacts): string[] {
  return [ALL_FILTER, ...backlogFilters(facts), QUEUE_FILTER, GAPS_FILTER].map(filterId)
}

function backlogSlot(facts: BusFacts): string {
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

function rowsSlot(page: BoardPage): string {
  const { facts, held = new Map() } = page
  const cards = backlogCards(facts.cards, facts.at, true)
  const cardRow = cardRowOf(page, standingOf(facts, held))
  return [
    `<thead><tr>${COLUMNS.map(headingOf).join('')}</tr></thead>`,
    ...taskGroups(cards, facts.cards, facts.waits).map(group => taskBody(group, cardRow)),
    ...wholeCardsBody(cards.filter(card => card.parent === undefined), cardRow),
  ].join('\n')
}

function queueSlot(page: BoardPage): string {
  const cardsOfPrs = new Map([...page.details].flatMap(([card, { pr }]) => pr === null ? [] : [[pr, card] as const]))
  const tree = laneTree(page.facts, { priorityOf: card => page.details.get(card)?.contract?.priority ?? null, cardOfPr: pr => cardsOfPrs.get(pr) ?? null })
  return queueTreeHtml(tree, { slugOf: card => cardFields(card)[0]!, openerOf: card => page.details.has(card.id) ? `${opener(cardDialog(card.id))} role="button"` : '' })
}

function backlogPanel(filters: readonly string[], slots: BoardSlots): string {
  return [
    `<section class="panel backlog bevel" id="${BACKLOG}" aria-labelledby="h-backlog">`,
    ...filters.map(id => `<span class="filter-target" id="${id}"></span>`),
    `<div id="${SLOT_PREFIX}backlog">${slots.backlog}</div>`,
    `<div class="scroll" id="${BACKLOG_SCROLL}"><table id="${SLOT_PREFIX}rows">`,
    slots.rows,
    `</table></div><div class="same" id="${BACKLOG_SAME}" role="group" aria-label="${PLAIN_LORE.boardTable.same}" hidden></div><div class="scroll" id="${QUEUE_SLOT}">${slots.queue}</div><div class="scroll" id="${GAPS_SLOT}">${slots.gaps}</div></section>`,
  ].join('\n')
}

function headerReadings(page: BoardPage): string {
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

function statusSlot(facts: BusFacts): string {
  const readings = ['<span class="mode">BOARD</span>', `<span>subnet <b class="live" id="${PULSE_ELEMENT_ID}"${liveAttribute(facts)}>${pulseReading(facts)}</b></span>`, `<span>agents <b>${facts.services.length}</b></span>`, `<span>review queue <b>${facts.reviewQueue}</b></span>`, failureSpan(facts)]
  const buttons = [`<button type="button"${opener(HANDOFF_DIALOG)}><kbd>H</kbd> handoff ›</button>`, `<button type="button"${opener(DECISIONS_DIALOG)}><kbd>D</kbd> decisions ›</button>`]
  return [...readings, ...buttons, '<span>geek mode <b>--geek</b></span>', `<span class="cursor">${constructCommand('board')}</span>`].join('')
}

const SCRIPT_NAMES_GLOBAL = 'window.BOARD_NAMES'
const SCRIPT_NAMES = { xterm: XTERM_ASSETS, terminal: TERMINAL_NAMES, drill: DRILL, drillContent: DRILL_CONTENT, backlogScroll: BACKLOG_SCROLL, viewKey: VIEW_KEY, dialogPrefix: DIALOG_PREFIX, handoffDialog: HANDOFF_DIALOG, decisionsDialog: DECISIONS_DIALOG, busLive: BUS_LIVE, offlineReading: OFFLINE_READING, pulse: PULSE_ELEMENT_ID, titlePrefix: `${constructCommand('board')} · `, slotPrefix: SLOT_PREFIX, backlog: BACKLOG, filterAttribute: FILTER_ATTRIBUTE, icon: BOARD_ICON, staleTicks: STALE_TICKS, staleReading: STALE_READING, dataFile: BOARD_DATA_FILE, stampFile: BOARD_STAMP_FILE, sectionPrefix: SECTION_FILE_PREFIX, dialogFilePrefix: DIALOG_FILE_PREFIX, refreshIn: REFRESH_IN, repoParameter: REPO_PARAMETER, tables: { backlog: BACKLOG_TABLE, gaps: GAPS_TABLE }, gaps: GAPS_NAMES, process: processNames(LORE), round: { ...ROUND_COLOURS, ...ROUND_LABELS } }
const SCRIPT = `\n${SCRIPT_NAMES_GLOBAL} = ${JSON.stringify(SCRIPT_NAMES)};\n${PAGE_SCRIPTS}\n${TERMINAL_SCRIPT}\n${BUS_PICKER_SCRIPT}\n${POPOVER_PLACEMENT_SCRIPT}\n`

function dialogParts(page: BoardPage, kept: (card: number) => string | undefined = () => undefined, made = new Map<number, string>()): DialogPart[] {
  const cards = page.facts.cards.flatMap((card): DialogPart[] => {
    const detail = page.details.get(card.id)
    return detail === undefined ? [] : [[cardDialog(card.id), made.set(card.id, kept(card.id) ?? cardDialogHtml(card, detail, page)).get(card.id)!]]
  })
  return [[HANDOFF_DIALOG, handoffDialogHtml(page)], [DECISIONS_DIALOG, decisionsDialogHtml(page)], ...cards]
}

function dialogs(templates: string): string {
  return [
    `<dialog class="drill bevel" id="${DRILL}" aria-labelledby="drill-title"><div class="drill-wrap" id="${DRILL_CONTENT}"></div></dialog>`,
    `<div id="${SLOT_PREFIX}dialogs" hidden>${templates}</div>`,
    `<script>${SCRIPT}</script>`,
  ].join('\n')
}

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

const EMPTY_SLOTS: BoardSlots = { kv: '', goal: '', waits: '', services: '', queue: '', flow: '', backlog: '', rows: '', gaps: '', status: '', subtitle: '' }

export interface BoardData extends BoardSnapshot {
  slots: BoardSlots
  filters: string[]
  alarms: string[]
  hashes?: Record<string, string>
  dialogs?: Record<string, string>
  gaps?: Record<string, string>
}

export function boardData(page: BoardPage): BoardData {
  return {
    written: page.facts.at,
    tickMs: page.tickMs,
    pulse: page.facts.pulse,
    waits: page.facts.waits,
    slots: {
      kv: headerReadings(page),
      goal: goalSlot(page.facts),
      waits: waitsSlot(page),
      services: servicesSlot(page),
      queue: queueSlot(page),
      flow: flowSlot(page),
      backlog: backlogSlot(page.facts),
      rows: rowsSlot(page),
      gaps: blindSpotsSlot(page),
      status: statusSlot(page.facts),
      subtitle: subtitleSlot(page.version, page.buses),
    },
    filters: filterTargetIds(page.facts),
    alarms: page.facts.panel?.alarm == null ? [] : [page.facts.panel.alarm.reason ?? NONE],
  }
}

export function boardDataScript(data: Omit<BoardData, 'slots'> & { slots: Partial<BoardSlots> }): string {
  return `${BOARD_DATA_PREFIX}${JSON.stringify(data)}\n`
}

export function busJson(board: BoardPageRepository, now: Date, liveOnly = false): string {
  const facts = board.withArchivedCards(board.facts(now))
  const prs = board.cards().linkedPrs()
  const events = board.cardEvents(EVENTS_PER_CARD)
  return `${JSON.stringify({ status: 'live', at: facts.at, pulse: facts.pulse, waits: facts.waits, waitsStale: facts.waitsStale ?? null, cardsStale: facts.cardsStale ?? null, tally: taskTally(facts.cards.filter(isLive)), cards: (liveOnly ? facts.cards.filter(isLive) : facts.cards).map(card => ({ id: card.id, stage: card.stage, state: card.state, pr: prs.get(card.id) ?? null, line: card.line, parent: card.parent ?? null, mark: sliceMark(card), events: events.get(card.id) ?? [] })), tasks: board.openTasks() }, null, 2)}\n`
}

export function renderBoard(page: BoardPage): string {
  const { slots, filters, alarms } = boardData(page)
  return pageHtml(page.version, page.facts.at, page.tickMs, slots, filters, alarms.length > 0, [...dialogParts(page).map(([dialog, html]) => dialogTemplate(dialog, html)), ...blindSpotParts(page).map(blindSpotTemplate)].join('\n'))
}

export function renderShell(version: string, tickMs: number | null): string {
  return pageHtml(version, '', tickMs, EMPTY_SLOTS, [])
}

function pageHtml(version: string, written: string, tickMs: number | null, slots: BoardSlots, filters: readonly string[], alarmed = false, templates = ''): string {
  return [
    ...pageHead(escaped(written), `<body data-written="${escaped(written)}" data-tick-ms="${tickMs ?? ''}">`, alarmed),
    headerPanel(version, slots, SLOT_PREFIX),
    `<section class="panel bevel" id="${SLOT_PREFIX}services" aria-labelledby="h-services">\n${slots.services}\n</section>`,
    '<div class="split">',
    `<section class="panel bevel" id="${SLOT_PREFIX}flow" aria-labelledby="h-flow">\n${slots.flow}\n</section>`,
    backlogPanel(filters, slots),
    '</div>',
    `<footer class="statusline" id="${SLOT_PREFIX}status">${slots.status}</footer>`,
    dialogs(templates),
    '</body></html>',
    '',
  ].join('\n')
}

function contextWarnings(contexts: readonly SessionContext[], limits: EddiesLimits, facts: Pick<BusFacts, 'cards'>): BoardWarning[] {
  const quiet = { openPrs: 0, openPrLimit: null, ownerWaits: 0, stalls: [], savingOff: false }
  return contexts.flatMap(session => boardWarnings({ ...quiet, ...(session.who === WINDOW_ROLE ? limits : cardLineOf(limits, session.who, facts)), contexts: [session] }))
}

function boardPageOf(board: BoardPageRepository, memory: BoardMemory, busPath: string, now: Date, handoffFile: string, tickMs: number | null, main: MainUpToDate, eddiesFile: string = EDDIES_FILE, live = false, kept: (card: number) => CardDetail | undefined = () => undefined, planned: (compute: () => string[]) => string[] = compute => compute(), tokens: HandoffTokens = new HandoffTokens(promptTokens)): BoardPage {
  const overhead = memory.overheadOf(board)
  const all = board.withArchivedCards(overheadBusFacts(board, overhead, now))
  const facts = live ? { ...all, cards: liveCardsOf(all.cards, all.at) } : all
  const liveness = board.liveness(busPath, now.getTime())
  const gauges = windowGauges(board.slices({}, WINDOW_HEARTBEAT, WINDOW_GAUGE_FIELDS, 'last')[0])
  const sources: GaugeSources = { windowGauges: gauges === null ? null : { context: positive(gauges.context), spent: positive(gauges.spent), model: gauges.model } }
  const limits = readEddiesLimits(eddiesFile)
  return {
    version: currentVersion(),
    machine: machineLoad(),
    liveness: facts.services.some(service => service.role !== WINDOW_ROLE && service.session !== undefined) ? FACTORY_LIVE : liveness,
    modelVersion: readModelVersion(),
    facts,
    ...sources,
    limits,
    warnings: [
      ...contextWarnings(sessionContexts(facts.services, sources, liveness), limits, facts),
      ...boardWarnings({
        ...limits,
        contexts: [],
        openPrs: openPrCountOf(board),
        openPrLimit: openPrLimitOf(process.env),
        ownerWaits: facts.waits.length,
        stalls: [...stallLines(board, facts.pulse, now), ...planned(() => plannedStallLines(board, overhead, now))],
        savingOff: savingOff(process.env, main),
        stalePasses: stalePassCountOf(board),
        sessionHosts: sessionHostsOnMain(process.cwd()),
      }),
    ],
    details: cardDetails(board, facts, kept),
    modules: readDeclarations(process.cwd()).modules,
    config: memory.config(busLimitChanges((from, type, fields) => board.slices({ from }, type, fields, 'all'))),
    sessions: sessionViewsOf(board, facts),
    decisions: board.decisions(),
    handoff: tokens.counted(readHandoff(handoffFile)),
    repository: readRepositoryUrl(),
    tickMs,
    ...pageMutations(board.mutations, process.cwd()),
    snapshot: readSnapshot(snapshotFileOf(path.dirname(busPath))),
    held: ownerHoldsOf(board),
    buses: busChoiceOf(busPath, facts.waits.length, now.getTime(), board.glance),
    busVersion: board.version,
  }
}

function ownerHoldsOf(board: BoardPageRepository): Map<number, string> {
  return board.ownerHolds(outsideTouchesStopsReadBy(board.holds(), board.slices({}, CARD_STOPPED, ['code', 'paths'], 'all')))
}

export function writeBoardPage(file: string, html: string, files: BoardFiles = DISK_FILES): void {
  const temporary = path.join(path.dirname(file), `.${path.basename(file)}.${process.pid}.tmp`)
  files.write(temporary, html)
  files.rename(temporary, file)
}

function writtenPage(file: string, html: string): string {
  writeBoardPage(file, html)
  return file
}

export type BoardFormat = 'html' | 'json' | 'text'

export interface BoardRequest { plan?: string | null, all: boolean, format: BoardFormat, live: boolean }

function mainUpToDateOfThisRepository(): MainUpToDate {
  return new MainUpToDate(ghApi(process.cwd()), Date.now)
}

function boardText(bus: BoardPageFile, memory: BoardMemory, busPath: string, now: Date, handoffFile: string, format: BoardFormat, eddiesFile: string, liveOnly: boolean): string {
  const board = bus.open(busPath)
  try {
    if (format !== 'html')
      return format === 'json' ? busJson(board, now, liveOnly) : `${screenLines(overheadBusFacts(board, memory.overheadOf(board), now), PLAIN_LORE, false, ownerHoldsOf(board), questionLines).join('\n')}\n`
    return renderBoard(boardPageOf(board, memory, busPath, now, handoffFile, null, mainUpToDateOfThisRepository(), eddiesFile))
  }
  finally {
    board.close()
  }
}

export function printBoard(bus: BoardPageFile, memory: BoardMemory, busPath: string, now: Date, write: (text: string) => void, handoffFile: string = HANDOFF_FILE, format: BoardFormat = 'text', eddiesFile: string = EDDIES_FILE, liveOnly = false): number {
  let text: string
  try {
    text = boardText(bus, memory, busPath, now, handoffFile, format, eddiesFile, liveOnly)
  }
  catch (error) {
    const down = busDownOf(now, error instanceof Error ? error.message.split('\n')[0]! : String(error), snapshotFileOf(path.dirname(busPath)), readHandoff(handoffFile))
    write({ html: renderBusDown, json: busDownJson, text: busDownText }[format](down))
    return 1
  }
  write(text)
  return 0
}

export function exportedPlan(board: BoardPageRepository, release: string, now: Date): string | null {
  const goal = board.goal(now)
  const plan = goal?.plans.find(open => open.id === release)
  if (goal === null || plan === undefined)
    return null
  const sections = EXPORT_ORDER.map(mark => ({ heading: MARK_WORDS[mark], cards: plan.cards.filter(card => card.mark === mark).map(card => card.card) }))
  return planMarkdown(board.planCards(), { title: plan.title, goal: plan.goal, line: planLine(plan, goal.backlog), sections })
}

export function printPlan(bus: BoardPageFile, busPath: string, release: string, now: Date, write: (text: string) => void): number {
  const board = bus.open(busPath)
  try {
    const text = exportedPlan(board, release, now)
    if (text === null) {
      console.error(`${PREFIX}release ${release} is not open in the bus`)
      return 1
    }
    write(text)
    return 0
  }
  finally {
    board.close()
  }
}

export function runBoardCli(bus: BoardPageFile, memory: BoardMemory, busPath: string, request: BoardRequest): number {
  if (!existsSync(busPath)) {
    console.error(`${PREFIX}no bus database at ${busPath}`)
    return 1
  }
  if (request.plan !== undefined) {
    if (request.plan === null) {
      console.error(`${PREFIX}${PLAN_FLAG} takes the id of an open release`)
      return 2
    }
    return printPlan(bus, busPath, request.plan, new Date(), text => process.stdout.write(text))
  }
  const history = path.join(path.dirname(busPath), BOARD_HISTORY_FILE)
  if (request.all)
    return printBoard(bus, memory, busPath, new Date(), html => process.stdout.write(`${writtenPage(history, html)}\n`), HANDOFF_FILE, 'html')
  return printBoard(bus, memory, busPath, new Date(), text => process.stdout.write(text), HANDOFF_FILE, request.format, EDDIES_FILE, request.live)
}

export interface BoardProjection { file: string, dataFile: string, project: (now: Date) => void }

export function boardProjection(board: BoardPageRepository, memory: BoardMemory, busPath: string, tickMs: number, files: BoardFiles = DISK_FILES, handoffFile: string = HANDOFF_FILE, main: MainUpToDate = mainUpToDateOfThisRepository(), written: () => void = () => {}, viewing: Viewing = ALWAYS_VIEWED, started: () => void = () => {}): BoardProjection {
  const [dir, file, dataFile] = [boardDirectoryOf(busPath), path.join(boardDirectoryOf(busPath), BOARD_FILE), path.join(boardDirectoryOf(busPath), BOARD_DATA_FILE)]
  const [shell, whole] = [new LastValue(existsSync(file) ? readFileSync(file, 'utf8') : null), new LastValue(null)]
  const writing = { write: (to: string, text: string) => writeBoardPage(to, text, files), remove: files.remove, list: files.list }
  const [cursor, cards, sections, dialogFiles, gapsFiles, tokens] = [new BuildCursor(board.cursor(), viewing), new CardCache<CardDetail>(), new SectionWriter(dir, writing), new SectionWriter(dir, writing, DIALOG_SCRIPTS), new SectionWriter(dir, writing, GAPS_SCRIPTS), new HandoffTokens(promptTokens)]
  let stamp: Omit<BoardData, 'written' | 'slots'> = { tickMs, pulse: null, waits: [], filters: [], alarms: [], hashes: {}, dialogs: {}, gaps: {} }
  return {
    file,
    dataFile,
    project: (now) => {
      try {
        started()
        const plan = cursor.plan(now.getTime())
        if (plan.kind !== 'none') {
          const page = boardPageOf(board, memory, busPath, now, handoffFile, tickMs, main, EDDIES_FILE, true, cards.detailOf(plan), cards.stallsOf(plan), tokens)
          const [made, dependents] = [new Map<number, string>(), openDependents(page.facts.cards)]
          const marks = dialogFiles.write(new Map(dialogParts(page, cards.dialogOf(plan, [...page.details.keys()], dependents), made)))
          const gaps = gapsFiles.write(new Map(blindSpotParts(page)))
          const data = boardData(page)
          const hashes = sections.write(new Map(Object.entries(data.slots)))
          if (plan.kind === 'full' && whole.moved(JSON.stringify({ sections: Object.keys(hashes), marks, gaps, filters: data.filters, alarms: data.alarms })))
            writeBoardPage(dataFile, boardDataScript({ ...data, slots: {}, hashes, dialogs: marks, gaps }), files)
          const next = renderShell(page.version, tickMs)
          if (shell.moved(next))
            writeBoardPage(file, next, files)
          cards.keep(page.details, made, dependents)
          stamp = { tickMs, pulse: data.pulse, waits: data.waits, filters: data.filters, alarms: data.alarms, hashes, dialogs: marks, gaps }
        }
        cursor.built(plan, now.getTime())
        writeBoardPage(path.join(dir, BOARD_STAMP_FILE), `${BOARD_STAMP_PREFIX}${JSON.stringify({ written: now.toISOString(), ...stamp })}\n`, files)
        written()
      }
      catch (error) {
        console.error(`${PREFIX}${error instanceof Error ? error.message.split('\n')[0] : String(error)}`)
      }
    },
  }
}

const BOARD_TIMER_ENTRY = builtEntry(new URL('./board-root.ts', import.meta.url), import.meta.url).url

export interface ReadOnlyBoard { projection: BoardProjection, close: () => void }
export interface BoardBeatWriter { record: (ts: string, building: boolean) => boolean, staleTicks: number }

export function readOnlyBoardProjection(bus: BoardPageFile, memory: BoardMemory, busPath: string, periodMs: number, beat: (writer: BoardBeatWriter) => (building: boolean) => void = () => () => {}): ReadOnlyBoard {
  const [board, beats] = [bus.open(busPath), bus.openBeats(busPath)]
  const recordBeat = beat({ record: (ts, building) => beats.record(ts, building), staleTicks: bus.staleTicks })
  return { projection: boardProjection(board, memory, busPath, periodMs, DISK_FILES, HANDOFF_FILE, mainUpToDateOfThisRepository(), () => recordBeat(false), viewedOnDisk(path.dirname(busPath), path.join(path.dirname(busPath), BOARD_STAMP_FILE)), () => recordBeat(true)), close: () => [board, beats].forEach(open => open.close()) }
}

export interface StartedBoardTimer { file: string, dataFile: string, stop: () => Promise<void> }

export type BoardTimerSpawn = (entry: URL, workerData: Record<string, unknown>) => { on: ((event: 'error', listener: (error: Error) => void) => unknown) & ((event: 'exit', listener: (code: number) => void) => unknown), terminate: () => Promise<unknown> }

export function startBoardTimer(busPath: string, periodMs: number, spawn: BoardTimerSpawn = (entry, workerData) => new Worker(entry, { workerData }), ended: (cause: string) => void = () => {}): StartedBoardTimer {
  let cause: string | null = null
  const worker = spawn(BOARD_TIMER_ENTRY, { [BOARD_TIMER_BUS_PATH]: busPath, [BOARD_TIMER_PERIOD]: periodMs })
  worker.on('error', (error) => {
    cause = error.message.split('\n')[0]!
    console.error(`${BOARD_TIMER_PREFIX}${cause}`)
  })
  worker.on('exit', code => ended(cause ?? `exit code ${code}`))
  const directory = boardDirectoryOf(busPath)
  const file = path.join(directory, BOARD_FILE)
  const dataFile = path.join(directory, BOARD_DATA_FILE)
  return { file, dataFile, stop: async () => void await worker.terminate() }
}
