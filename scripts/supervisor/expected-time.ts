import type { BusLease, BusQueueName } from '../core/ports/bus-contract.js'
import type { RoundEvents, RoundJournal, RoundReads } from '../core/repositories/round-repository.js'
import { SIZES } from '../../src/card/grammar.js'
import { BOARD_ALARM, GATE_RUN } from '../core/events/events.js'

export const MIN_SAMPLES = 3
export const EXPECTED_PERCENTILE = 0.9
export const OVER_TIME = 'over_time'
export const NOT_ENOUGH_DATA = 'not enough data'
export const EXPECTED_TIME_ACTOR = 'worker:supervisor:expected-time'
const UNKNOWN = '?'
const MINUTE_MS = 60_000
const SECOND_MS = 1000
const ROUND_QUEUES: readonly string[] = ['answer', 'review', 'launch']
const SIZED_ONLY: ReadonlySet<SampleKind> = new Set(['launch'])
const SIZE_ORDER: readonly string[] = SIZES

type Lease = BusLease<BusQueueName>

export type RoundKind = 'answer' | 'review' | 'launch'
export type SampleKind = RoundKind | 'answer step'

export interface RoundSample {
  kind: SampleKind
  size: string
  contour: string
  minutes: number
}

export interface Shape {
  size: string
  contour: string
}

export interface RoundReading {
  card: number
  queue: RoundKind
  shape: Shape
  elapsed: number
  expected: number | null
  samples: number
  basisSize: string
  gate: RoundGate
  line: string
}

export interface RoundGate {
  runs: number
  seconds: number
  minutes: number
}

const NO_GATE: RoundGate = { runs: 0, seconds: 0, minutes: 0 }

export interface LeasedRound {
  lease: Lease
  session: string | null
  leasedAt: string
}

export type ActionOf = (cardId: number, session: string | null, queue: RoundKind) => string | null

export function unreadAction(session: string | null): string {
  return session === null
    ? 'what it does now is not read: no event names its session yet, so its liveness is not read'
    : `what it does now is not read: no transcript of its session ${session} was found`
}

const CARD_LINE_SHAPE = /\[[^/\]]+\/[^/\]]+\/([A-Z]+)\/([a-z-]+)(?:\/|\])/

export function shapeOf(line: string | null): Shape {
  const found = line === null ? null : CARD_LINE_SHAPE.exec(line)
  return found === null ? { size: UNKNOWN, contour: UNKNOWN } : { size: found[1]!, contour: found[2]! }
}

function positive(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : null
}

interface CardMinutes {
  card: number | null
  kind: SampleKind
  minutes: number
}

function measured(card: number | null, kind: SampleKind, minutes: number | null): CardMinutes[] {
  return minutes === null ? [] : [{ card, kind, minutes }]
}

interface OpenStart {
  ts: string
  session: string | null
  lastSignMs: Map<string, number>
}

function sessionOf(value: unknown): string | null {
  return typeof value === 'string' && value !== '' ? value : null
}

function sameSession(start: string | null, end: string | null): boolean {
  return start === null || end === null || start === end
}

export class RoundMeasures {
  private readonly lines = new Map<number, string>()
  private readonly taken: CardMinutes[] = []
  private readonly openStarts = new Map<number, OpenStart>()
  private from = 0

  constructor(private readonly rounds: Pick<RoundReads, 'measuredFrom'>) {}

  shapeOfCard(card: number): Shape {
    return shapeOf(this.lines.get(card) ?? null)
  }

  samples(): RoundSample[] {
    this.readNew()
    return this.taken.map(({ card, kind, minutes }) => ({ kind, minutes, ...shapeOf(card === null ? null : this.lines.get(card) ?? null) }))
  }

  private readNew(): void {
    const read = this.rounds.measuredFrom(this.from)
    let last = this.from - 1
    for (const admitted of read.admitted) {
      if (typeof admitted.fields.text === 'string')
        this.lines.set(admitted.card!, admitted.fields.text)
      last = Math.max(last, admitted.id)
    }
    const answered = read.answered.flatMap(event => measured(event.card, 'answer', positive(event.fields.minutes)).map(sample => ({ ...sample, id: event.id })))
    const reviewed = read.reviewed.flatMap((event) => {
      const ms = positive(event.fields.review_ms)
      return measured(event.card, 'review', ms === null ? null : ms / MINUTE_MS).map(sample => ({ ...sample, id: event.id }))
    })
    const steps = read.steps.flatMap((event) => {
      const seconds = positive(event.fields.seconds)
      return measured(event.card, 'answer step', seconds === null ? null : seconds * SECOND_MS / MINUTE_MS).map(sample => ({ ...sample, id: event.id }))
    })
    const launched = this.launchRounds(read)
    for (const { id, ...sample } of [...answered, ...reviewed, ...steps, ...launched].sort((a, b) => a.id - b.id)) {
      this.taken.push(sample)
      last = Math.max(last, id)
    }
    this.from = last + 1
  }

  private launchRounds(read: Pick<RoundEvents, 'starts' | 'beats' | 'ends'>): (CardMinutes & { id: number })[] {
    const starts = read.starts.map(event => ({ event, mark: launchOrWindowStart(event.fields.pid) }))
    const beats = read.beats.map(event => ({ event, mark: 'beat' as const }))
    const ends = read.ends.map(event => ({ event, mark: 'end' as const }))
    return [...starts, ...beats, ...ends].sort((a, b) => a.event.id - b.event.id).flatMap(({ event, mark }) => {
      const card = event.card!
      const session = sessionOf(event.fields.session)
      if (event.ts === null)
        return []
      if (mark === 'launch') {
        this.openStarts.set(card, { ts: event.ts, session, lastSignMs: new Map() })
        return []
      }
      if (mark === 'window') {
        this.openStarts.delete(card)
        return []
      }
      const open = this.openStarts.get(card)
      if (mark === 'beat') {
        if (open !== undefined && session !== null)
          open.lastSignMs.set(session, Math.max(open.lastSignMs.get(session) ?? 0, Date.parse(event.ts)))
        return []
      }
      if (open === undefined || !sameSession(open.session, session))
        return []
      this.openStarts.delete(card)
      const startMs = Date.parse(open.ts)
      const roundEndMs = lastSignOrEndMs(open, session, startMs, Date.parse(event.ts))
      const roundMinutes = positive((roundEndMs - startMs) / MINUTE_MS)
      return measured(card, 'launch', roundMinutes).map(sample => ({ ...sample, id: event.id }))
    })
  }
}

function launchOrWindowStart(pid: unknown): 'launch' | 'window' {
  return startedByNoLaunchedSession(pid) ? 'window' : 'launch'
}

function lastSignOrEndMs(open: OpenStart, endSession: string | null, startMs: number, endMs: number): number {
  const session = open.session ?? endSession
  const lastSignMs = session === null ? undefined : open.lastSignMs.get(session)
  return lastSignMs !== undefined && lastSignMs > startMs && lastSignMs < endMs ? lastSignMs : endMs
}

export function roundSamples(rounds: Pick<RoundReads, 'measuredFrom'>): RoundSample[] {
  return new RoundMeasures(rounds).samples()
}

function matching(samples: readonly RoundSample[], kind: SampleKind, shape: Shape): number[] {
  return samples.filter(sample => sample.kind === kind && sample.size === shape.size && sample.contour === shape.contour).map(sample => sample.minutes).sort((a, b) => a - b)
}

function ofSize(samples: readonly RoundSample[], kind: SampleKind, size: string): number[] {
  return samples.filter(sample => sample.kind === kind && sample.size === size).map(sample => sample.minutes).sort((a, b) => a - b)
}

function sizesByNearness(size: string): string[] {
  const at = SIZE_ORDER.indexOf(size)
  if (at < 0)
    return []
  return [...SIZE_ORDER].sort((a, b) => Math.abs(SIZE_ORDER.indexOf(a) - at) - Math.abs(SIZE_ORDER.indexOf(b) - at) || SIZE_ORDER.indexOf(b) - SIZE_ORDER.indexOf(a))
}

export interface ExpectedBasis {
  size: string
  minutes: number[]
}

export function basisOf(samples: readonly RoundSample[], kind: RoundKind, shape: Shape): ExpectedBasis {
  if (!SIZED_ONLY.has(kind))
    return { size: shape.size, minutes: matching(samples, kind, shape) }
  const own = ofSize(samples, kind, shape.size)
  if (own.length >= MIN_SAMPLES)
    return { size: shape.size, minutes: own }
  const nearest = sizesByNearness(shape.size).map(size => ({ size, minutes: ofSize(samples, kind, size) })).find(basis => basis.minutes.length >= MIN_SAMPLES)
  return nearest ?? { size: shape.size, minutes: own }
}

export function expectedMinutes(samples: readonly RoundSample[], kind: RoundKind, shape: Shape): number | null {
  const { minutes } = basisOf(samples, kind, shape)
  const contourNeeded = !SIZED_ONLY.has(kind)
  if (shape.size === UNKNOWN || (contourNeeded && shape.contour === UNKNOWN) || minutes.length < MIN_SAMPLES)
    return null
  return Math.ceil(minutes[Math.ceil(minutes.length * EXPECTED_PERCENTILE) - 1]!)
}

function plural(count: number, one: string): string {
  return `${count} ${one}${count === 1 ? '' : 's'}`
}

export function coverageLines(samples: readonly RoundSample[]): string[] {
  const keys = [...new Set(samples.map(sample => `${sample.kind}\n${sample.size}\n${sample.contour}`))].sort()
  if (keys.length === 0)
    return [`no round measured in the bus (answer.step, card.answered minutes, review_ms, card.started to card.session.ended): ${NOT_ENOUGH_DATA} for any size and contour`]
  return keys.map((key) => {
    const [kind, size, contour] = key.split('\n') as [SampleKind, string, string]
    const count = matching(samples, kind, { size, contour }).length
    const expected = kind === 'answer step' ? null : expectedMinutes(samples, kind, { size, contour })
    const verdict = kind === 'answer step' ? 'steps, not rounds: no expected round time' : expected === null ? `${NOT_ENOUGH_DATA} (fewer than ${MIN_SAMPLES})` : `expected within ${expected} min`
    return `${kind} ${size}/${contour}: ${plural(count, 'sample')} · ${verdict}`
  })
}

function roundGateOf(rounds: Pick<RoundReads, 'gateRunsOfCard'>, lease: Pick<Lease, 'cardId' | 'head'>, leasedAt: string): RoundGate {
  const since = Date.parse(leasedAt)
  const sinceTheLease = rounds.gateRunsOfCard(lease.cardId).filter(run => run.ts !== null && Date.parse(run.ts) >= since && (run.head === null || lease.head === null || run.head === lease.head))
  const runSeconds = sinceTheLease.flatMap(run => positive(run.fields.seconds) ?? [])
  const seconds = Math.round(runSeconds.reduce((sum, run) => sum + run, 0))
  return { runs: runSeconds.length, seconds, minutes: Math.ceil(seconds * SECOND_MS / MINUTE_MS) }
}

function overTimeAt(reading: Pick<RoundReading, 'expected' | 'gate'>): number | null {
  return reading.expected === null ? null : reading.expected + reading.gate.minutes
}

function gateTerm(gate: RoundGate): string {
  return gate.runs === 0 ? '' : ` plus its own gate G = ${gate.minutes} min (${gate.seconds} s in ${plural(gate.runs, `${GATE_RUN} event`)} since the lease)`
}

export function roundLine(reading: Omit<RoundReading, 'line'>): string {
  const nearest = reading.basisSize === reading.shape.size ? '' : ` by the nearest measured size ${reading.basisSize}`
  const shape = `${reading.shape.size}/${reading.shape.contour}${nearest}`
  const limit = overTimeAt(reading)
  if (reading.expected === null || limit === null)
    return `the ${reading.queue} round of card #${reading.card} has run ${reading.elapsed} min; ${NOT_ENOUGH_DATA} for ${shape} (${plural(reading.samples, 'round')} measured), so no expected time and no warning`
  const past = reading.elapsed > limit
  return `the ${reading.queue} round of card #${reading.card} has run ${reading.elapsed} min ${past ? 'past' : 'within'} its expected ${reading.expected} min for ${shape} (${plural(reading.samples, 'round')} measured)${gateTerm(reading.gate)}`
}

export class RoundOverTime {
  private readonly measures: RoundMeasures

  constructor(private readonly rounds: Pick<RoundJournal, 'measuredFrom' | 'gateRunsOfCard' | 'append'>, private readonly clock: () => Date, private readonly actionOf: ActionOf) {
    this.measures = new RoundMeasures(rounds)
  }

  readings(rounds: readonly LeasedRound[]): (RoundReading & { round: LeasedRound })[] {
    const timed = rounds.filter(round => ROUND_QUEUES.includes(round.lease.queue))
    if (timed.length === 0)
      return []
    const now = this.clock().getTime()
    const samples = this.measures.samples()
    return timed.map((round) => {
      const queue = round.lease.queue as RoundKind
      const shape = this.measures.shapeOfCard(round.lease.cardId)
      const expected = expectedMinutes(samples, queue, shape)
      const basis = basisOf(samples, queue, shape)
      const gate = expected === null ? NO_GATE : roundGateOf(this.rounds, round.lease, round.leasedAt)
      const reading = { card: round.lease.cardId, queue, shape, elapsed: Math.floor((now - Date.parse(round.leasedAt)) / MINUTE_MS), expected, samples: basis.minutes.length, basisSize: basis.size, gate }
      return { ...reading, line: roundLine(reading), round }
    })
  }

  roundMinutes(round: LeasedRound): number | null {
    const [reading] = this.readings([round])
    return reading === undefined ? null : overTimeAt(reading)
  }

  check(rounds: readonly LeasedRound[]): string[] {
    const ts = this.clock().toISOString()
    return this.readings(rounds).flatMap((reading) => {
      const limit = overTimeAt(reading)
      if (limit === null || reading.elapsed <= limit)
        return []
      const { lease, session } = reading.round
      const action = this.actionOf(reading.card, session, reading.queue) ?? unreadAction(session)
      const detail = `${reading.line}; the session runs on and is not stopped; ${action}`
      const raised = this.rounds.append({ ts, type: BOARD_ALARM, actor: EXPECTED_TIME_ACTOR, cardId: reading.card, pr: lease.pr, head: lease.head, dedupeKey: `${BOARD_ALARM}:${OVER_TIME}:${lease.taskKey}:${lease.leaseGen}`, payload: { task_key: lease.taskKey, lease_gen: lease.leaseGen, reason: OVER_TIME, detail }, legacy: false })
      return raised ? [`${BOARD_ALARM} #${reading.card} ${OVER_TIME}: ${detail}`] : []
    })
  }
}

export interface CardSession {
  card: number
  session: string
  worktree: string | null
  startedAt: string
  lastBeat: string
}

function text(value: unknown): string | null {
  return typeof value === 'string' && value !== '' ? value : null
}

export function cardSessionOf(rounds: Pick<RoundReads, 'sessionOfCard'>, card: number): CardSession | null {
  const { start, beats } = rounds.sessionOfCard(card)
  const worktree = text(start?.fields.worktree)
  const beat = beats.at(-1)
  const session = text(beat?.fields.session)
  if (beat !== undefined && session !== null && beat.ts !== null) {
    const first = beats.find(seen => seen.fields.session === session && seen.ts !== null)?.ts ?? beat.ts
    const startedAt = start?.ts != null && text(start.fields.session) === session && start.ts < first ? start.ts : first
    return { card, session, worktree, startedAt, lastBeat: beat.ts }
  }
  const started = text(start?.fields.session)
  if (start?.ts == null || started === null)
    return null
  return { card, session: started, worktree, startedAt: start.ts, lastBeat: start.ts }
}

export interface UnendedStart {
  id: number
  card_id: number
  ts: string
  session: string | null
  worktree: string | null
  base: string | null
}

function startedByNoLaunchedSession(pid: unknown): boolean {
  return pid === undefined || pid === null
}

export function unendedStarts(rounds: Pick<RoundReads, 'lastStartsAndEnds'>): UnendedStart[] {
  const { starts, ends } = rounds.lastStartsAndEnds()
  const lastEnd = new Map<number, number>()
  for (const end of ends)
    lastEnd.set(end.card!, Math.max(lastEnd.get(end.card!) ?? 0, end.id))
  return starts
    .filter(start => start.ts !== null && startedByNoLaunchedSession(start.fields.pid) && (lastEnd.get(start.card!) ?? 0) < start.id)
    .map(start => ({ id: start.id, card_id: start.card!, ts: start.ts!, session: text(start.fields.session), worktree: text(start.fields.worktree), base: text(start.fields.base) }))
}

export function firstPushAfter(rounds: Pick<RoundReads, 'pushesOfCardFrom'>, start: UnendedStart): { pr: number | null, head: string } | null {
  const push = rounds.pushesOfCardFrom(start.card_id, start.id + 1).find(seen => seen.head !== null && seen.head !== start.base)
  return push === undefined ? null : { pr: push.pr, head: push.head! }
}

export function firstReleaseAfter(rounds: Pick<RoundReads, 'releasesOfCardFrom'>, start: UnendedStart): number | null {
  return rounds.releasesOfCardFrom(start.card_id, start.id + 1)[0]?.id ?? null
}
