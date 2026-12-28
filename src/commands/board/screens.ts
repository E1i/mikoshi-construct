import type { Lore } from '../../ui/lore/index.js'
import type { BusCard, BusFacts, BusGroup, BusMatrix, BusTail, LaneHead } from './bus.js'
import type { OwnerWait } from './index.js'
import type { CardStage, CardStanding } from './live-view.js'
import { ADMIT_COMMAND, ownerWaitCommand, pnpmCommand, windowCommandOf } from '../../../scripts/core/command-registry/owner-commands.js'
import { SHORT_SHA } from './bus.js'
import { planLine } from './goal.js'
import { dependsOf } from './lane-chains.js'
import { CARD_STAGES, flowColumn, heldLine, inLiveView, isLive, isRunning, isUnsettled, laneMark } from './live-view.js'
import { queuedLine } from './sessions.js'

export type { CardStanding }
export { inLiveView, isLive }

const CARD_PREFIX = /^card:\s*/
const MATRIX_ROLE = 'matrix'
const GROUP_ROLE = 'group'
const SHADOW_ROLE = 'shadow'
const TAIL_ROLE = 'tail'
const BUS_ROLE = 'bus'
const QUEUED_ROLE = 'queued'
const WAITS_ROLE = 'waits for you'
export const WINDOW_WAITS_ROLE = 'waits for the window'
const CARDS_ROLE = 'cards'
const MINUTE_MS = 60_000
export const ENDED_SHOWN_HOURS = 12
const HOUR_MS = 3_600_000
const BAR_CELLS = 10
const BAR_DONE = '\u2588'
const BAR_LEFT = '\u2591'
const REQUEST_SCRIPT = 'bus:request'
const NO_REASON = 'the hold names no reason'

export type HintRunner = 'window' | 'owner'

export interface Hint {
  who: HintRunner
  command: string
}

export const REGISTER_PLAN_HINT: Hint = { who: 'window', command: pnpmCommand(REQUEST_SCRIPT, 'plan', '--op', 'open', '--plan', '<id>', '--title', '<text>', '--goal', '<text>', '--file', '<absolute plan file>') }
export const ADMIT_CARD_HINT: Hint = { who: 'window', command: `${ADMIT_COMMAND} <parking>/<N>.md` }

const SLICE_MARK = '◧'
const CARD_NOUN = 'card'
const TASK_NOUN = 'task'

export interface TaskTally {
  cards: number
  tasks: number
}

export interface TaskGroup {
  task: number
  of: number
  merged: number
  slices: BusCard[]
  waits: OwnerWait[]
}

export function sliceMark(card: BusCard): string | null {
  return card.parent === undefined ? null : `${SLICE_MARK} ${card.parent.part}/${card.parent.of} · of #${card.parent.card}`
}

function slicesOf(task: number, cards: readonly BusCard[]): BusCard[] {
  return cards.filter(card => card.parent?.card === task)
}

export function taskGroups(shown: readonly BusCard[], every: readonly BusCard[], waits: readonly OwnerWait[]): TaskGroup[] {
  const tasks = [...new Set(shown.flatMap(card => card.parent === undefined ? [] : [card.parent.card]))].sort((a, b) => a - b)
  return tasks.map((task) => {
    const all = slicesOf(task, every)
    const members = new Set([task, ...all.map(card => card.id)])
    return {
      task,
      of: Math.max(...all.map(card => card.parent!.of)),
      merged: all.filter(card => card.stage === 'merged').length,
      slices: slicesOf(task, shown).sort((a, b) => a.parent!.part - b.parent!.part || a.id - b.id),
      waits: waits.filter(wait => !liftedByTheWindow(wait) && wait.card !== null && members.has(wait.card)),
    }
  })
}

export function taskGroupLine(group: TaskGroup): string {
  const waits = group.waits.map(wait => `${wait.id} ${wait.need}${wait.card === null ? '' : ` #${wait.card}`}`)
  return `${TASK_NOUN} #${group.task} · slices merged ${group.merged} of ${group.of}${waits.length === 0 ? '' : ` · ${WAITS_ROLE}: ${waits.join(', ')}`}`
}

export function markedName(name: string, card: BusCard): string {
  const mark = sliceMark(card)
  return mark === null ? name : `${name} ${mark}`
}

export function taskTally(cards: readonly BusCard[]): TaskTally {
  return { cards: cards.length, tasks: new Set(cards.map(card => card.parent?.card ?? card.id)).size }
}

export function counted(count: number, noun: string): string {
  return `${count} ${noun}${count === 1 ? '' : 's'}`
}

export function tallyLine(tally: TaskTally): string {
  return `${counted(tally.cards, CARD_NOUN)} = ${counted(tally.tasks, TASK_NOUN)}`
}

function cardName(card: BusCard): string {
  return markedName(card.line === null ? `#${card.id}` : card.line.replace(CARD_PREFIX, ''), card)
}

function flowName(card: BusCard): string {
  return markedName(`#${card.id}`, card)
}

function tallyLines(cards: BusCard[]): string[] {
  const live = cards.filter(isLive)
  return live.length === 0 ? [] : [tallyLine(taskTally(live))]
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

export function standingOf(facts: Pick<BusFacts, 'goal'>, held: ReadonlyMap<number, string> = new Map()): CardStanding {
  return { releases: new Map(facts.goal?.plans.flatMap(plan => plan.cards.map(card => [card.card, plan.id] as const)) ?? []), held }
}

function openDepends(card: BusCard, cards: readonly BusCard[]): string[] {
  const open = new Set(cards.filter(each => isUnsettled(each)).map(each => each.id))
  return dependsOf(card).filter(id => open.has(id)).map(id => `#${id}`)
}

function headAhead(card: BusCard, facts: StandingFacts): LaneHead | undefined {
  return laneMark(card) === 'waits' ? facts.laneHeads?.find(head => head.lane === card.lane && head.card !== card.id) : undefined
}

function blockerOf(card: BusCard, facts: StandingFacts, standing: CardStanding, lore: Lore): string {
  const held = standing.held.get(card.id)
  const wait = facts.waits.find(each => each.card === card.id)
  const depends = openDepends(card, facts.cards)
  const lane = facts.laneHeads?.find(head => head.card === card.id)
  const queued = facts.queued?.find(standingInQueue => standingInQueue.card === card.id)
  const fallen = facts.fallen?.find(each => each.card === card.id)
  if (held !== undefined)
    return lore.boardCardHeld(held)
  if (wait !== undefined)
    return lore.boardCardWaitsOn(`${wait.id} ${wait.text}`)
  if (fallen !== undefined)
    return lore.boardCardFellAtLimit(fallen.falls)
  if (depends.length > 0)
    return lore.boardCardBlockedBy(depends)
  if (lane !== undefined)
    return lore.boardCardWaitsOn(lane.reason)
  const ahead = headAhead(card, facts)
  if (ahead !== undefined)
    return lore.boardCardBehind(`#${ahead.card}`, ahead.reason)
  return queued === undefined ? lore.boardCardNoBlocker : lore.boardCardWaitsOn(queuedLine(queued, new Date(facts.at)))
}

type StandingFacts = Pick<BusFacts, 'at' | 'cards' | 'waits' | 'laneHeads' | 'queued' | 'fallen'>

export function standingLine(card: BusCard, facts: StandingFacts, standing: CardStanding, lore: Lore): string | null {
  if (!isUnsettled(card))
    return null
  if (isRunning(card))
    return heldLine(card, standing, lore)
  return lore.boardCardStanding(standing.releases.get(card.id) ?? null, blockerOf(card, facts, standing, lore))
}

function endedRecently(card: BusCard, at: string): boolean {
  const endedAt = card.closed ? card.closedAt : isLive(card) ? null : card.since
  if (endedAt === null)
    return false
  const age = Date.parse(at) - Date.parse(endedAt)
  return !Number.isNaN(age) && age <= ENDED_SHOWN_HOURS * HOUR_MS
}

export function flowLines(cards: BusCard[], lore: Lore): string[] {
  return lore.boardFlowColumns.map((title, column) => lore.boardColumnLine(title, flowColumn(cards, column).map(flowName)))
}

export function byStage(cards: readonly BusCard[]): BusCard[] {
  return [...cards].sort((a, b) => CARD_STAGES.indexOf(a.stage) - CARD_STAGES.indexOf(b.stage))
}

export function backlogCards(cards: BusCard[], at: string, all: boolean): BusCard[] {
  return all ? cards : cards.filter(card => isLive(card) || endedRecently(card, at))
}

export const QUEUE_STAGE: CardStage = 'queue'

export function isQueued(card: BusCard): boolean {
  return card.stage === QUEUE_STAGE
}

export function backlogLines(cards: BusCard[], lore: Lore, every: readonly BusCard[] = cards, waits: readonly OwnerWait[] = [], standing: (card: BusCard) => string | null = () => null): string[] {
  const row = (card: BusCard): string => lore.boardBacklogRow(cardName(card), [card.stage, standing(card)].filter(part => part !== null).join(' · '))
  const groups = taskGroups(cards, every, waits).flatMap(group => [taskGroupLine(group), ...group.slices.map(row)])
  const whole = byStage(cards.filter(card => card.parent === undefined))
  const queued = whole.filter(isQueued)
  return [...groups, ...whole.filter(card => !isQueued(card)).map(row), ...queued.length === 0 ? [] : [lore.boardLaneLine(QUEUE_STAGE, queued.length), ...queued.map(row)]]
}

export function servicesLines(facts: BusFacts, lore: Lore): string[] {
  if (facts.services.length === 0)
    return [lore.boardNoServices]
  return facts.services.map(service => lore.boardServiceLine(service.role, service.task, service.tree ?? undefined, service.step))
}

function matrixStep(matrix: BusMatrix): string {
  const counts = matrix.full === null ? `killed ${matrix.killed} \u00B7 survived ${matrix.survived} \u00B7 not run ${matrix.notRun}` : `full run: ${matrix.full}`
  return matrix.head === null ? counts : `${counts} @ ${matrix.head.slice(0, SHORT_SHA)}`
}

export function matrixLines(facts: BusFacts, lore: Lore): string[] {
  return facts.matrices.map(matrix => lore.boardServiceLine(MATRIX_ROLE, `PR #${matrix.pr}`, undefined, matrixStep(matrix)))
}

function groupStep(group: BusGroup): string {
  const modules = group.modules.length === 0 ? 'no declared module' : `modules ${group.modules.join(', ')}`
  return `${modules} \u00B7 ${group.turn === null ? 'no turn: every member parked or unordered' : `turn PR #${group.turn}`}`
}

export function groupLines(facts: BusFacts, lore: Lore): string[] {
  if (facts.groups === undefined || facts.groups.length === 0)
    return []
  const groups = facts.groups.map(group => lore.boardServiceLine(GROUP_ROLE, group.prs.map(pr => `PR #${pr}`).join(' '), undefined, groupStep(group)))
  const shadow = facts.shadow === undefined ? [] : [lore.boardServiceLine(SHADOW_ROLE, 'order', undefined, `needsUpdate counted ${facts.shadow.needsUpdate} \u00B7 needsVerification counted ${facts.shadow.needsVerification} \u00B7 nothing acts on them yet`)]
  return [...groups, ...shadow]
}

function minutesSince(ts: string, at: string): number {
  return Math.max(0, Math.round((Date.parse(at) - Date.parse(ts)) / MINUTE_MS))
}

export function slotsReading(facts: BusFacts): string {
  return facts.slots.length === 0 ? 'none in use' : facts.slots.map(slot => `${slot.queue} ${slot.used}${slot.total === null ? '' : `/${slot.total}`}`).join(', ')
}

export function queuedLines(facts: BusFacts, lore: Lore): string[] {
  const now = new Date(facts.at)
  return (facts.queued ?? []).map(standing => lore.boardServiceLine(QUEUED_ROLE, `#${standing.card}`, undefined, queuedLine(standing, now)))
}

export function pulseLines(facts: BusFacts, lore: Lore): string[] {
  const pulse = facts.pulse === null ? 'no pulse recorded' : `pulse ${minutesSince(facts.pulse, facts.at)} min ago`
  return [lore.boardServiceLine(BUS_ROLE, 'pulse', undefined, `${pulse} \u00B7 slots in use: ${slotsReading(facts)}`)]
}

export function progressBar(delivered: number, total: number): string {
  const filled = total === 0 ? 0 : Math.round(Math.min(delivered, total) / total * BAR_CELLS)
  return `[${BAR_DONE.repeat(filled)}${BAR_LEFT.repeat(BAR_CELLS - filled)}]`
}

export function hintLine(hint: Hint, lore: Lore): string {
  return lore.boardHint(hint.who, hint.command)
}

export function planHint(facts: BusFacts): Hint | null {
  return facts.goal === null && facts.cards.some(card => isLive(card) || (card.body && !card.closed && isQueued(card))) ? REGISTER_PLAN_HINT : null
}

export function goalLines(facts: BusFacts, lore: Lore): string[] {
  const { goal } = facts
  const hint = planHint(facts)
  if (hint !== null)
    return [lore.boardNoPlan(hintLine(hint, lore))]
  return goal === null ? [] : goal.plans.map(plan => `${progressBar(plan.delivered, plan.total)} ${planLine(plan, goal.backlog)}`)
}

export function waitHint(wait: OwnerWait): Hint {
  const command = ownerWaitCommand(wait, wait.command)
  return { who: wait.lifter === 'window' || windowCommandOf(command) !== null ? 'window' : 'owner', command }
}

export function liftedByTheWindow(wait: OwnerWait): boolean {
  return wait.lifter === 'window'
}

export function waitTarget(wait: OwnerWait): string | null {
  if (wait.pr !== null)
    return `PR #${wait.pr}`
  return wait.card === null ? null : `#${wait.card}`
}

export function waitAction(wait: OwnerWait, lore: Lore): string {
  return `${wait.text} \u00B7 ${hintLine(waitHint(wait), lore)}`
}

export type QuestionLines = (wait: OwnerWait, lore: Lore) => string[] | null

const NO_QUESTION_LINES: QuestionLines = () => null

function waitName(wait: OwnerWait, lore: Lore, asked: QuestionLines): string {
  const target = waitTarget(wait)
  const name = `${wait.id} ${wait.need}${target === null ? '' : ` ${target}`}`
  return asked(wait, lore) === null ? `${name} (${waitAction(wait, lore)})` : name
}

export function waitsLines(facts: BusFacts, lore: Lore, asked: QuestionLines = NO_QUESTION_LINES): string[] {
  const owners = facts.waits.filter(wait => !liftedByTheWindow(wait))
  const windows = facts.waits.filter(liftedByTheWindow)
  const questions = (waits: readonly OwnerWait[]): string[] => waits.flatMap(wait => asked(wait, lore) ?? [])
  const parts = [...facts.waitsStale === undefined ? [] : [facts.waitsStale], ...owners.map(wait => waitName(wait, lore, asked))]
  const ownerLines = parts.length === 0 ? [] : [lore.boardServiceLine(WAITS_ROLE, `${owners.length}`, undefined, parts.join(' \u00B7 ')), ...questions(owners)]
  return windows.length === 0 ? ownerLines : [...ownerLines, lore.boardServiceLine(WINDOW_WAITS_ROLE, `${windows.length}`, undefined, windows.map(wait => waitName(wait, lore, asked)).join(' \u00B7 ')), ...questions(windows)]
}

function tailStep(tail: BusTail): string {
  const at = tail.head === null ? '' : ` @ ${tail.head.slice(0, SHORT_SHA)}`
  return `marked drip, not counted in the verdict${tail.pr === null ? '' : ` of PR #${tail.pr}`}${at} · ${tail.finding}`
}

export function tailLines(facts: BusFacts, lore: Lore, all = false): string[] {
  const shown = new Set(backlogCards(facts.cards, facts.at, all).map(card => card.id))
  return (facts.tails ?? []).filter(tail => shown.has(tail.card)).map(tail => lore.boardServiceLine(TAIL_ROLE, `#${tail.card}`, undefined, tailStep(tail)))
}

function behindCardsLines(facts: BusFacts, lore: Lore): string[] {
  return facts.cardsStale === undefined ? [] : [lore.boardServiceLine(CARDS_ROLE, `${facts.cards.length}`, undefined, facts.cardsStale)]
}

export function flowHintLines(cards: BusCard[], lore: Lore): string[] {
  return cards.some(isLive) ? [] : [lore.boardFlowEmpty(hintLine(ADMIT_CARD_HINT, lore))]
}

export interface Screen {
  title: string
  lines: string[]
}

export interface Screens {
  screens: Screen[]
  footer: string
}

export function boardScreens(facts: BusFacts, lore: Lore, all = false, held: ReadonlyMap<number, string> = new Map(), asked: QuestionLines = NO_QUESTION_LINES): Screens {
  const standing = standingOf(facts, held)
  return {
    screens: [
      { title: lore.boardTabFlow, lines: [...goalLines(facts, lore), ...waitsLines(facts, lore, asked), ...tailLines(facts, lore, all), ...behindCardsLines(facts, lore), ...tallyLines(facts.cards), ...flowLines(facts.cards, lore), ...flowHintLines(facts.cards, lore)] },
      { title: lore.boardTabBacklog, lines: [...behindCardsLines(facts, lore), ...backlogLines(backlogCards(facts.cards, facts.at, all), lore, facts.cards, facts.waits, card => standingLine(card, facts, standing, lore))] },
      { title: lore.boardTabServices, lines: [...servicesLines(facts, lore), ...queuedLines(facts, lore), ...pulseLines(facts, lore), ...matrixLines(facts, lore), ...groupLines(facts, lore)] },
    ],
    footer: lore.boardFooter(facts.services.length, facts.failure ?? undefined, facts.reviewQueue),
  }
}

export function screenLines(facts: BusFacts, lore: Lore, all = false, held: ReadonlyMap<number, string> = new Map(), asked: QuestionLines = NO_QUESTION_LINES): string[] {
  const { screens, footer } = boardScreens(facts, lore, all, held, asked)
  return [...screens.flatMap(screen => [screen.title, ...screen.lines]), footer]
}
