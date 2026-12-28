import type { BusEventRow } from '../../core/ports/bus-contract.js'
import type { LaunchRepository } from '../../core/repositories/launch-repository.js'
import type { CardLife } from './card-lives.js'
import type { CardStartHold } from './card-start-holds.js'
import type { LaunchHost } from './host-gate.js'
import type { QueuedLaunch } from './launch-executor.js'
import type { CardHolder, LaunchCatch, MachineReader, QueuedView, StartableHold, TreeReader } from './launch-holds.js'
import type { OverlapVerdict } from './overlap.js'
import { existsSync } from 'node:fs'
import process from 'node:process'
import { isQueued } from '../../core/card/card-automaton.js'
import { cardHoldOn } from '../../core/card/card-hold.js'
import { CARD_CONTINUED, CARD_STARTED, CARD_STOPPED, COMMAND_EXECUTED } from '../../core/events/events.js'
import { thermalFree, UNREAD_THERMAL } from '../../ports/host-thermal.js'
import { cardLives, cardSet, droppedCards, fallCounts, FALLS_BEFORE_CUT, MERGED_CARDS, NO_LONGER_CANDIDATES, reviewDue, settledCards, withAssignedLanes } from './card-lives.js'
import { recordStartHolds } from './card-start-holds.js'
import { waitOnNeverMergingDependencies } from './dependency-alarms.js'
import { holderOf } from './holders.js'
import { repositoryLanes, startOrder } from './lane-assign.js'
import { cardsBeatingLive, dependencyHold, heldOutside, holdOf, holdReason, holdsOf, laneHeadHolds, laneHold, machineHere, machineHoldOf, noted, OPEN_LAUNCHES, OPEN_PR_CARDS, openPrNumbers, queuedView, recordLaneHolds, standingTrees, START_PICK, stoppedOutsideTouches } from './launch-holds.js'
import { overlapHold } from './overlap.js'
import { releaseScopeOf } from './release-scope.js'
import { sharedAppendFiles } from './shared-files.js'

export const PLANNED_STALL_MINUTES = 15
const MINUTE_MS = 60_000

export type LatestSessionStart = Pick<BusEventRow, 'id' | 'ts' | 'dedupe_key' | 'payload'> & { card_id: number, state: string }

export function latestSessionStarts(launches: LaunchRepository, held: (state: string, start: BusEventRow) => boolean): LatestSessionStart[] {
  const states = launches.cards().cardsWithAState()
  return launches.lastPerCard({ types: [CARD_STARTED, CARD_CONTINUED], withCard: true }).flatMap((start) => {
    const state = states.get(start.card_id!)
    return state !== undefined && held(state, start) ? [{ id: start.id, card_id: start.card_id!, ts: start.ts, dedupe_key: start.dedupe_key, payload: start.payload, state }] : []
  }).sort((a, b) => a.card_id - b.card_id)
}

export function commandRanSince(launches: LaunchRepository, cardId: number, command: string, since?: number): boolean {
  const ofTheCard = launches.slices().where({ card: cardId })
  return ofTheCard.where({ from: (since ?? ofTheCard.slice(CARD_STARTED, ['session'], 'last')[0]?.id ?? 0) + 1 }).slice(COMMAND_EXECUTED, ['command']).some(ran => ran.fields.command === command)
}

export function stopsWithCode(launches: LaunchRepository, cardId: number, code: string): number {
  return launches.slices().where({ card: cardId }).slice(CARD_STOPPED, ['code']).filter(stop => stop.fields.code === code).length
}

export interface LaunchCandidate { cardId: number, generation: string, continueIn?: string }

function continuedTree(life: CardLife, trees: Map<number, string>): { continueIn?: string } {
  const tree = life.contour === 'cheap' ? trees.get(life.cardId) : undefined
  return tree === undefined ? {} : { continueIn: tree }
}

export type OverlapCatch = (cardId: number, generation: string) => void

export interface StartableCard { cardId: number, admittedTs: string, hold: StartableHold }

export function startableCards(launches: LaunchRepository, treeLive: TreeReader = existsSync, now: () => number, shared: readonly string[] = sharedAppendFiles(), lanes: () => number = repositoryLanes(process.cwd()), machine: MachineReader = machineHere()): StartableCard[] {
  const view = queuedView(launches, treeLive, now(), shared, true)
  return view.queued
    .filter(life => view.unsatisfied(life.depends).length === 0)
    .map(life => ({ cardId: life.cardId, admittedTs: life.admittedTs, hold: startableHold(launches, life, view, shared, lanes(), machine) }))
}

function startableHold(launches: LaunchRepository, life: CardLife, view: QueuedView, shared: readonly string[], lanes: number, machine: MachineReader): StartableHold {
  const hold = holdOf(launches, life, view.holds, view.prNumbers, shared, lanes, machine)
  return hold.kind === 'none' && launches.bodyNotFoldedYet(life.cardId) ? { kind: 'unfolded' } : hold
}

export interface PlannedStall extends StartableCard {
  minutes: number
}

const minutesSince = (ts: string, nowMs: number): number => Math.floor((nowMs - Date.parse(ts)) / MINUTE_MS)
const showsAtOnce = (hold: StartableHold): boolean => hold.kind === 'machine' || hold.kind === 'lane-outside'

function startableStalls(launches: LaunchRepository, nowMs: number, treeLive: TreeReader, shared: readonly string[], lanes: () => number, machine: MachineReader): PlannedStall[] {
  return startableCards(launches, treeLive, () => nowMs, shared, lanes, machine)
    .map(card => ({ ...card, minutes: minutesSince(card.admittedTs, nowMs) }))
    .filter(card => card.minutes >= PLANNED_STALL_MINUTES || showsAtOnce(card.hold))
}

function heldSessions(launches: LaunchRepository, nowMs: number, machine: MachineReader): PlannedStall[] {
  return machine.waiting(launches.busName()).flatMap((waiter) => {
    const hold = machineHoldOf(machine, waiter)
    return hold === null ? [] : [{ cardId: waiter.cardId, admittedTs: waiter.since, hold, minutes: minutesSince(waiter.since, nowMs) }]
  })
}

export function plannedStalls(launches: LaunchRepository, nowMs: number, treeLive: TreeReader = existsSync, shared: readonly string[] = sharedAppendFiles(), lanes: () => number = repositoryLanes(process.cwd()), machine: MachineReader = machineHere()): PlannedStall[] {
  return [...startableStalls(launches, nowMs, treeLive, shared, lanes, machine), ...heldSessions(launches, nowMs, machine)]
}

const FELL_TWICE_HOLD: StartableHold = { kind: 'fell-twice' }
const HELD_BEFORE_ANY_OVERLAP: ReadonlySet<StartableHold['kind']> = new Set(['window', 'unclear', 'depends', 'dropped-depends'])

interface TickHolds {
  verdict: OverlapVerdict<CardHolder>
  lives: ReadonlyMap<number, CardLife>
  heldThisTick: ReadonlyMap<number, StartableHold>
}

function holdThisTick(launches: LaunchRepository, card: Pick<StartableCard, 'cardId' | 'hold'>, { verdict, lives, heldThisTick }: TickHolds): StartableHold {
  const overlap = HELD_BEFORE_ANY_OVERLAP.has(card.hold.kind) ? null : verdict.on(lives.get(card.cardId)!)
  return overlap === null ? heldThisTick.get(card.cardId) ?? card.hold : overlapHold(overlap, openPrNumbers(launches))
}

function logSkips(launches: LaunchRepository, onSkip: LaunchCatch['skipped'], tick: TickHolds, launching: ReadonlySet<number>, stalls: readonly StartableCard[], fallen: readonly CardLife[]): void {
  for (const life of fallen)
    onSkip(life.cardId, holdReason(FELL_TWICE_HOLD))
  for (const card of stalls) {
    const hold = holdThisTick(launches, card, tick)
    if (hold.kind !== 'slots' || launching.has(card.cardId))
      onSkip(card.cardId, holdReason(hold))
  }
}

function startHoldsOf(launches: LaunchRepository, view: QueuedView, tick: TickHolds, dropped: ReadonlySet<number>, shared: readonly string[], lanes: number, machine: MachineReader): CardStartHold[] {
  return view.queued.map((life) => {
    const hold = dependencyHold(life, dropped, view.unsatisfied) ?? startableHold(launches, life, view, shared, lanes, machine)
    const now = holdThisTick(launches, { cardId: life.cardId, hold }, tick)
    return { cardId: life.cardId, ...noted(launches, life, now.kind === 'slots' && hold.kind === 'machine' ? hold : now, view.holds, shared) }
  })
}

export function launchCandidates(launches: LaunchRepository, treeLive: TreeReader = existsSync, now: () => number, onOverlap: OverlapCatch | LaunchCatch = () => {}, shared: readonly string[] = sharedAppendFiles(), lanes: () => number = repositoryLanes(process.cwd()), machine: MachineReader = machineHere(), thermal: LaunchHost['thermal'] = UNREAD_THERMAL): LaunchCandidate[] {
  const lives = withAssignedLanes(launches, cardLives(launches))
  const inScope = releaseScopeOf(launches, lives)
  const laneLimit = lanes()
  const [unoccupied, level] = [machine.free(), thermal.level()]
  let free = thermalFree(unoccupied, level)
  const noSlotLeft: StartableHold = free < unoccupied ? { kind: 'thermal', level } : { kind: 'slots' }
  const merged = cardSet(launches, MERGED_CARDS)
  const settled = settledCards(launches, merged)
  const unsatisfied = launches.unsatisfiedDependencies()
  const launching = cardSet(launches, OPEN_LAUNCHES)
  const openPrs = cardSet(launches, OPEN_PR_CARDS)
  const trees = standingTrees(launches, treeLive)
  const beating = cardsBeatingLive(launches, now())
  const noLongerCandidates = cardSet(launches, NO_LONGER_CANDIDATES)
  const falls = fallCounts(launches)
  const fellTwice = (life: CardLife): boolean => (falls.get(life.cardId) ?? 0) >= FALLS_BEFORE_CUT
  const { verdict, busy: busyCards, heldByStalls } = holdsOf(launches, lives, merged, openPrs, beating, shared)
  const busy = [...busyCards]
  const chosen: LaunchCandidate[] = []
  const heldThisTick = new Map<number, StartableHold>()
  const open = [...lives.values()].filter(life => !noLongerCandidates.has(life.cardId))
  if ('stamp' in onOverlap)
    waitOnNeverMergingDependencies(launches, open.filter(life => isQueued(life, settled)), { dropped: droppedCards(launches), unsatisfied }, onOverlap.stamp)
  for (const life of START_PICK.firstToStart(open.sort(startOrder(open)))) {
    if (life.windowsToWork || fellTwice(life) || cardHoldOn(launches.holds(), life.cardId) !== null)
      continue
    if (reviewDue(life, settled)) {
      if (!launching.has(life.cardId) && free > 0) {
        free -= 1
        chosen.push({ cardId: life.cardId, generation: `${life.generation}:ghost-${life.freeRow}` })
      }
      continue
    }
    if (launching.has(life.cardId)) {
      if (verdict.of(life.cardId) !== null)
        onOverlap(life.cardId, life.generation)
      continue
    }
    if (!inScope(life) || !isQueued(life, settled) || unsatisfied(life.depends).length > 0 || heldOutside(life, openPrs, trees, beating))
      continue
    const held = (START_PICK.startsFirst(life.priority) ? null : laneHold(launches, life, laneLimit, busy, heldByStalls, shared)) ?? stoppedOutsideTouches(launches, life.cardId)
    if (held !== null) {
      heldThisTick.set(life.cardId, held)
      continue
    }
    if (launches.bodyNotFoldedYet(life.cardId))
      continue
    const started = holderOf(life, life.task, false)
    if (verdict.claim(life, free > 0 ? started : null) !== null) {
      onOverlap(life.cardId, life.generation)
      continue
    }
    if (free <= 0) {
      heldThisTick.set(life.cardId, noSlotLeft)
      continue
    }
    free -= 1
    busy.push(started)
    chosen.push({ cardId: life.cardId, generation: launches.generationQueuedBy(life.generation, settled, life.cardId), ...continuedTree(life, trees) })
  }
  const starting = new Set(chosen.map(candidate => candidate.cardId))
  const fallen = open.filter(life => fellTwice(life) && isQueued(life, settled))
  const tick: TickHolds = { verdict, lives, heldThisTick }
  if ('skipped' in onOverlap)
    logSkips(launches, onOverlap.skipped, tick, launching, startableStalls(launches, now(), treeLive, shared, lanes, machine).filter(card => !starting.has(card.cardId)), fallen)
  if ('stamp' in onOverlap) {
    const held = startHoldsOf(launches, queuedView(launches, treeLive, now(), shared, true), tick, droppedCards(launches), shared, laneLimit, machine).filter(card => !starting.has(card.cardId))
    recordStartHolds(launches, [...held, ...fallen.map(life => ({ cardId: life.cardId, hold: FELL_TWICE_HOLD }))], onOverlap.stamp)
    recordLaneHolds(launches, laneHeadHolds(launches, treeLive, now, shared, lanes, machine).filter(head => !starting.has(head.cardId)), onOverlap.stamp)
  }
  return chosen
}

export function launchTasks(launches: LaunchRepository, now: () => number, onOverlap?: OverlapCatch, host?: LaunchHost): QueuedLaunch[] {
  return launchCandidates(launches, undefined, now, onOverlap, undefined, host?.lanes, host?.machine, host?.thermal).map(({ cardId, generation }) => ({ queue: 'launch', cardId, generation }))
}

export const launchLeaseOrder = (launches: LaunchRepository, lives = cardLives(launches)): { onePerCard: boolean, firstCards: number[] } => ({ onePerCard: false, firstCards: START_PICK.firstLeases([...cardSet(launches, OPEN_LAUNCHES)], cardId => lives.get(cardId)?.priority ?? null) })

export function launchSource<Bus>(launchesOf: (bus: Bus) => LaunchRepository, now: () => number): { queue: 'launch', enqueue: (bus: Bus) => QueuedLaunch[] } {
  return { queue: 'launch', enqueue: bus => launchTasks(launchesOf(bus), now) }
}
