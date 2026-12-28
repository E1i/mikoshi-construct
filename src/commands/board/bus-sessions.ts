import type { BoardBus, BoardEvents, BusCard, BusService, BusWindow, CrawlerReading, EventRow, ServiceGauges, SubagentReading } from './bus.js'
import type { BusDb } from './index.js'
import type { CardStage } from './live-view.js'
import type { TranscriptReader } from './sessions.js'
import { CARD_PULSE, CARD_STARTED, SESSION_HEARTBEAT, SHARD_EXPIRED, SHARD_ISSUED, SHARD_REVOKED, WINDOW_HEARTBEAT, WINDOW_SUBAGENT_EVENT } from '../../../scripts/core/events/events.js'
import { PLAIN_LORE } from '../../ui/lore/index.js'
import { SESSION_STARTS, sessionMoves, share, STAGE_OF_QUEUE } from './bus-lanes.js'
import { payloadOf, text } from './bus-panel.js'
import { sessionRowTime } from './sessions.js'

export const SUBAGENT_SHOWN_HOURS = 12
export const SESSION_SHOWN_MINUTES = 10

const HOUR_MS = 3_600_000
const MINUTE_MS = 60_000
const LAUNCH_STEP = 'launch'
const STAGE_OF_STEP: Readonly<Record<string, CardStage>> = { ...STAGE_OF_QUEUE, launch: 'in work' }

function isSilent(row: Pick<EventRow, 'ts'>, now: Date): boolean {
  const at = row.ts === null ? Number.NaN : Date.parse(row.ts)
  return Number.isNaN(at) || now.getTime() - at > SUBAGENT_SHOWN_HOURS * HOUR_MS
}

function windowRoles(bus: BoardBus, db: BusDb): BusService[] {
  return bus.windowRoles(db).map(row => ({ role: 'window', task: row.role, tree: null, step: `${row.state} · ${row.status}` }))
}

const WINDOW_SUBAGENT_AGENT_KEY = /^(.+):(?:started|ended)$/

interface WindowAgents {
  session: string | null
  agents: SubagentReading[]
}

function runningWindowAgents(events: BoardEvents, now: Date): WindowAgents {
  const running = new Map<string, { session: string | null, reading: SubagentReading }>()
  for (const row of events.of(WINDOW_SUBAGENT_EVENT)) {
    const payload = payloadOf(row.payload)
    const role = text(payload.role) ?? 'agent'
    const session = text(payload.session)
    const agent = row.dedupe_key?.match(WINDOW_SUBAGENT_AGENT_KEY)?.[1] ?? session ?? `${role}:${text(payload.task) ?? '—'}`
    if (payload.phase === 'ended' || isSilent(row, now))
      running.delete(agent)
    else
      running.set(agent, { session, reading: { name: role, context: null, spent: null, at: row.ts } })
  }
  const live = [...running.values()]
  return { session: live.at(-1)?.session ?? null, agents: live.map(each => each.reading) }
}

function positiveOrNull(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : null
}

function subagentReadings(value: unknown): SubagentReading[] {
  return (Array.isArray(value) ? value as unknown[] : []).flatMap((entry) => {
    if (entry === null || typeof entry !== 'object')
      return []
    const reading = entry as Record<string, unknown>
    const name = text(reading.name)
    return name === null ? [] : [{ name, context: positiveOrNull(reading.context), spent: positiveOrNull(reading.spent), at: text(reading.at) }]
  })
}

function crawlerReadings(value: unknown): CrawlerReading[] {
  return (Array.isArray(value) ? value as unknown[] : []).flatMap((entry) => {
    if (entry === null || typeof entry !== 'object')
      return []
    const crawler = entry as Record<string, unknown>
    const [id, kind, state] = [text(crawler.id), text(crawler.kind), text(crawler.state)]
    return id === null || state === null ? [] : [{ id, kind: kind ?? id, description: text(crawler.description), startedAt: text(crawler.started_at), state, context: positiveOrNull(crawler.ctx), spent: positiveOrNull(crawler.spent) }]
  })
}

function windowOfBeat(payload: Record<string, unknown>): BusWindow {
  const skills = Array.isArray(payload.skills) ? payload.skills.flatMap(skill => text(skill) ?? []) : []
  return { core: share(payload.core), skills, crawlers: crawlerReadings(payload.crawlers) }
}

const NO_WINDOW_BEAT: BusWindow = { core: null, skills: [], crawlers: [] }

export function lastWindowBeat(bus: BoardBus, db: BusDb, now: Date): { session: string | null, subagents: SubagentReading[], window: BusWindow } {
  const row = bus.latest(db, { types: [WINDOW_HEARTBEAT] })
  if (row === null || isSilent(row, now))
    return { session: null, subagents: [], window: NO_WINDOW_BEAT }
  const payload = payloadOf(row.payload)
  return { session: text(payload.session), subagents: subagentReadings(payload.subagents), window: windowOfBeat(payload) }
}

export function activeWindowShard(bus: BoardBus, db: BusDb, now: Date): BusWindow['shard'] {
  const ended = new Set(bus.events(db, { types: [SHARD_EXPIRED, SHARD_REVOKED] }).map(row => row.data?.id))
  const live = bus.events(db, { types: [SHARD_ISSUED] }).filter(row => (row.data?.window === true || row.data?.window === 1) && !ended.has(row.data?.id)).map(row => ({ scope: text(row.data?.scope), until: text(row.data?.until) }))
  return live
    .filter((shard): shard is { scope: string, until: string } => shard.scope !== null && shard.until !== null && Date.parse(shard.until) > now.getTime())
    .sort((one, other) => Date.parse(one.until) - Date.parse(other.until))
    .at(-1) ?? null
}

const WINDOW_TILE_ROLE = 'window'
const WINDOW_TILE_TASK = 'miko'

export function windowTiles(bus: BoardBus, db: BusDb, events: BoardEvents, now: Date): BusService[] {
  const tiles = windowRoles(bus, db)
  const beat = lastWindowBeat(bus, db, now)
  const measured = new Set(beat.subagents.map(reading => reading.name))
  const running = runningWindowAgents(events, now)
  const subagents = [...beat.subagents, ...running.agents.filter(agent => !measured.has(agent.name))]
  if (subagents.length === 0)
    return tiles
  const held = tiles.find(tile => tile.task === WINDOW_TILE_TASK) ?? tiles[0] ?? { role: WINDOW_TILE_ROLE, task: WINDOW_TILE_TASK, tree: null, step: PLAIN_LORE.boardWindowAgentsStep }
  const session = beat.session ?? running.session
  const withAgents: BusService = { ...held, ...(session === null ? {} : { session }), subagents }
  return tiles.includes(held) ? tiles.map(tile => tile === held ? withAgents : tile) : [withAgents]
}

function minutesAgo(ts: string, now: Date): number {
  return Math.max(0, Math.round((now.getTime() - Date.parse(ts)) / MINUTE_MS))
}

function isFinished(card: BusCard): boolean {
  return card.closed || card.state === 'merged' || card.state === 'closed'
}

interface SessionBeat {
  row: EventRow
  step: string
}

function isFresh(ts: string | null, now: Date): ts is string {
  return ts !== null && now.getTime() - Date.parse(ts) <= SESSION_SHOWN_MINUTES * MINUTE_MS
}

function stepMatchesStage(step: string, card: BusCard | undefined): boolean {
  const named = STAGE_OF_STEP[step.split(' ')[0]!]
  return named === undefined || card === undefined || named === card.stage
}

function gaugesOfBeat(payload: Record<string, unknown>): ServiceGauges {
  return { context: positiveOrNull(payload.context), spent: positiveOrNull(payload.spent), model: text(payload.model) }
}

function cardTrees(events: BoardEvents): Map<number, string> {
  const trees = new Map<number, string>()
  for (const row of events.of(CARD_STARTED)) {
    const worktree = text(payloadOf(row.payload).worktree)
    if (row.legacy === 0 && row.card_id !== null && worktree !== null)
      trees.set(row.card_id, worktree)
  }
  return trees
}

function sessionOf(row: EventRow): string {
  return text(payloadOf(row.payload).session) ?? `#${row.card_id ?? '?'}`
}

function liveStarts(events: BoardEvents): Map<string, SessionBeat> {
  const open = new Map<number, EventRow>()
  for (const row of sessionMoves(events)) {
    if (SESSION_STARTS.includes(row.type))
      open.set(row.card_id!, row)
    else
      open.delete(row.card_id!)
  }
  return new Map([...open.values()].filter(row => row.ts !== null).map(row => [sessionOf(row), { row, step: text(payloadOf(row.payload).step) ?? LAUNCH_STEP }] as const))
}

function beatsOf(events: BoardEvents): EventRow[] {
  const pulses = events.of(CARD_PULSE).filter(row => row.legacy === 0 && row.card_id !== null)
  return [...events.of(SESSION_HEARTBEAT), ...pulses].sort((a, b) => a.id - b.id)
}

function pulseOf(ts: string, session: string, now: Date): Pick<BusService, 'session'> & { line: string } {
  const minutes = minutesAgo(ts, now)
  return isFresh(ts, now) ? { line: `pulse ${minutes} min ago`, session } : { line: PLAIN_LORE.boardSessionNoPulse(minutes) }
}

export function sessionServices(events: BoardEvents, cards: BusCard[], now: Date, transcripts: TranscriptReader): BusService[] {
  const byId = new Map(cards.map(card => [card.id, card] as const))
  const trees = cardTrees(events)
  const live = liveStarts(events)
  const latest = new Map<string, SessionBeat>(live)
  const measured = new Map<string, Record<string, unknown>>()
  const firstSeen = new Map<string, string>()
  for (const row of beatsOf(events)) {
    const payload = payloadOf(row.payload)
    const session = sessionOf(row)
    if (row.ts !== null && !firstSeen.has(session))
      firstSeen.set(session, row.ts)
    const pulse = row.type === CARD_PULSE
    latest.set(session, { row, step: (pulse ? latest.get(session)?.step : text(payload.step)) ?? (pulse ? LAUNCH_STEP : 'session') })
    if (row.legacy === 0 && !pulse)
      measured.set(session, payload)
  }
  const shown = new Map<string, SessionBeat & { session: string }>()
  for (const [session, beat] of latest) {
    const card = beat.row.card_id === null ? undefined : byId.get(beat.row.card_id)
    if (beat.row.ts === null || (!live.has(session) && !isFresh(beat.row.ts, now)) || (card !== undefined && isFinished(card)) || !stepMatchesStage(beat.step, card))
      continue
    const key = `${beat.step.split(' ')[0]!} #${beat.row.card_id ?? '?'}`
    if ((shown.get(key)?.row.id ?? -1) < beat.row.id)
      shown.set(key, { ...beat, session })
  }
  return [...shown.values()].map(({ row, step, session }) => {
    const payload = measured.get(session)
    const subagents = subagentReadings(payload?.subagents)
    const time = sessionRowTime(transcripts, session, firstSeen.get(session) ?? row.ts!, row.card_id === null ? null : trees.get(row.card_id) ?? null, now)
    const { line, ...beating } = pulseOf(row.ts!, session, now)
    return { role: step.split(' ')[0]!, task: `#${row.card_id ?? '?'}`, tree: null, step: `${step} · ${line} · ${time}`, ...beating, ...(payload === undefined ? {} : { gauges: gaugesOfBeat(payload) }), ...(subagents.length === 0 ? {} : { subagents }) }
  })
}
