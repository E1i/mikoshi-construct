import type { DatabaseSync } from 'node:sqlite'
import type { BusCatalog, QualityBus } from '../../ci/card-runs.js'
import type { ClientAdapter } from '../../ports/client/contract.js'
import type { LaunchWaitAsk } from './launch-executor.js'
import type { ReportCollection } from './report-collect.js'
import type { OwnerWaitOpener, Refusal, RefusalReason, TreeCard, TreePr, TreePrPorts } from './tree-pr.js'
import { spawnSync } from 'node:child_process'
import { existsSync, readFileSync, realpathSync } from 'node:fs'
import process from 'node:process'
import { fileURLToPath } from 'node:url'
import { cardToolsOf, parseParkingFile } from '../../../src/card/parking.js'
import { readShiftGate } from '../../../src/manifest.js'
import { busCheckCatalog, EMPTY_CATALOG } from '../../ci/card-runs.js'
import { leftAtContextLine } from '../../ci/gate-runs.js'
import { greenGateOfCard } from '../../ci/prepush.js'
import { defaultBusPath } from '../../core/bus-path.js'
import { busCardDecisions } from '../../core/card-decisions.js'
import { cardReadsOf } from '../../core/card-reads.js'
import { OWNER_ANSWER_START } from '../../core/consumer-commands.js'
import { CARD_CONTINUED, CARD_STARTED, CARD_STOPPED, CARD_WAITING, PR_OPENED, QUESTION_AGENT, TOUCHES_FOLLOWED } from '../../core/events.js'
import { pnpmCommand } from '../../core/owner-commands.js'
import { treeReportPath } from '../../core/places.js'
import { pushPolicyOf } from '../../core/push-policy.js'
import { cardContract } from '../../intake/card-contract.js'
import { cardDecisionCommand } from '../../policy/shards.js'
import { claudeAdapterWith } from '../../ports/client/claude/adapter.js'
import { launchPolicy } from '../../ports/client/role-policy.js'
import { execGh, stdoutOrThrow } from '../../ports/gh.js'
import { pnpmRerun, processGit } from '../../ports/git.js'
import { clientInvocation, sessionEnv } from '../../ports/session.js'
import { settingsFlag, shiftSettings } from '../../ports/shift-settings.js'
import { cardAllowances, LAUNCH_BUS } from '../../supervisor/composition.js'
import { cardSessionOf } from '../answer/answer-source.js'
import { reachedContextLine } from './continuation.js'
import { collectReport, missingReportDetail, REPORT_MISSING } from './report-collect.js'
import { followedLine, refusalOf, shiftTreeCard, treePr } from './tree-pr.js'

const { appendEvent, cardReads, events, latest, open: openBus, openReadOnly, ownerWait } = LAUNCH_BUS

export const PREFIX = '[shift:tree-pr] '

export const RETURNED_TO_SESSION = 'tree-pr-return'

export const RETURN_CEILING_MINUTES = 60

export function busAllowances(busPath: string): (cardId: number) => string[] {
  return busCardDecisions(openReadOnly, busPath, (db, cardId) => cardAllowances(db)(cardId))
}

export function busClosedWaitTexts(busPath: string): (cardId: number) => string[] {
  return busCardDecisions(openReadOnly, busPath, (db, cardId) => cardReadsOf(db, cardReads(db)).closedWaitTextsOf(cardId))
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

function latestStartOrNull(db: DatabaseSync, cardId: number): LatestStart | null {
  return latest(db, { card: cardId, types: [CARD_STARTED] })
}

function latestStartOf(db: DatabaseSync, cardId: number): LatestStart {
  const start = latestStartOrNull(db, cardId)
  if (start === null)
    throw new Error(`card #${cardId} has no ${CARD_STARTED} to stop`)
  return start
}

function refusalCodesSince(db: DatabaseSync, cardId: number, start: LatestStart): string[] {
  return events(db, { card: cardId, since: start.id, types: [CARD_WAITING, CARD_STOPPED], newestFirst: true }).flatMap(row => typeof row.data?.code === 'string' ? [row.data.code] : [])
}

function appendShiftEvent(bus: PrOpenedBus, what: string, event: (db: DatabaseSync) => ShiftEvent): void {
  try {
    const db = openBus(bus.busPath)
    try {
      const ts = bus.now().toISOString()
      appendEvent(db, { ts, actor: `worker:shift:${bus.pid}`, head: null, legacy: false, ...event(db) })
    }
    finally {
      db.close()
    }
  }
  catch (error) {
    bus.err(`${PREFIX}${what} not written to ${bus.busPath}: ${error instanceof Error ? error.message : String(error)}`)
  }
}

export function busPrOpened(bus: PrOpenedBus): TreePrCliPorts['opened'] {
  return (cardId, pr) => appendShiftEvent(bus, `${PR_OPENED} of PR #${pr}`, () => ({ type: PR_OPENED, cardId, pr, dedupeKey: `${PR_OPENED}:${cardId}:${pr}`, payload: { pr } }))
}

export function busTouchesFollowed(bus: PrOpenedBus): NonNullable<TreePrCliPorts['followed']> {
  return (cardId, pr, paths) => appendShiftEvent(bus, `${TOUCHES_FOLLOWED} of PR #${pr}`, () => ({ type: TOUCHES_FOLLOWED, cardId, pr, dedupeKey: `${TOUCHES_FOLLOWED}:${cardId}:${pr}`, payload: { paths: [...paths], reason: followedLine(paths) } }))
}

export function busCardStopped(bus: PrOpenedBus): TreePrCliPorts['stopped'] {
  return (cardId, why, code) => appendShiftEvent(bus, `${CARD_STOPPED} of card #${cardId}`, (db) => {
    const start = latestStartOf(db, cardId)
    return { type: CARD_STOPPED, cardId, pr: null, dedupeKey: `${CARD_STOPPED}:tree-pr:${start.dedupe_key}`, payload: { reason: 'fault', detail: `tree-pr: card #${cardId}: ${why}`, code } }
  })
}

export function busCardWaited(bus: PrOpenedBus): TreePrCliPorts['waited'] {
  return (cardId, wait) => appendShiftEvent(bus, `${CARD_STOPPED} of card #${cardId}`, (db) => {
    const start = latestStartOf(db, cardId)
    const scope = wait.widen.length === 0 ? {} : { widen: wait.widen, touches: wait.touches }
    return { type: CARD_STOPPED, cardId, pr: null, dedupeKey: `${CARD_STOPPED}:tree-pr:${start.dedupe_key}`, payload: { reason: QUESTION_AGENT, detail: `tree-pr: card #${cardId}: ${wait.detail}`, code: wait.code, ...scope } }
  })
}

export function busCardReturned(bus: PrOpenedBus): TreePrCliPorts['returned'] {
  return (cardId, code, why) => appendShiftEvent(bus, `${CARD_WAITING} of card #${cardId}`, (db) => {
    const start = latestStartOf(db, cardId)
    const returns = refusalCodesSince(db, cardId, start).length + 1
    return { type: CARD_WAITING, cardId, pr: null, dedupeKey: `${CARD_WAITING}:${RETURNED_TO_SESSION}:${start.dedupe_key}:${returns}`, payload: { reason: RETURNED_TO_SESSION, code, detail: `tree-pr: card #${cardId}: returned to its session: ${why}` } }
  })
}

export function busLastRefusal(busPath: string): TreePrCliPorts['lastRefusal'] {
  return (cardId) => {
    if (!existsSync(busPath))
      return null
    const db = openReadOnly(busPath)
    try {
      const start = latestStartOrNull(db, cardId)
      return start === null ? null : refusalCodesSince(db, cardId, start)[0] ?? null
    }
    finally {
      db.close()
    }
  }
}

function cardTextOf(db: DatabaseSync, cardId: number): string | null {
  return cardContract(db, cardReadsOf(db, cardReads(db)), cardId)?.text ?? null
}

export function claudeResume(client: ClientAdapter, busPath: string, binary?: string, ceilingMs = RETURN_CEILING_MINUTES * 60_000): TreePrCliPorts['resume'] {
  return (cardId, worktree, prompt) => {
    if (!existsSync(busPath))
      return false
    const db = openReadOnly(busPath)
    let session: string | undefined
    let cardText: string | null = null
    try {
      session = cardSessionOf(LAUNCH_BUS, db, cardId)?.session
      cardText = cardTextOf(db, cardId)
    }
    finally {
      db.close()
    }
    if (session === undefined)
      return false
    const invocation = clientInvocation(client, { kind: 'resume', role: 'launch', session, cwd: worktree, prompt, addDirs: [], pick: { model: null }, policy: launchPolicy(readShiftGate(worktree).prepush, cardToolsOf(`${cardId}.md`, cardText)) })
    const run = spawnSync(binary ?? invocation.command, invocation.args, { cwd: worktree, env: { ...sessionEnv(client, process.env, cardId), ...invocation.env }, stdio: ['ignore', 'inherit', 'inherit'], timeout: ceilingMs, killSignal: 'SIGKILL' })
    return run.error === undefined && run.status === 0
  }
}

const CARD_TURNS = [CARD_STARTED, CARD_CONTINUED, CARD_STOPPED]

export function busAtContextLine(busPath: string): NonNullable<TreePrCliPorts['atContextLine']> {
  return (cardId, worktree) => {
    if (!existsSync(busPath))
      return false
    const db = openReadOnly(busPath)
    try {
      const turn = latest(db, { card: cardId, types: CARD_TURNS })
      const session = turn?.data?.session
      return turn !== null && turn.type !== CARD_STOPPED && typeof session === 'string' && reachedContextLine(worktree, session)
    }
    finally {
      db.close()
    }
  }
}

export function busCardText(busPath: string): TreePrCliPorts['card'] {
  return (cardId) => {
    if (!existsSync(busPath))
      return null
    const db = openReadOnly(busPath)
    try {
      return cardTextOf(db, cardId)
    }
    finally {
      db.close()
    }
  }
}

const REAL_BUS: PrOpenedBus = { busPath: defaultBusPath(), pid: process.pid, now: () => new Date(), err: line => process.stderr.write(`${line}\n`) }

const QUALITY_BUS: QualityBus = { openReadOnly, open: openBus, appendEvent, events }

const REAL_GIT: TreePrPorts['git'] = (cwd, args) => processGit.read(cwd, args)

export function shiftWaitAsk(cardId: number | null, text: string): LaunchWaitAsk {
  return { need: 'decision', text, ...(cardId === null ? { command: OWNER_ANSWER_START } : { command: cardDecisionCommand(cardId), card: cardId }) }
}

function busOwnerWait(bus: PrOpenedBus): OwnerWaitOpener {
  return (cardId, text) => {
    const db = openBus(bus.busPath)
    try {
      return ownerWait(db, bus.now().toISOString(), `worker:shift:${bus.pid}`, { ...shiftWaitAsk(cardId, text), lift: { on: ['decision', 'amend'] } })
    }
    finally {
      db.close()
    }
  }
}

function realPorts(client: ClientAdapter): TreePrCliPorts {
  return {
    git: REAL_GIT,
    rebuild: pnpmRerun,
    ownerWait: busOwnerWait(REAL_BUS),
    allowances: busAllowances(REAL_BUS.busPath),
    closedWaitTexts: busClosedWaitTexts(REAL_BUS.busPath),
    gh: stdoutOrThrow(execGh),
    pushPolicy: worktree => pushPolicyOf(REAL_GIT, worktree),
    card: busCardText(REAL_BUS.busPath),
    opened: busPrOpened(REAL_BUS),
    followed: busTouchesFollowed(REAL_BUS),
    stopped: busCardStopped(REAL_BUS),
    waited: busCardWaited(REAL_BUS),
    lastRefusal: busLastRefusal(REAL_BUS.busPath),
    returned: busCardReturned(REAL_BUS),
    resume: claudeResume(client, REAL_BUS.busPath),
    collect: (worktree, saved) => collectReport(LAUNCH_BUS, worktree, saved),
    atContextLine: busAtContextLine(REAL_BUS.busPath),
    greenGate: (cardId, worktree) => greenGateOfCard(worktree, cardId, QUALITY_BUS, REAL_BUS.busPath),
    catalog: () => busCheckCatalog(QUALITY_BUS, REAL_BUS.busPath),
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
  return settleTree(cardId, shiftTreeCard(parsed.parked.task, ports.catalog?.() ?? EMPTY_CATALOG), { worktree, report }, ports, out)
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

if (process.argv[1] !== undefined && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url))
  process.exitCode = runTreePr(process.argv.slice(2), realPorts(claudeAdapterWith({ shiftSettings, settingsFlag })))
