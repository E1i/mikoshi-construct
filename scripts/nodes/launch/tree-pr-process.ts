import type { DatabaseSync } from 'node:sqlite'
import type { BusCatalog } from '../../ci/card-runs.js'
import type { BusContract, BusEventsWhere } from '../../core/bus-contract.js'
import type { CardEventReads } from '../../core/card-reads.js'
import type { Programs } from '../../ports/child-process.js'
import type { ClientAdapter } from '../../ports/client/contract.js'
import type { LaunchWaitAsk } from './launch-executor.js'
import type { ReportCollection } from './report-collect.js'
import type { OwnerWaitOpener, Refusal, RefusalReason, TreeCard, TreePr, TreePrPorts } from './tree-pr.js'
import { existsSync, readFileSync } from 'node:fs'
import process from 'node:process'
import { cardToolsOf, parseParkingFile } from '../../../src/card/parking.js'
import { textSha } from '../../../src/card/text-sha.js'
import { readShiftGate } from '../../../src/manifest.js'
import { EMPTY_CATALOG } from '../../ci/card-runs.js'
import { leftAtContextLine } from '../../ci/gate-runs.js'
import { growthQuestion } from '../../core/bus-questions.js'
import { busCardDecisions } from '../../core/card-decisions.js'
import { cardReadsOf } from '../../core/card-reads.js'
import { OWNER_ANSWER_START } from '../../core/consumer-commands.js'
import { CARD_CONTINUED, CARD_STARTED, CARD_STOPPED, CARD_WAITING, PR_OPENED, QUESTION_AGENT, SCOPE_WIDENED, TOUCHES_FOLLOWED } from '../../core/events.js'
import { pnpmCommand } from '../../core/owner-commands.js'
import { treeReportPath } from '../../core/places.js'
import { answerCardReadsOf } from '../../core/repositories/answer-repository.js'
import { cardContract } from '../../intake/card-contract.js'
import { policyOf } from '../../policy/role-contract.js'
import { cardDecisionCommand } from '../../policy/shards.js'
import { processPrograms } from '../../ports/child-process.js'
import { clientInvocation, sessionEnv, withAccountToken } from '../../ports/session.js'
import { cardSessionOf } from '../answer/answer-source.js'
import { reachedContextLine } from './continuation.js'
import { missingReportDetail, REPORT_MISSING } from './report-collect.js'
import { CONCEPT_WIDENING_REASON, followedLine } from './tree-pr-widening.js'
import { refusalOf, shiftTreeCard, treePr } from './tree-pr.js'

export const PREFIX = '[shift:tree-pr] '

export const RETURNED_TO_SESSION = 'tree-pr-return'
export const RETURN_CEILING_MINUTES = 60

export interface TreePrBus extends Omit<BusContract, 'events'> {
  open: (busPath: string) => DatabaseSync
  events: (db: DatabaseSync, query?: Omit<BusEventsWhere, 'legacy'> & { legacy?: boolean }) => ReturnType<BusContract['events']>
  cardReads: (db: DatabaseSync) => CardEventReads
}

export type TreePrReads = Pick<TreePrBus, 'openReadOnly'>

export function busAllowances(bus: TreePrReads, busPath: string, allowancesOf: (db: DatabaseSync) => (cardId: number) => string[]): (cardId: number) => string[] {
  return busCardDecisions(bus.openReadOnly, busPath, (db, cardId) => allowancesOf(db)(cardId))
}

export function busClosedWaitTexts(bus: Pick<TreePrBus, 'openReadOnly' | 'cardReads'>, busPath: string): (cardId: number) => string[] {
  return busCardDecisions(bus.openReadOnly, busPath, (db, cardId) => cardReadsOf(db, bus.cardReads(db)).closedWaitTextsOf(cardId))
}

export interface TreePrWait {
  code: string
  detail: string
  widen: string[]
  touches: string[]
}

export interface TreePrCliPorts extends TreePrPorts {
  card: (cardId: number) => string | null
  opened: (cardId: number, pr: number) => void
  followed?: (cardId: number, pr: number, paths: readonly string[]) => void
  widened?: (cardId: number, pr: number, paths: readonly string[]) => void
  stopped: (cardId: number, why: string, code: string) => void
  waited: (cardId: number, wait: TreePrWait) => void
  lastRefusal: (cardId: number) => string | null
  returned: (cardId: number, code: string, why: string) => void
  resume: (cardId: number, worktree: string, prompt: string) => boolean
  collect?: (worktree: string, saved: string) => ReportCollection
  atContextLine?: (cardId: number, worktree: string) => boolean
  greenGate?: (cardId: number, worktree: string) => string | null
  catalog?: () => BusCatalog
}

export interface PrOpenedBus {
  bus: Pick<TreePrBus, 'open' | 'appendEvent' | 'events' | 'latest'>
  busPath: string
  pid: number
  now: () => Date
  err: (line: string) => void
}

interface ShiftEvent {
  type: string
  cardId: number
  pr: number | null
  dedupeKey: string
  payload: Record<string, unknown>
}

interface LatestStart {
  id: number
  dedupe_key: string
}

function latestStartOrNull(bus: Pick<TreePrBus, 'latest'>, db: DatabaseSync, cardId: number): LatestStart | null {
  return bus.latest(db, { card: cardId, types: [CARD_STARTED] })
}

function latestStartOf(bus: Pick<TreePrBus, 'latest'>, db: DatabaseSync, cardId: number): LatestStart {
  const start = latestStartOrNull(bus, db, cardId)
  if (start === null)
    throw new Error(`card #${cardId} has no ${CARD_STARTED} to stop`)
  return start
}

function refusalCodesSince(bus: Pick<TreePrBus, 'events'>, db: DatabaseSync, cardId: number, start: LatestStart): string[] {
  return bus.events(db, { card: cardId, since: start.id, types: [CARD_WAITING, CARD_STOPPED], newestFirst: true }).flatMap(row => typeof row.data?.code === 'string' ? [row.data.code] : [])
}

function appendShiftEvent(shift: PrOpenedBus, what: string, event: (db: DatabaseSync) => ShiftEvent): void {
  try {
    const db = shift.bus.open(shift.busPath)
    try {
      const ts = shift.now().toISOString()
      shift.bus.appendEvent(db, { ts, actor: `worker:shift:${shift.pid}`, head: null, legacy: false, ...event(db) })
    }
    finally {
      db.close()
    }
  }
  catch (error) {
    shift.err(`${PREFIX}${what} not written to ${shift.busPath}: ${error instanceof Error ? error.message : String(error)}`)
  }
}

export function busPrOpened(shift: PrOpenedBus): TreePrCliPorts['opened'] {
  return (cardId, pr) => appendShiftEvent(shift, `${PR_OPENED} of PR #${pr}`, () => ({ type: PR_OPENED, cardId, pr, dedupeKey: `${PR_OPENED}:${cardId}:${pr}`, payload: { pr } }))
}

export function busTouchesFollowed(shift: PrOpenedBus): NonNullable<TreePrCliPorts['followed']> {
  return (cardId, pr, paths) => appendShiftEvent(shift, `${TOUCHES_FOLLOWED} of PR #${pr}`, () => ({ type: TOUCHES_FOLLOWED, cardId, pr, dedupeKey: `${TOUCHES_FOLLOWED}:${cardId}:${pr}`, payload: { paths: [...paths], reason: followedLine(paths) } }))
}

export function busScopeWidened(shift: PrOpenedBus, bus: Pick<TreePrBus, 'cardReads'>): NonNullable<TreePrCliPorts['widened']> {
  return (cardId, pr, paths) => appendShiftEvent(shift, `${SCOPE_WIDENED} of PR #${pr}`, (db) => {
    const admitted = cardContract(db, cardReadsOf(db, bus.cardReads(db)), cardId)
    if (admitted === null)
      throw new Error(`card #${cardId} has no admission to widen`)
    return { type: SCOPE_WIDENED, cardId, pr, dedupeKey: `${SCOPE_WIDENED}:concept:${cardId}:${pr}:${admitted.admissionEventId}:${textSha([...paths].sort().join('\n'))}`, payload: { paths: [...paths], admission: admitted.admissionEventId, detail: CONCEPT_WIDENING_REASON } }
  })
}

export function busCardStopped(shift: PrOpenedBus): TreePrCliPorts['stopped'] {
  return (cardId, why, code) => appendShiftEvent(shift, `${CARD_STOPPED} of card #${cardId}`, (db) => {
    const start = latestStartOf(shift.bus, db, cardId)
    return { type: CARD_STOPPED, cardId, pr: null, dedupeKey: `${CARD_STOPPED}:tree-pr:${start.dedupe_key}`, payload: { reason: 'fault', detail: `tree-pr: card #${cardId}: ${why}`, code } }
  })
}

export function busCardWaited(shift: PrOpenedBus): TreePrCliPorts['waited'] {
  return (cardId, wait) => appendShiftEvent(shift, `${CARD_STOPPED} of card #${cardId}`, (db) => {
    const start = latestStartOf(shift.bus, db, cardId)
    const scope = wait.widen.length === 0 ? {} : { widen: wait.widen, touches: wait.touches }
    return { type: CARD_STOPPED, cardId, pr: null, dedupeKey: `${CARD_STOPPED}:tree-pr:${start.dedupe_key}`, payload: { reason: QUESTION_AGENT, detail: `tree-pr: card #${cardId}: ${wait.detail}`, code: wait.code, ...scope } }
  })
}

export function busCardReturned(shift: PrOpenedBus): TreePrCliPorts['returned'] {
  return (cardId, code, why) => appendShiftEvent(shift, `${CARD_WAITING} of card #${cardId}`, (db) => {
    const start = latestStartOf(shift.bus, db, cardId)
    const returns = refusalCodesSince(shift.bus, db, cardId, start).length + 1
    return { type: CARD_WAITING, cardId, pr: null, dedupeKey: `${CARD_WAITING}:${RETURNED_TO_SESSION}:${start.dedupe_key}:${returns}`, payload: { reason: RETURNED_TO_SESSION, code, detail: `tree-pr: card #${cardId}: returned to its session: ${why}` } }
  })
}

export function busLastRefusal(bus: Pick<TreePrBus, 'openReadOnly' | 'events' | 'latest'>, busPath: string): TreePrCliPorts['lastRefusal'] {
  return (cardId) => {
    if (!existsSync(busPath))
      return null
    const db = bus.openReadOnly(busPath)
    try {
      const start = latestStartOrNull(bus, db, cardId)
      return start === null ? null : refusalCodesSince(bus, db, cardId, start)[0] ?? null
    }
    finally {
      db.close()
    }
  }
}

function cardTextOf(bus: Pick<TreePrBus, 'cardReads'>, db: DatabaseSync, cardId: number): string | null {
  return cardContract(db, cardReadsOf(db, bus.cardReads(db)), cardId)?.text ?? null
}

export function claudeResume(bus: TreePrBus, client: ClientAdapter, busPath: string, binary?: string, ceilingMs = RETURN_CEILING_MINUTES * 60_000, programs: Programs = processPrograms): TreePrCliPorts['resume'] {
  return (cardId, worktree, prompt) => {
    if (!existsSync(busPath))
      return false
    const db = bus.openReadOnly(busPath)
    let session: string | undefined
    let cardText: string | null = null
    try {
      session = cardSessionOf(answerCardReadsOf(db, bus), cardId)?.session
      cardText = cardTextOf(bus, db, cardId)
    }
    finally {
      db.close()
    }
    if (session === undefined)
      return false
    const invocation = clientInvocation(client, { kind: 'resume', role: 'launch', session, cwd: worktree, prompt, addDirs: [], pick: { model: null }, policy: policyOf('launch', { gateCommands: readShiftGate(worktree).prepush, tools: cardToolsOf(`${cardId}.md`, cardText) }) })
    const { exitCode, startError, runError } = programs.runInTerminal(binary ?? invocation.command, invocation.args, { cwd: worktree, env: { ...withAccountToken(sessionEnv(client, process.env, cardId)), ...invocation.env }, input: 'dropped', timeoutMs: ceilingMs, endSignal: 'SIGKILL' })
    return startError === null && runError === null && exitCode === 0
  }
}

const CARD_TURNS = [CARD_STARTED, CARD_CONTINUED, CARD_STOPPED]

export function busAtContextLine(bus: Pick<TreePrBus, 'openReadOnly' | 'latest'>, busPath: string): NonNullable<TreePrCliPorts['atContextLine']> {
  return (cardId, worktree) => {
    if (!existsSync(busPath))
      return false
    const db = bus.openReadOnly(busPath)
    try {
      const turn = bus.latest(db, { card: cardId, types: CARD_TURNS })
      const session = turn?.data?.session
      return turn !== null && turn.type !== CARD_STOPPED && typeof session === 'string' && reachedContextLine(worktree, session)
    }
    finally {
      db.close()
    }
  }
}

export function busCardText(bus: Pick<TreePrBus, 'openReadOnly' | 'cardReads'>, busPath: string): TreePrCliPorts['card'] {
  return (cardId) => {
    if (!existsSync(busPath))
      return null
    const db = bus.openReadOnly(busPath)
    try {
      return cardTextOf(bus, db, cardId)
    }
    finally {
      db.close()
    }
  }
}

export function shiftWaitAsk(cardId: number | null, text: string): LaunchWaitAsk {
  return { need: 'decision', question: growthQuestion(cardId, text), ...(cardId === null ? { command: OWNER_ANSWER_START } : { command: cardDecisionCommand(cardId), card: cardId }) }
}

export type ShiftWaitOpener = (db: DatabaseSync, ts: string, actor: string, ask: LaunchWaitAsk) => string

export function busOwnerWait(shift: PrOpenedBus, ownerWait: ShiftWaitOpener): OwnerWaitOpener {
  return (cardId, text) => {
    const db = shift.bus.open(shift.busPath)
    try {
      return ownerWait(db, shift.now().toISOString(), `worker:shift:${shift.pid}`, { ...shiftWaitAsk(cardId, text), lift: { on: ['decision', 'amend'] } })
    }
    finally {
      db.close()
    }
  }
}

function cardIdOf(word: string): number | null {
  return /^[1-9]\d*$/.test(word) ? Number(word) : null
}

function outcomeLine(cardId: number, outcome: Exclude<TreePr, { kind: 'problem' }>): string {
  if (outcome.kind === 'pr')
    return `${PREFIX}card #${cardId}: PR #${outcome.number}`
  if (outcome.kind === 'kept')
    return `${PREFIX}card #${cardId}: push policy none, the tree and the report are left as they are`
  return `${PREFIX}card #${cardId}: nothing to commit or push`
}

export function runTreePr(argv: string[], ports: TreePrCliPorts, out: (line: string) => void = line => process.stdout.write(`${line}\n`)): number {
  const [cardWord, worktree, report] = argv
  const cardId = cardWord === undefined ? null : cardIdOf(cardWord)
  if (cardId === null || worktree === undefined) {
    out(`${PREFIX}usage: tree-pr <card id> <worktree> [<session report>]`)
    return 2
  }
  const atLine = ports.atContextLine?.(cardId, worktree) === true
  const green = atLine ? ports.greenGate?.(cardId, worktree) ?? null : null
  if (leftAtContextLine(atLine, green !== null)) {
    out(`${PREFIX}card #${cardId}: the session stopped at the context warn with no green gate recorded on its tree, so the tree is left as it is and nothing is pushed; the bus continues the card from its handoff`)
    return 0
  }
  if (green !== null)
    out(`${PREFIX}card #${cardId}: the session stopped at the context warn after a green gate on its tree ${green}, so the node pushes the tree and the gate does not run again`)
  const refuse = (why: string, reason: RefusalReason): number => {
    ports.stopped(cardId, why, refusalOf([{ reason, task: '', paths: [] }]).code)
    out(`${PREFIX}card #${cardId}: ${why}`)
    return 1
  }
  const text = ports.card(cardId)
  if (text === null)
    return refuse(`the bus holds no card body of card #${cardId} that parses; the tree is left uncommitted`, 'no-card-body')
  const parsed = parseParkingFile(`${cardId}.md`, text)
  if (parsed.kind === 'refused')
    return refuse(parsed.reason, 'card-unparsed')
  return settleTree(cardId, shiftTreeCard(parsed.parked.task, ports.catalog?.() ?? EMPTY_CATALOG, parsed.parked.creates), { worktree, report }, ports, out)
}

interface TreePlaces {
  worktree: string
  report: string | undefined
}

function reportOf(report: string | undefined): string | null {
  return report !== undefined && existsSync(report) ? readFileSync(report, 'utf8') : null
}

export function returnPrompt(cardId: number, why: string, refusal: Refusal, places: TreePlaces): string {
  return [
    `${PREFIX}card #${cardId}: ${why}.`,
    `The card returns to you once for ${refusal.code}. In ${places.worktree}, without changing the card's touches or its body:`,
    ...refusal.tasks.map(task => `- ${task}`),
    `Then repeat the card's witnesses, ${pnpmCommand('typecheck')} and ${pnpmCommand('lint')}, each as its own command, write the shift report ${treeReportPath(places.worktree)} again, and end the session: the shift checks the tree again and opens the pull request. The same refusal a second time is a wait for the window.`,
  ].join('\n')
}

function reportMissing(cardId: number, places: TreePlaces, ports: TreePrCliPorts, first: boolean): string | null {
  if (places.report === undefined || ports.collect === undefined)
    return null
  const collection = ports.collect(places.worktree, places.report)
  if (collection.kind === 'collected' || (!first && collection.kind === 'absent'))
    return null
  return `${missingReportDetail(cardId, collection, '0')}; the tree is left uncommitted`
}

function recordOpened(cardId: number, outcome: Extract<TreePr, { kind: 'pr' }>, ports: TreePrCliPorts): void {
  const pr = Number(outcome.number)
  ports.opened(cardId, pr)
  if (outcome.followed.length > 0)
    ports.followed?.(cardId, pr, outcome.followed)
  if (outcome.widened !== undefined)
    ports.widened?.(cardId, pr, outcome.widened)
}

function settleTree(cardId: number, card: TreeCard, places: TreePlaces, ports: TreePrCliPorts, out: (line: string) => void): number {
  for (let first = true; ; first = false) {
    const missing = reportMissing(cardId, places, ports, first)
    if (missing !== null) {
      ports.stopped(cardId, missing, REPORT_MISSING)
      out(`${PREFIX}card #${cardId}: ${missing}`)
      return 1
    }
    const outcome = treePr(ports, card, places.worktree, reportOf(places.report ?? treeReportPath(places.worktree)))
    if (outcome.kind !== 'problem') {
      if (outcome.kind === 'pr')
        recordOpened(cardId, outcome, ports)
      out(outcomeLine(cardId, outcome))
      return 0
    }
    const refusal = refusalOf(outcome.gaps)
    const wait = (detail: string, widen: string[]): number => {
      ports.waited(cardId, { code: refusal.code, detail, widen, touches: card.touches })
      out(`${PREFIX}card #${cardId}: ${detail}`)
      return 1
    }
    if (refusal.class === 'c') {
      ports.stopped(cardId, outcome.why, refusal.code)
      out(`${PREFIX}card #${cardId}: ${outcome.why}`)
      return 1
    }
    if (refusal.class === 'b')
      return wait(`${outcome.why}; ${refusal.code} changes the card's contract, so the card waits for the window to amend its touches by ${refusal.paths.join(', ')}; the session leaves them unchanged`, refusal.paths)
    if (ports.lastRefusal(cardId) === refusal.code)
      return wait(`${outcome.why}; ${refusal.code} came back right after the card was returned to its session for it, so the card waits for the window`, [])
    ports.returned(cardId, refusal.code, outcome.why)
    out(`${PREFIX}card #${cardId}: returned to its session for ${refusal.code}: ${outcome.why}`)
    if (!ports.resume(cardId, places.worktree, returnPrompt(cardId, outcome.why, refusal, places)))
      return wait(`${outcome.why}; the session the card was returned to for ${refusal.code} did not run to its end, so the card waits for the window`, [])
  }
}
