import { readFileSync } from 'node:fs'
import path from 'node:path'
import { BusFake } from './bus-fake.js'

export const OWNER_WAIT_CLASSES = ['touches', 'dead-end-route', 'sandbox', 'shard-renewal', 'owner-boundary', 'design', 'round-limit'] as const

export type OwnerWaitClass = typeof OWNER_WAIT_CLASSES[number]

export const MECHANICAL_CLASSES: ReadonlySet<OwnerWaitClass> = new Set(['touches', 'dead-end-route', 'sandbox', 'shard-renewal'])

export const OWNER_WAITS_FIXTURE = path.join(import.meta.dirname, 'fixtures', 'owner-waits-2026-12-05', 'waits.jsonl')

export const WINDOW_OPENS_AT = '2026-12-05T17:00:00Z'

const OWNER_WAIT_OPENED = 'owner.wait.opened'
const CARD_WAITING = 'card.waiting'

export interface RecordedEvent {
  ts: string
  type: string
  actor: string
  cardId: number | null
  pr: number | null
  head: string | null
  dedupeKey: string
  payload: Record<string, unknown>
}

export interface RecordedWait {
  wait: string
  class: OwnerWaitClass
  mechanical: boolean
  event: RecordedEvent
}

export type OwnerWaitRoute = (wait: RecordedWait) => readonly RecordedEvent[]

export const todaysRoute: OwnerWaitRoute = wait => [wait.event]

export interface ClassCount {
  recorded: number
  open: number
}

export interface OwnerWaitsReplay {
  classes: Record<OwnerWaitClass, ClassCount>
  total: ClassCount
  mechanical: ClassCount
  stillOpen: readonly string[]
}

function isOwnerWaitClass(value: unknown): value is OwnerWaitClass {
  return typeof value === 'string' && (OWNER_WAIT_CLASSES as readonly string[]).includes(value)
}

function recordedWaitOf(line: string, index: number): RecordedWait {
  const parsed = JSON.parse(line) as RecordedWait
  if (!isOwnerWaitClass(parsed.class))
    throw new Error(`line ${index + 1} of the owner-waits fixture names no known class: ${String(parsed.class)}`)
  if (parsed.mechanical !== MECHANICAL_CLASSES.has(parsed.class))
    throw new Error(`line ${index + 1} of the owner-waits fixture marks ${parsed.wait} mechanical=${parsed.mechanical}, its class ${parsed.class} says otherwise`)
  return parsed
}

export function recordedWaits(file = OWNER_WAITS_FIXTURE): RecordedWait[] {
  return readFileSync(file, 'utf8')
    .split('\n')
    .filter(line => line.trim() !== '')
    .map(recordedWaitOf)
}

function leftToTheWindow(data: Record<string, unknown> | null | undefined): boolean {
  return typeof data?.decision === 'string' && data.decision !== ''
}

export type OpensAWait = (event: { type: string, data?: Record<string, unknown> | null }) => boolean

export const opensOwnerWait: OpensAWait = event => event.type === OWNER_WAIT_OPENED || event.type === CARD_WAITING

export const opensAWaitForTheOwner: OpensAWait = event => opensOwnerWait(event) && !leftToTheWindow(event.data)

function emptyCount(): ClassCount {
  return { recorded: 0, open: 0 }
}

function tally(count: ClassCount, opened: boolean): void {
  count.recorded += 1
  if (opened)
    count.open += 1
}

export function replayOwnerWaits(waits: readonly RecordedWait[], route: OwnerWaitRoute = todaysRoute, opens: OpensAWait = opensOwnerWait): OwnerWaitsReplay {
  const bus = new BusFake()
  const classes = Object.fromEntries(OWNER_WAIT_CLASSES.map(name => [name, emptyCount()])) as Record<OwnerWaitClass, ClassCount>
  const total = emptyCount()
  const mechanical = emptyCount()
  const stillOpen: string[] = []
  for (const wait of waits) {
    const before = bus.latest({})?.id ?? 0
    for (const event of route(wait))
      bus.append({ ...event, legacy: false })
    const opened = bus.events({ since: before }).some(opens)
    tally(classes[wait.class], opened)
    tally(total, opened)
    if (wait.mechanical)
      tally(mechanical, opened)
    if (opened)
      stillOpen.push(wait.wait)
  }
  return { classes, total, mechanical, stillOpen }
}

export function replayLines(replay: OwnerWaitsReplay): string[] {
  return [
    ...OWNER_WAIT_CLASSES.map(name => `${name}: ${replay.classes[name].open} of ${replay.classes[name].recorded} open`),
    `mechanical: ${replay.mechanical.open} of ${replay.mechanical.recorded} open`,
    `total: ${replay.total.open} of ${replay.total.recorded} open`,
  ]
}
