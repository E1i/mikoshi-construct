import type { CardReads } from '../../../scripts/core/card/card-reads.js'
import type { PlanRow } from '../../../scripts/core/plan/plan-readings.js'
import type { Lore } from '../../ui/lore/index.js'
import type { BusDb } from '../cost/bus.js'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import process from 'node:process'
import { OPEN_PLAN, TERMINAL_LANES } from '../../../scripts/core/events/events.js'
import { holdsPlans, plans, releases } from '../../../scripts/core/plan/plan-readings.js'
import { all as allPrs } from '../../../scripts/core/pr/pr-readings.js'

export const RELEASE_STAGES = ['queued', 'in_progress', 'review', 'delivered'] as const
const RECENT_HOURS = 24
const HOUR_MS = 3_600_000
export const MARK_WORDS: Readonly<Record<CardMark, string>> = { delivered: 'merged', in_progress: 'in work', review: 'review', queued: 'queue', dropped: 'dropped' }
const LINE_STAGES: readonly ReleaseStage[] = ['in_progress', 'review', 'queued']
const MERGED = 'merged'
const DROPPED_STATES = new Set(['dropped', 'closed'])
const REVIEW_STATES = new Set(['in_review', 'ready'])
const REVIEW_QUEUES = new Set(['review', 'merge'])
const WORK_STATES = new Set(['running', 'changes', 'stopped'])
const WORK_QUEUES = new Set(['answer'])
export const GATE_DUE = 'due'
export const GATE_OPEN = 'open'
export const RATCHET_FILE = 'contract/ratchet.json'
const RATCHET_PARAMETER_KEYS = new Set(['threshold'])
const RATCHET_PARAMETER_PREFIXES = ['lines-scope:']
const NOT_FOUND = 'ENOENT'

export type ReleaseStage = typeof RELEASE_STAGES[number]
export const DROPPED = 'dropped'
export type CardMark = typeof DROPPED | ReleaseStage

export type OwnerWaitNeed = 'decision' | 'merge' | 'command'

export interface OpenTask {
  card_id: number
  queue: string
}

export interface GoalBusReads {
  tasksInStates: (states: readonly string[]) => readonly OpenTask[]
  stampsAmong: (ids: readonly number[]) => Map<number, string | null>
}

export type RatchetReading
  = | { status: 'read', rows: Readonly<Record<string, number>> }
    | { status: 'absent' }
    | { status: 'unreadable', reason: string }

export interface CardPorts {
  busReads: (db: BusDb) => GoalBusReads
  cardReads: (db: BusDb) => CardReads<OwnerWaitNeed>
  ratchet?: () => RatchetReading
}

export interface ReleaseCard {
  card: number
  mark: CardMark
}

export interface RatchetViolation {
  row: string
  value: number
}

export type GateRatchet
  = | { status: 'read', violations: RatchetViolation[] }
    | { status: 'absent' }
    | { status: 'unreadable', reason: string }

export interface ReleaseGate {
  word: string
  status: typeof GATE_DUE | typeof GATE_OPEN
  ratchet: GateRatchet
}

export interface PlanProgress {
  id: string
  title: string
  goal: string
  delivered: number
  total: number
  remainder: number
  stages: Record<ReleaseStage, number>
  cards: ReleaseCard[]
  gate: ReleaseGate | null
  deliveredRecently: number
}

export interface Goal {
  plans: PlanProgress[]
  backlog: number
}

interface CardRow {
  id: number
  state: string | null
  pr_state: string | null
  queue: string | null
  lane: string | null
  at: string | null
}

interface CardReading {
  mark: CardMark
  at: string | null
}

const OPEN_TASK_STATES = ['queued', 'leased']

function markOf(row: CardRow): CardMark {
  if (row.state === MERGED || row.pr_state === MERGED)
    return 'delivered'
  if (DROPPED_STATES.has(row.state ?? '') || TERMINAL_LANES.has(row.lane ?? ''))
    return 'dropped'
  if (REVIEW_STATES.has(row.state ?? '') || REVIEW_QUEUES.has(row.queue ?? ''))
    return 'review'
  if (WORK_STATES.has(row.state ?? '') || WORK_QUEUES.has(row.queue ?? ''))
    return 'in_progress'
  return 'queued'
}

function queuesOfCards(bus: GoalBusReads): Map<number, string> {
  const queues = new Map<number, string>()
  for (const task of bus.tasksInStates(OPEN_TASK_STATES))
    queues.set(task.card_id, task.queue)
  return queues
}

function cardRows(db: BusDb, bus: GoalBusReads, reads: CardReads): CardRow[] {
  const prs = new Map(allPrs(db).map(pr => [pr.pr, pr] as const))
  const queues = queuesOfCards(bus)
  const lanes = reads.lanesOfCards()
  const cards = reads.cardsWithTheirLines().map((card) => {
    const pr = card.pr === null ? undefined : prs.get(card.pr)
    return { card, pr, mergedAt: pr?.state === MERGED ? [pr.event_id] : [] }
  })
  const stamps = bus.stampsAmong(cards.flatMap(({ card, mergedAt }) => [card.event_id, ...mergedAt]))
  return cards.map(({ card, pr, mergedAt }) => ({
    id: card.id,
    state: card.state,
    pr_state: pr?.state ?? null,
    queue: queues.get(card.id) ?? null,
    lane: lanes.get(card.id) ?? null,
    at: mergedAt.map(id => stamps.get(id) ?? null).find(ts => ts !== null) ?? stamps.get(card.event_id) ?? null,
  }))
}

function cardReadings(db: BusDb, bus: GoalBusReads, reads: CardReads): Map<number, CardReading> {
  return new Map(cardRows(db, bus, reads).map(row => [row.id, { mark: markOf(row), at: row.at }] as const))
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function ratchetRowsOf(text: string): RatchetReading {
  const parsed: unknown = JSON.parse(text)
  if (!isRecord(parsed))
    return { status: 'unreadable', reason: 'not an object of rows' }
  const notNumber = Object.entries(parsed).find(([, value]) => typeof value !== 'number' || !Number.isFinite(value))
  if (notNumber !== undefined)
    return { status: 'unreadable', reason: `row ${notNumber[0]} is not a number` }
  return { status: 'read', rows: parsed as Record<string, number> }
}

export function ratchetAt(root: string): RatchetReading {
  try {
    return ratchetRowsOf(readFileSync(path.join(root, RATCHET_FILE), 'utf8'))
  }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code === NOT_FOUND)
      return { status: 'absent' }
    return { status: 'unreadable', reason: error instanceof Error ? error.message : String(error) }
  }
}

export function isRatchetParameter(row: string): boolean {
  return RATCHET_PARAMETER_KEYS.has(row) || RATCHET_PARAMETER_PREFIXES.some(prefix => row.startsWith(prefix))
}

export function gateRatchetOf(reading: RatchetReading): GateRatchet {
  if (reading.status !== 'read')
    return reading
  return { status: 'read', violations: Object.entries(reading.rows).filter(([row, value]) => !isRatchetParameter(row) && value > 0).map(([row, value]) => ({ row, value })) }
}

function gateOf(word: string | null, remainder: number, ratchet: () => GateRatchet): ReleaseGate | null {
  if (word === null)
    return null
  const read = ratchet()
  const everyRowAtZero = read.status === 'read' && read.violations.length === 0
  return { word, status: remainder === 0 && everyRowAtZero ? GATE_DUE : GATE_OPEN, ratchet: read }
}

function progressOf(release: PlanRow, cards: readonly (readonly [number, CardReading])[], now: Date, ratchet: () => GateRatchet): PlanProgress {
  const stages = Object.fromEntries(RELEASE_STAGES.map(stage => [stage, 0])) as Record<ReleaseStage, number>
  let deliveredRecently = 0
  for (const [, reading] of cards) {
    if (reading.mark === DROPPED)
      continue
    stages[reading.mark] += 1
    if (reading.mark === 'delivered' && now.getTime() - Date.parse(reading.at ?? '') <= RECENT_HOURS * HOUR_MS)
      deliveredRecently += 1
  }
  const total = RELEASE_STAGES.reduce((sum, stage) => sum + stages[stage], 0)
  const remainder = total - stages.delivered
  return { id: release.id, title: release.title, goal: release.goal, delivered: stages.delivered, total, remainder, stages, cards: cards.map(([card, reading]) => ({ card, mark: reading.mark })), gate: gateOf(release.gate, remainder, ratchet), deliveredRecently }
}

function backlogOf(reads: CardReads, readings: Map<number, CardReading>, planned: Set<number>): number {
  return reads.cardBodyLanes().filter((body) => {
    const mark = readings.get(body.card_id)?.mark ?? 'queued'
    return !planned.has(body.card_id) && !TERMINAL_LANES.has(body.lane ?? '') && mark !== 'delivered' && mark !== 'dropped'
  }).length
}

export function goalOf(db: BusDb, now: Date, ports: CardPorts): Goal | null {
  if (!holdsPlans(db))
    return null
  const open = plans.inState(db, OPEN_PLAN)
  if (open.length === 0)
    return null
  const members = releases.ofPlansIn(db, OPEN_PLAN)
  const bus = ports.busReads(db)
  const reads = ports.cardReads(db)
  const readings = cardReadings(db, bus, reads)
  const reading = (card: number): CardReading => readings.get(card) ?? { mark: 'queued', at: null }
  let gateRatchet: GateRatchet | undefined
  const ratchet = (): GateRatchet => gateRatchet ??= gateRatchetOf(ports.ratchet?.() ?? ratchetAt(process.cwd()))
  return {
    plans: open.map(release => progressOf(release, members.filter(member => member.release === release.id).map(member => [member.card, reading(member.card)] as const), now, ratchet)),
    backlog: backlogOf(reads, readings, new Set(members.map(member => member.card))),
  }
}

function ratchetWords(ratchet: GateRatchet): string {
  switch (ratchet.status) {
    case 'absent': return `ratchet: ${RATCHET_FILE} absent`
    case 'unreadable': return `ratchet: ${RATCHET_FILE} unreadable (${ratchet.reason})`
    case 'read': return ratchet.violations.length === 0 ? 'ratchet: every row 0' : `ratchet: ${ratchet.violations.map(({ row, value }) => `${row} ${value}`).join(', ')}`
  }
}

function gateWords(gate: ReleaseGate | null): string {
  return gate === null ? 'gate: not set' : `gate ${gate.word}: ${gate.status} · ${ratchetWords(gate.ratchet)}`
}

export function planLine(plan: PlanProgress, backlog: number): string {
  return [
    `${plan.title}: ${MARK_WORDS.delivered} ${plan.delivered} of ${plan.total}`,
    ...LINE_STAGES.map(stage => `${MARK_WORDS[stage]} ${plan.stages[stage]}`),
    `remainder ${plan.remainder}`,
    gateWords(plan.gate),
    `+${plan.deliveredRecently} in ${RECENT_HOURS} h`,
    `backlog: ${backlog}`,
  ].join(' · ')
}

export function droppedLine(plan: PlanProgress, lore: Lore): string | null {
  const dropped = plan.cards.filter(card => card.mark === DROPPED)
  return dropped.length === 0 ? null : lore.boardReleaseDropped(dropped.map(card => `#${card.card}`))
}
