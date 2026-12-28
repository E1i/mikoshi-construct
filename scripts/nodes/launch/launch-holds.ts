import type { Priority } from '../../../src/card/parking.js'
import type { ShiftTask } from '../../../src/card/task-file.js'
import type { UnsatisfiedDependencies } from '../../core/card/card-automaton.js'
import type { SessionStopCode } from '../../core/card/card-hold.js'
import type { BusEventRow } from '../../core/ports/bus-contract.js'
import type { PrRow } from '../../core/pr/pr-readings.js'
import type { MachineClaimant, MachineHold, MachineSessions } from '../../core/quality/machine-sessions.js'
import type { LaunchRepository, LaunchSlices } from '../../core/repositories/launch-repository.js'
import type { CardLife, CardRead } from './card-lives.js'
import type { Holder } from './holders.js'
import type { Narrowing, OverlapHold } from './overlap.js'
import type { OwnerWaitingOverlap, ReleasedPr } from './owner-waiting-pr.js'
import type { ConceptWidening } from './tree-pr-widening.js'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import process from 'node:process'
import { PRIORITIES, WINDOW_WHO } from '../../../src/card/parking.js'
import { isQueued } from '../../core/card/card-automaton.js'
import { cardHoldOn, outsideTouchesReason, pathsStillOutsideOn, SESSION_STOP_CODES } from '../../core/card/card-hold.js'
import { CARD_CONTINUED, CARD_SESSION_ENDED, CARD_STARTED, CARD_STOPPED, CARD_WAITING, DECISION_RECORDED, LANE_HELD, OUTSIDE_TOUCHES, OWNER_WAIT_OPENED, QUESTION_OWNER, SESSION_HEARTBEAT, TASK_COMPLETED, TASK_EXPIRED, TASK_FAILED } from '../../core/events/events.js'
import { machineHoldLine, machineSessions } from '../../core/quality/machine-sessions.js'
import { matchGlob } from '../../policy/shredder/glob.js'
import { OWNER_MERGES } from '../../policy/touch-scope.js'
import { ownerGlobs } from '../../policy/widening.js'
import { pidAlive } from '../../quality/pid-alive.js'
import { beatsLive } from '../../supervisor/liveness-sites.js'
import { ARCHIVED_CARDS, cardLives, cardSet, cardsInStates, droppedCards, fallCounts, FALLS_BEFORE_CUT, MERGED_CARDS, NO_LONGER_CANDIDATES, runs, settledCards, withAssignedLanes } from './card-lives.js'
import { dependsReach, holderOf, HoldRule, pullRequestHold, unclearField } from './holders.js'
import { chainLaneNumber, derivedLeftOutBy, heldByStall, ownerMergeHolders, releaseRankOf, repositoryLanes, stalledCards, startOrder } from './lane-assign.js'
import { overlapHold, overlapPath, OverlapVerdict } from './overlap.js'
import { noteIn, overlapsWithReleased, ownerWaitingNote, ownerWaitingPrs } from './owner-waiting-pr.js'
import { releaseScopeOf } from './release-scope.js'
import { sharedAppendFiles } from './shared-files.js'
import { StartPick } from './start-pick.js'
import { CONCEPT_RULES, conceptWidening, isNewFile } from './tree-pr-widening.js'

export const HELD_AT_THE_EXIT = 'held'
const HOLDS = new HoldRule(PRIORITIES)
export const START_PICK = new StartPick(PRIORITIES[0])

const OPEN_TASK_STATES: readonly string[] = ['queued', 'leased']
const SESSION_STARTS: readonly string[] = [CARD_STARTED, CARD_CONTINUED]
const TASK_ENDS: readonly string[] = [TASK_COMPLETED, TASK_FAILED, TASK_EXPIRED]
const SESSION_JOURNAL: readonly string[] = [SESSION_HEARTBEAT, ...SESSION_STARTS, ...TASK_ENDS, CARD_STOPPED, CARD_SESSION_ENDED]

const openCardPrs = (launches: LaunchRepository): PrRow[] => launches.pullRequests().filter(row => row.state === 'open' && row.card_id !== null)
export const OPEN_LAUNCHES: CardRead = launches => launches.tasksOfQueue('launch').filter(task => OPEN_TASK_STATES.includes(task.state)).map(task => task.card_id)
export const OPEN_PR_CARDS: CardRead = launches => openCardPrs(launches).map(row => row.card_id!)
const ENDED_CARDS = cardsInStates(['dropped', 'closed', 'merged', 'stopped'])

export type TreeReader = (worktree: string) => boolean

export interface HeldSessionStop { code: SessionStopCode, stop: number, paths: string[] }

const stopCodeOf = (value: unknown): SessionStopCode | null => SESSION_STOP_CODES.find(code => code === value) ?? null
const strings = (value: unknown): string[] => Array.isArray(value) ? value.filter((each): each is string => typeof each === 'string') : []

function ownerPathHere(): (file: string) => boolean {
  try {
    const globs = ownerGlobs(readFileSync(join(process.cwd(), OWNER_MERGES), 'utf8'))
    return file => globs.some(glob => matchGlob(glob, file))
  }
  catch {
    return () => true
  }
}

export function ruledOnTheCard(launches: LaunchRepository, cardId: number, outside: readonly string[]): ConceptWidening & { admission: number | null } {
  const body = outside.length === 0 ? null : launches.cards().admittedBodyOf(cardId)
  if (body === null)
    return { widened: [], outside: [...outside], admission: null }
  return { ...conceptWidening(outside, { touches: strings(body.touches), creates: strings(body.creates), ownerPath: ownerPathHere() }, CONCEPT_RULES), admission: body.admission_event_id }
}

export function ruledOnTheAsked(launches: LaunchRepository, cardId: number, worktree: string, asked: { widen: readonly string[], dropped: readonly string[] }): ReturnType<typeof ruledOnTheCard> & { dropped: string[] } {
  const [existing, missing] = [ruledOnTheCard(launches, cardId, asked.widen), ruledOnTheCard(launches, cardId, asked.dropped)]
  const isNew = (file: string): boolean => isNewFile(worktree, file)
  return { widened: [...existing.widened, ...missing.widened.filter(isNew)], outside: [...existing.outside, ...missing.outside], dropped: missing.widened.filter(file => !isNew(file)), admission: existing.admission ?? missing.admission }
}

function decidedOnTheCardSince(slices: LaunchSlices, cardId: number, stop: number): boolean {
  return slices.where({ from: stop + 1 }).slice(DECISION_RECORDED, ['scope']).some(decided => Array.isArray(decided.fields.scope) && decided.fields.scope.includes(cardId))
}

function questionStillOpen(launches: LaunchRepository, slices: LaunchSlices, cardId: number, stop: number): boolean {
  if (decidedOnTheCardSince(slices, cardId, stop))
    return false
  const closed = new Set(launches.cards().closedWaitsOfCard(cardId).map(wait => wait.id))
  const openedSince = slices.where({ from: stop + 1 }).where({ card: cardId }).slice(OWNER_WAIT_OPENED, ['id'])
  return openedSince.some(opened => !closed.has(String(opened.fields.id)))
}

export function heldSessionStop(launches: LaunchRepository, cardId: number): HeldSessionStop | null {
  const slices = launches.slices()
  const latest = slices.where({ card: cardId }).slice(CARD_STOPPED, ['code', 'paths', 'reason'], 'last')[0]
  const stopCode = stopCodeOf(latest?.fields.code)
  if (latest === undefined || stopCode === null)
    return null
  const named = strings(latest.fields.paths)
  if (stopCode === OUTSIDE_TOUCHES) {
    const uncovered = pathsStillOutsideOn(launches.holds(), cardId, latest.id, named)
    const { outside } = ruledOnTheCard(launches, cardId, uncovered)
    const ownersMatter = uncovered.length > 0 && latest.fields.reason === QUESTION_OWNER && questionStillOpen(launches, slices, cardId, latest.id)
    return outside.length === 0 && !ownersMatter ? null : { code: stopCode, stop: latest.id, paths: outside.length === 0 ? uncovered : outside }
  }
  return questionStillOpen(launches, slices, cardId, latest.id) ? { code: stopCode, stop: latest.id, paths: named } : null
}

export function heldStopLine(cardId: number, held: HeldSessionStop): string {
  const why = held.code === OUTSIDE_TOUCHES ? `its touches still miss ${held.paths.join(', ')}, so it waits for intake to widen them, or for a decision bound to the card or the owner's word closing its wait that no widening is needed` : 'the question it stopped on is still open, so it waits for the decision or the owner wait to close'
  return `${held.code}: card #${cardId} is not launched again since stop ${held.stop}: ${why}`
}

export type CardHolder = Holder<ShiftTask, Priority>

export function standingTrees(launches: LaunchRepository, treeLive: TreeReader): Map<number, string> {
  const started = launches.events({ types: [CARD_STARTED], withCard: true }).flatMap(row => typeof row.data?.worktree === 'string' ? [[row.card_id!, row.data.worktree] as const] : [])
  return new Map(started.filter(([, worktree]) => treeLive(worktree)))
}

function sessionEndedBy(row: BusEventRow, journal: readonly BusEventRow[]): unknown {
  if (row.type === CARD_SESSION_ENDED)
    return row.data?.session
  return row.type === CARD_STOPPED ? journal.filter(start => start.id < row.id && SESSION_STARTS.includes(start.type)).at(-1)?.data?.session : undefined
}

function hasALiveSession(launches: LaunchRepository, cardId: number, nowMs: number): boolean {
  const journal = launches.events({ card: cardId, types: SESSION_JOURNAL })
  const beats = journal.filter(row => row.type === SESSION_HEARTBEAT)
  const lastBeats = new Map(beats.map(beat => [beat.data?.session, beat]))
  return [...lastBeats].some(([session, last]) => {
    if (!beatsLive(last.ts, nowMs))
      return false
    const taskKey = beats.filter(beat => beat.data?.session === session && typeof beat.data?.task_key === 'string').at(-1)?.data?.task_key
    const ends = (row: BusEventRow): boolean => TASK_ENDS.includes(row.type) ? taskKey !== undefined && row.data?.task_key === taskKey : session !== undefined && sessionEndedBy(row, journal) === session
    return !journal.some(row => row.id > last.id && ends(row))
  })
}

export function cardsBeatingLive(launches: LaunchRepository, nowMs: number): Set<number> {
  const fresh = launches.lastPerCard({ types: [SESSION_HEARTBEAT], withCard: true }).filter(row => beatsLive(row.ts, nowMs))
  return new Set(fresh.map(row => row.card_id!).filter(cardId => hasALiveSession(launches, cardId, nowMs)))
}

export function heldOutside(life: CardLife, openPrs: Set<number>, trees: Map<number, string>, beating: Set<number>): boolean {
  return openPrs.has(life.cardId) || (life.contour === 'cheap' && trees.has(life.cardId) && beating.has(life.cardId))
}

export interface LaunchCatch {
  (cardId: number, generation: string): void
  skipped: (cardId: number, reason: string) => void
  stamp: { ts: string, actor: string }
}

export interface Holds {
  verdict: OverlapVerdict<CardHolder>
  busy: CardHolder[]
  heldByStalls: Map<string, CardHolder[]>
  launching: ReadonlySet<number>
  releasedPrs: ReleasedPr[]
}

function launchHeldByItsQuestion(launches: LaunchRepository, cardId: number, beating: ReadonlySet<number>): boolean {
  return !beating.has(cardId) && heldSessionStop(launches, cardId) !== null
}

export function holdsOf(launches: LaunchRepository, lives: ReadonlyMap<number, CardLife>, merged: ReadonlySet<number>, openPrs: ReadonlySet<number>, beating: ReadonlySet<number>, shared: readonly string[]): Holds {
  const archived = cardSet(launches, ARCHIVED_CARDS)
  const launching = new Set([...cardSet(launches, OPEN_LAUNCHES)].filter(cardId => !archived.has(cardId)))
  const ended = cardSet(launches, ENDED_CARDS)
  const stalled = new Set(stalledCards(launches).map(stall => stall.cardId))
  const waitingOnOwner = ownerMergeHolders(launches)
  const ownerWaiting = ownerWaitingPrs(launches)
  const holds: Omit<Holds, 'verdict'> = { busy: [], heldByStalls: new Map(), launching, releasedPrs: [] }
  const [holders, queuedLaunches]: [CardHolder[], [CardLife, CardHolder][]] = [[], []]
  for (const life of [...lives.values()].filter(each => !archived.has(each.cardId))) {
    const running = runs(life) && !merged.has(life.cardId) && !ended.has(life.cardId)
    const launchHolds = launching.has(life.cardId) && !launchHeldByItsQuestion(launches, life.cardId, beating)
    const holding = running || launchHolds || openPrs.has(life.cardId)
    const isStalled = life.lane !== null && stalled.has(life.cardId)
    if (!holding && !isStalled)
      continue
    const cardHeld = cardHoldOn(launches.holds(), life.cardId) !== null
    const sessionless = !launchHolds && !beating.has(life.cardId)
    const { task, holdsLane } = pullRequestHold(life.task, openPrs.has(life.cardId), life.diff, sessionless)
    const waiting = ownerWaiting.get(life.cardId)
    if (sessionless && openPrs.has(life.cardId) && (cardHeld || waiting !== undefined)) {
      holds.releasedPrs.push(...(waiting === undefined ? [] : [{ ...waiting, task }]))
      continue
    }
    const holder = holderOf(life, task, waitingOnOwner.has(life.cardId) || cardHeld, sessionless ? dependsReach(life.cardId, lives) : undefined)
    if (isStalled)
      holds.heldByStalls.set(life.lane!, [...(holds.heldByStalls.get(life.lane!) ?? []), holder])
    else if (life.lane !== null && holdsLane)
      holds.busy.push(holder)
    if (launchHolds && !running && !openPrs.has(life.cardId))
      queuedLaunches.push([life, holder])
    else if (holding)
      holders.push(holder)
  }
  const verdict = new OverlapVerdict(holders, (holder, claimant) => HOLDS.holdsAgainst(holder, claimant), shared, derivedLeftOutBy(launches))
  const order = startOrder([...lives.values()])
  queuedLaunches.sort(([a], [b]) => order(a, b)).forEach(([life, holder]) => verdict.claim(life, holder))
  return { ...holds, verdict }
}

export type StartableHold
  = OverlapHold
    | { kind: 'lane', cardId: number, lane: string }
    | { kind: 'slots' }
    | { kind: 'launching' }
    | { kind: 'unfolded' }
    | { kind: 'window' }
    | { kind: 'unclear', field: string }
    | { kind: 'none' }
    | ({ kind: 'machine' } & MachineHold)
    | { kind: 'lane-outside', lane: string, lanes: number }
    | { kind: 'depends', depends: number }
    | { kind: 'dropped-depends', dropped: number }
    | { kind: 'outside-touches', stop: number, paths: string[] }
    | { kind: 'fell-twice' }
    | { kind: 'thermal', level: string }

export type MachineReader = Pick<MachineSessions, 'free' | 'held' | 'waiting'>
export const machineHere = (): MachineReader => machineSessions(pidAlive)
export const freeMachineSlots = (): number => machineHere().free()

export const UNEXPLAINED_HOLD = 'no holder found: it can start and has not, and the scheduler names no reason'
export const FELL_TWICE = `fell twice: cut the task into sub-cards (architecture/window.md § Two falls cut the task); no launch starts it again, the owner's launch included`

export function holdReason(hold: StartableHold): string {
  switch (hold.kind) {
    case 'machine':
      return machineHoldLine(hold)
    case 'lane-outside':
      return `${hold.lane} is outside the ${hold.lanes} lanes this repository runs; the card starts once it is moved into a lane within that count or the count grows`
    case 'open-pr':
      return `overlap with open PR #${hold.pr} on ${hold.path}`
    case 'session':
      return `overlap with the session of #${hold.cardId} on ${hold.path}`
    case 'lane':
      return `#${hold.cardId} at the head of ${hold.lane}`
    case 'slots':
      return 'every session slot of the machine is taken'
    case 'launching':
      return 'its launch is queued and waits for the launch node to take it'
    case 'unfolded':
      return 'its admitted body is not folded into the bus yet'
    case 'window':
      return `who: ${WINDOW_WHO}, so the shift does not take it; the window starts it or hands it to the shift`
    case 'unclear':
      return `who: ${WINDOW_WHO}, held by its unclear field: ${hold.field}`
    case 'none':
      return UNEXPLAINED_HOLD
    case 'depends':
      return `its dependency #${hold.depends} is not merged yet`
    case 'dropped-depends':
      return `its dependency #${hold.dropped} is dropped, so it never launches until its depends are amended or it is dropped`
    case 'outside-touches':
      return `${outsideTouchesReason(hold.stop, hold.paths)}; it starts once intake widens its touches, or a decision bound to the card or the owner's word closing its wait says no widening is needed`
    case 'fell-twice':
      return FELL_TWICE
    case 'thermal':
      return `thermal pressure ${hold.level} keeps the free session slots of the machine back; the card starts once the level falls back or more slots free up`
  }
}

export const unexplainedStall = (line: string): boolean => line.endsWith(UNEXPLAINED_HOLD)

export function openPrNumbers(launches: LaunchRepository): Map<number, number> {
  return new Map(openCardPrs(launches).reverse().map(row => [row.card_id!, row.pr]))
}

function outsideTheLanes(lane: string | null, lanes: number): boolean {
  const number = lane === null ? null : chainLaneNumber(lane)
  return number !== null && number > lanes
}

export function machineHoldOf(machine: MachineReader, waiter: MachineClaimant | null = null): StartableHold | null {
  const held = machine.held(waiter)
  return held === null ? null : { kind: 'machine', ...held }
}

function windowHold(life: CardLife): StartableHold {
  const field = unclearField(life.task)
  return field === null ? { kind: 'window' } : { kind: 'unclear', field }
}

function residualHold(life: CardLife, holds: Holds, machine: MachineReader): StartableHold {
  if (holds.launching.has(life.cardId))
    return { kind: 'launching' }
  return machineHoldOf(machine) ?? (machine.free() <= 0 ? { kind: 'slots' } : { kind: 'none' })
}

export function stoppedOutsideTouches(launches: LaunchRepository, cardId: number): StartableHold | null {
  const held = heldSessionStop(launches, cardId)
  return held?.code === OUTSIDE_TOUCHES ? { kind: 'outside-touches', stop: held.stop, paths: held.paths } : null
}

export function holdOf(launches: LaunchRepository, life: CardLife, holds: Holds, openPrs: ReadonlyMap<number, number>, shared: readonly string[], lanes: number, machine: MachineReader): StartableHold {
  if (life.windowsToWork)
    return windowHold(life)
  const stopped = stoppedOutsideTouches(launches, life.cardId)
  if (stopped !== null)
    return stopped
  const overlap = holds.verdict.on(life)
  if (overlap !== null)
    return overlapHold(overlap, openPrs)
  return (START_PICK.startsFirst(life.priority) ? null : laneHold(launches, life, lanes, holds.busy, holds.heldByStalls, shared)) ?? residualHold(life, holds, machine)
}

function narrowedBy<C extends { task: ShiftTask | null }>(narrow: Narrowing, card: C): C {
  return card.task === null ? card : { ...card, task: narrow(card.task) }
}

export function laneHold(launches: LaunchRepository, life: CardLife, lanes: number, busy: readonly CardHolder[], heldByStalls: ReadonlyMap<string, CardHolder[]>, shared: readonly string[]): StartableHold | null {
  if (life.lane === null)
    return null
  if (outsideTheLanes(life.lane, lanes))
    return { kind: 'lane-outside', lane: life.lane, lanes }
  const narrow = derivedLeftOutBy(launches)
  const stalling = (heldByStalls.get(life.lane) ?? []).find(holder => HOLDS.holdsAgainst(holder, life) && heldByStall(narrowedBy(narrow, life), [narrowedBy(narrow, holder)], shared))
  const keeping = stalling ?? busy.find(holder => holder.lane === life.lane && holder.cardId !== life.cardId && HOLDS.holdsAgainst(holder, life))
  return keeping === undefined ? null : { kind: 'lane', cardId: keeping.cardId, lane: life.lane }
}

export interface HeldExit { cardId: number, startKey: string, session: string, exited: string }

export function waitHeldAtTheExit(launches: LaunchRepository, ts: string, actor: string, exit: HeldExit): boolean {
  const hold = cardHoldOn(launches.holds(), exit.cardId)
  if (hold === null)
    return false
  const detail = `${exit.exited}; ${hold}, so no session continues from it until the hold is released`
  launches.append({ ts, type: CARD_WAITING, actor, cardId: exit.cardId, pr: null, head: null, dedupeKey: `${CARD_WAITING}:${HELD_AT_THE_EXIT}:${exit.startKey}`, payload: { reason: HELD_AT_THE_EXIT, session: exit.session, detail }, legacy: false })
  return true
}

export function startHold(launches: LaunchRepository, cardId: number, lanes: number, machine: MachineReader, nowMs: number, shared: readonly string[] = sharedAppendFiles()): StartableHold | null {
  const lives = withAssignedLanes(launches, cardLives(launches))
  const [life, merged] = [lives.get(cardId), cardSet(launches, MERGED_CARDS)]
  if (life !== undefined && !START_PICK.startsFirst(life.priority) && outsideTheLanes(life.lane, lanes) && isQueued(life, settledCards(launches, merged)))
    return { kind: 'lane-outside', lane: life.lane!, lanes }
  const overlap = holdsOf(launches, lives, merged, cardSet(launches, OPEN_PR_CARDS), cardsBeatingLive(launches, nowMs), shared).verdict.of(cardId)
  return overlap === null ? machineHoldOf(machine) : overlapHold(overlap, openPrNumbers(launches))
}

export interface QueuedView {
  queued: CardLife[]
  unsatisfied: UnsatisfiedDependencies
  holds: Holds
  prNumbers: Map<number, number>
}

export function queuedView(launches: LaunchRepository, treeLive: TreeReader, nowMs: number, shared: readonly string[], withWindowCards = false): QueuedView {
  const lives = withAssignedLanes(launches, cardLives(launches))
  const merged = cardSet(launches, MERGED_CARDS)
  const settled = settledCards(launches, merged)
  const openPrs = cardSet(launches, OPEN_PR_CARDS)
  const trees = standingTrees(launches, treeLive)
  const beating = cardsBeatingLive(launches, nowMs)
  const noLongerCandidates = cardSet(launches, NO_LONGER_CANDIDATES)
  const falls = fallCounts(launches)
  const queued = [...lives.values()].filter(releaseScopeOf(launches, lives)).filter(life => !noLongerCandidates.has(life.cardId) && (withWindowCards || !life.windowsToWork) && (falls.get(life.cardId) ?? 0) < FALLS_BEFORE_CUT && isQueued(life, settled) && !heldOutside(life, openPrs, trees, beating) && cardHoldOn(launches.holds(), life.cardId) === null)
  return { queued, unsatisfied: launches.unsatisfiedDependencies(), holds: holdsOf(launches, lives, merged, openPrs, beating, shared), prNumbers: openPrNumbers(launches) }
}

export interface NotedHold { hold: StartableHold, note?: string }

export interface LaneHeadHold extends NotedHold { lane: string, cardId: number }

export function noted(launches: LaunchRepository, life: CardLife, hold: StartableHold, holds: Holds, shared: readonly string[]): NotedHold {
  const note = hold.kind === 'none' ? '' : ownerWaitingNote(overlapsWithReleased(life, holds.releasedPrs, shared, derivedLeftOutBy(launches)))
  return { hold, ...(note === '' ? {} : { note }) }
}

export function dependencyHold(life: CardLife, dropped: ReadonlySet<number>, unsatisfied: QueuedView['unsatisfied']): StartableHold | null {
  const droppedParent = life.depends.find(parent => dropped.has(parent))
  if (droppedParent !== undefined)
    return { kind: 'dropped-depends', dropped: droppedParent }
  const open = unsatisfied(life.depends)[0]
  return open === undefined ? null : { kind: 'depends', depends: open }
}

export function laneHeadHolds(launches: LaunchRepository, treeLive: TreeReader = existsSync, now: () => number, shared: readonly string[] = sharedAppendFiles(), lanes: () => number = repositoryLanes(process.cwd()), machine: MachineReader = machineHere()): LaneHeadHold[] {
  const [view, dropped, laneLimit] = [queuedView(launches, treeLive, now(), shared), droppedCards(launches), lanes()]
  const laned = view.queued.filter(life => life.lane !== null)
  const [order, release] = [startOrder(laned), releaseRankOf(launches, laned.map(life => life.cardId))]
  const queue = laned.sort((a, b) => release(a.cardId) - release(b.cardId) || order(a, b)).map(life => ({ life, hold: dependencyHold(life, dropped, view.unsatisfied) ?? holdOf(launches, life, view.holds, view.prNumbers, shared, laneLimit, machine) }))
  return [...new Set(queue.map(each => each.life.lane!))].map((lane) => {
    const earliest = queue.filter(each => each.life.lane === lane && release(each.life.cardId) === release(queue.find(first => first.life.lane === lane)!.life.cardId))
    const head = earliest.find(each => each.hold.kind === 'none') ?? earliest[0]!
    return { lane, cardId: head.life.cardId, ...noted(launches, head.life, head.hold, view.holds, shared) }
  })
}

interface RecordedLaneHold {
  id: number
  card: unknown
  hold: unknown
  reason: unknown
}

function recordedLaneHolds(launches: LaunchRepository): Map<string, RecordedLaneHold> {
  const latest = new Map<string, RecordedLaneHold>()
  for (const held of launches.slices().slice(LANE_HELD, ['lane', 'card', 'hold', 'reason'])) {
    if (typeof held.fields.lane === 'string')
      latest.set(held.fields.lane, { id: held.id, card: held.fields.card ?? null, hold: held.fields.hold ?? null, reason: held.fields.reason ?? null })
  }
  return latest
}

export const notedReason = ({ hold, note }: NotedHold): string => `${holdReason(hold)}${note ?? ''}`

export function sameNotedHold(recorded: { hold: unknown, reason: unknown }, held: NotedHold): boolean {
  return recorded.hold === held.hold.kind && (held.hold.kind === 'machine' ? noteIn(recorded.reason) === (held.note ?? '') : recorded.reason === notedReason(held))
}

function sameLaneHold(recorded: RecordedLaneHold | undefined, head: LaneHeadHold | undefined): boolean {
  if (recorded === undefined || head === undefined)
    return head === undefined && (recorded === undefined || recorded.card === null)
  return recorded.card === head.cardId && sameNotedHold(recorded, head)
}

export function recordLaneHolds(launches: LaunchRepository, heads: readonly LaneHeadHold[], stamp: LaunchCatch['stamp']): void {
  const recorded = recordedLaneHolds(launches)
  const current = new Map(heads.map(head => [head.lane, head]))
  for (const lane of new Set([...recorded.keys(), ...current.keys()])) {
    const [before, head] = [recorded.get(lane), current.get(lane)]
    if (sameLaneHold(before, head))
      continue
    const payload = head === undefined ? { lane, card: null, hold: null, reason: null } : { lane, card: head.cardId, hold: head.hold.kind, reason: notedReason(head) }
    launches.append({ ts: stamp.ts, type: LANE_HELD, actor: stamp.actor, cardId: head?.cardId ?? null, pr: null, head: null, dedupeKey: `${LANE_HELD}:${lane}:${before?.id ?? 0}`, payload, legacy: false })
  }
}

export interface QuestionReleasedOverlap {
  cardId: number
  stopped: number
  path: string
  waits: string[]
}

function openWaitsOf(launches: LaunchRepository, cardId: number): string[] {
  return launches.cards().openOwnerWaits().filter(wait => wait.card === cardId).map(wait => wait.id)
}

export function questionReleasedOverlaps(launches: LaunchRepository, nowMs: number, shared: readonly string[] = sharedAppendFiles()): QuestionReleasedOverlap[] {
  const lives = cardLives(launches)
  const beating = cardsBeatingLive(launches, nowMs)
  const settled = settledCards(launches, cardSet(launches, MERGED_CARDS))
  const released = [...cardSet(launches, OPEN_LAUNCHES)].filter(cardId => launchHeldByItsQuestion(launches, cardId, beating)).flatMap(cardId => lives.get(cardId) ?? [])
  return released.flatMap(stopped => [...lives.values()]
    .filter(life => life.cardId !== stopped.cardId && isQueued(life, settled))
    .flatMap(life => [overlapPath(life.task, stopped.task, shared, derivedLeftOutBy(launches))].filter(path => path !== null).map(path => ({ cardId: life.cardId, stopped: stopped.cardId, path, waits: openWaitsOf(launches, stopped.cardId) }))))
}

export function ownerWaitingOverlaps(launches: LaunchRepository, nowMs: number, shared: readonly string[] = sharedAppendFiles()): OwnerWaitingOverlap[] {
  const [lives, merged] = [cardLives(launches), cardSet(launches, MERGED_CARDS)]
  const settled = settledCards(launches, merged)
  const { releasedPrs } = holdsOf(launches, lives, merged, cardSet(launches, OPEN_PR_CARDS), cardsBeatingLive(launches, nowMs), shared)
  return [...lives.values()].filter(life => isQueued(life, settled)).flatMap(life => overlapsWithReleased(life, releasedPrs, shared, derivedLeftOutBy(launches)))
}

export function questionReleasedLine(overlap: QuestionReleasedOverlap): string {
  const question = overlap.waits.length === 0 ? 'its question' : `its question ${overlap.waits.join(', ')}`
  return `#${overlap.cardId} overlaps #${overlap.stopped} on ${overlap.path}: #${overlap.stopped} waits on ${question} with no live session, so its queued launch holds none of its touches`
}
