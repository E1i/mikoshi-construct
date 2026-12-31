import type { WindowShard } from '../policy/shards.js'
import type { ClientAdapter, Refusal } from '../ports/client/contract.js'
import type { SessionMeter } from './eddies-measure.js'
import type { ParkedDepends } from './handoff-check.js'
import type { MergedReading, OpenWaitsReading, PrState, QuestionReading, StateReading } from './handoff-write.js'
import { existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, renameSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import process from 'node:process'
import { fileURLToPath } from 'node:url'
import { MERGE_DONE } from '../core/events/events.js'
import { defaultBusPath } from '../core/layout/bus-path.js'
import { handoffDirOf } from '../core/layout/handoff-dir.js'
import { cardBodiesOn } from '../core/repositories/card-body-repository.js'
import { windowShardRulesOf } from '../core/repositories/rule-repository.js'
import { windowCountsOf } from '../core/repositories/window-board-repository.js'
import { windowPresenceReadAt } from '../core/repositories/window-presence-repository.js'
import { parkedDependsOf } from '../intake/parking-reads.js'
import { activeDecisionsShard } from '../policy/shards.js'
import { execGh, readGhJson } from '../ports/gh.js'
import { boardReadsOfTheBus, busPortAt, busProjections, cardReadsOfTheBus, pullRequests, RULE_READS, SESSION_BUS, WINDOW_SESSION_BUS, windowClientOfTheBus, windowRequestBus } from '../supervisor/composition.js'
import { readBoard } from './board.js'
import { projectRoot, realExitReadings } from './eddies-measure.js'
import { stopReasonOf } from './exit.js'
import { errorLine, PREFIX, runHandoffWrite, sessionHandoffOf, UNREAD_WAITS } from './handoff-write.js'
import { clientPortOf, MIKO_HANDOFF_NAME } from './loop.js'
import { noWindowRefusal } from './tab.js'
import { turnSessionIn } from './turn-session.js'
import { busActivitySince } from './window-heartbeat.js'
import { openWindowQuestion, requestRepositoryOver, requestSession } from './window-requests.js'
import { windowOf } from './window.js'

export function busParked(busPath: string): ParkedDepends {
  try {
    return parkedDependsOf(cardBodiesOn(busPortAt(busPath)))
  }
  catch {
    return new Map()
  }
}

export function busState(busPath: string): StateReading {
  if (!existsSync(busPath))
    return { kind: 'unread', why: `no bus at ${busPath}` }
  try {
    const db = SESSION_BUS.openBus(busPath)
    try {
      return { kind: 'read', state: readBoard({ bus: boardReadsOfTheBus(db), now: new Date(), watched: [], leaseOrders: {}, projections: busProjections(), pulls: pullRequests(db) }) }
    }
    finally {
      db.close()
    }
  }
  catch (error) {
    return { kind: 'unread', why: `bus state at ${busPath} unreadable (${errorLine(error)})` }
  }
}

export function busMerged(busPath: string, since: string): MergedReading {
  if (!existsSync(busPath))
    return { kind: 'unread', why: `no bus at ${busPath}` }
  try {
    const db = SESSION_BUS.openBus(busPath)
    try {
      const done = SESSION_BUS.events(db, { types: [MERGE_DONE], from: since, withCard: true, legacy: SESSION_BUS.EITHER_JOURNAL })
      const cards = [...new Set(done.map(row => Number(row.card_id)))].sort((a, b) => a - b)
      const counts = windowCountsOf(db, WINDOW_SESSION_BUS)
      return { kind: 'read', cards, merges: windowOf(counts, 'merge').run.length, updates: windowOf(counts, 'update').run.length }
    }
    finally {
      db.close()
    }
  }
  catch (error) {
    return { kind: 'unread', why: `bus at ${busPath} unreadable (${errorLine(error)})` }
  }
}

export function busDecisionsShard(busPath: string, now: Date): WindowShard | null {
  if (!existsSync(busPath))
    return null
  try {
    const db = SESSION_BUS.openBus(busPath)
    try {
      return activeDecisionsShard(windowShardRulesOf(db, RULE_READS), now)
    }
    finally {
      db.close()
    }
  }
  catch {
    return null
  }
}

export function busOpenQuestion(busPath: string, session: string, now: Date, question: string): QuestionReading {
  if (!existsSync(busPath))
    return { kind: 'unread', why: `no bus at ${busPath}` }
  try {
    const db = SESSION_BUS.openBus(busPath)
    try {
      return { kind: 'read', id: openWindowQuestion(requestRepositoryOver(windowRequestBus())(db), now.toISOString(), session, question) }
    }
    finally {
      db.close()
    }
  }
  catch (error) {
    return { kind: 'unread', why: `bus at ${busPath} unwritable (${errorLine(error)})` }
  }
}

export function busOpenWaits(busPath: string): OpenWaitsReading {
  if (!existsSync(busPath))
    return UNREAD_WAITS
  try {
    const db = SESSION_BUS.openBus(busPath)
    try {
      return { kind: 'read', ids: cardReadsOfTheBus(db).openOwnerWaits().map(wait => wait.id) }
    }
    finally {
      db.close()
    }
  }
  catch {
    return UNREAD_WAITS
  }
}

export function ghPrState(pr: number): PrState {
  const read = readGhJson<{ state?: string } | null>(execGh, ['pr', 'view', String(pr), '--json', 'state'])
  const state = read.kind === 'read' ? read.value?.state : undefined
  return state === 'OPEN' || state === 'MERGED' || state === 'CLOSED' ? state : 'unread'
}

export interface MeasuredSession {
  owner: Pick<ClientAdapter, 'ownSession'> & SessionMeter
  root: string
}

export interface HandoffWriter {
  measured: MeasuredSession
  session: string
  out: (line: string) => void
  err: (line: string) => void
}

function writeHandoffHere(args: string[], { measured, session, out, err }: HandoffWriter): number {
  return runHandoffWrite(args, {
    cwd: process.cwd(),
    handoffDir: handoffDirOf(process.env, os.homedir(), process.cwd()),
    sessionHandoff: sessionHandoffOf(process.env, os.homedir()),
    exists: existsSync,
    read: file => readFileSync(file, 'utf8'),
    listDir: readdirSync,
    makeDir: dir => mkdirSync(dir, { recursive: true }),
    write: (file, text) => writeFileSync(file, text),
    writeNew: (file, text) => writeFileSync(file, text, { flag: 'wx' }),
    rename: renameSync,
    parked: () => busParked(defaultBusPath()),
    state: () => busState(defaultBusPath()),
    merged: since => busMerged(defaultBusPath(), since),
    prState: ghPrState,
    decisionsShard: now => busDecisionsShard(defaultBusPath(), now),
    openQuestion: question => busOpenQuestion(defaultBusPath(), session, new Date(), question),
    openWaits: () => busOpenWaits(defaultBusPath()),
    readings: () => realExitReadings(measured.owner, process.env, os.homedir(), measured.root, defaultBusPath(), (busPath, startedAt) => busActivitySince(windowPresenceReadAt(WINDOW_SESSION_BUS), busPath, startedAt)),
    stopReason: stopReasonOf,
    now: () => new Date(),
    home: os.homedir(),
    out,
    err,
  })
}

function ownSessionOf(client: ClientAdapter): MeasuredSession {
  return { owner: client, root: projectRoot(process.env) }
}

function sessionOfTheTurn(defaultClient: ClientAdapter): MeasuredSession | Refusal {
  const noted = turnSessionIn(process.env)
  if (noted === null)
    return ownSessionOf(defaultClient)
  const client = clientPortOf(defaultClient).clientAdapterById(noted.client, noted.checkout)
  return 'kind' in client ? client : { owner: { ownSession: () => noted.session, measure: place => client.measure(place) }, root: noted.checkout }
}

export function writeWindowHandoffHere(draft: string, defaultClient: ClientAdapter, writer: Omit<HandoffWriter, 'measured'>): number {
  const measured = sessionOfTheTurn(defaultClient)
  if ('kind' in measured) {
    writer.err(`${PREFIX}${measured.reason}`)
    return 1
  }
  return writeHandoffHere([MIKO_HANDOFF_NAME, draft], { ...writer, measured })
}

if (process.argv[1] !== undefined && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const client = windowClientOfTheBus()
  if ('kind' in client) {
    console.error(`${PREFIX}${client.reason}`)
    process.exit(1)
  }
  const refusal = noWindowRefusal(client, process.env)
  if (refusal !== null) {
    console.error(`${PREFIX}${refusal}`)
    process.exit(1)
  }
  process.exitCode = writeHandoffHere(process.argv.slice(2), { measured: ownSessionOf(client), session: requestSession(client, process.env), out: line => console.log(line), err: line => console.error(line) })
}
