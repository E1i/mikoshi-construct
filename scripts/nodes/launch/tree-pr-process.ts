import type { BusCatalog } from '../../ci/card-runs.js'
import type { CardStartRow, TreePullRequestRepository, TreePullRequests } from '../../core/repositories/tree-pull-request-repository.js'
import type { Programs } from '../../ports/child-process.js'
import type { ClientAdapter } from '../../ports/client/contract.js'
import type { LaunchWaitAsk } from './launch-executor.js'
import type { ReportCollection } from './report-collect.js'
import type { OwnerWaitOpener, Refusal, RefusalReason, TreeCard, TreePr, TreePrPorts } from './tree-pr.js'
import { existsSync, readFileSync } from 'node:fs'
import os from 'node:os'
import process from 'node:process'
import { cardToolsOf, parseParkingFile } from '../../../src/card/parking.js'
import { textSha } from '../../../src/card/text-sha.js'
import { readShiftGate } from '../../../src/manifest.js'
import { EMPTY_CATALOG } from '../../ci/card-runs.js'
import { leftAtContextLine } from '../../ci/gate-runs.js'
import { OWNER_ANSWER_START } from '../../core/command-registry/consumer-commands.js'
import { pnpmCommand } from '../../core/command-registry/owner-commands.js'
import { CARD_STARTED, CARD_STOPPED, CARD_WAITING, PR_OPENED, QUESTION_AGENT, SCOPE_WIDENED, TOUCHES_FOLLOWED } from '../../core/events/events.js'
import { growthQuestion } from '../../core/ports/bus-questions.js'
import { treeReportPath } from '../../core/session/places.js'
import { modelPickOf } from '../../policy/model-policy.js'
import { policyOf } from '../../policy/role-contract.js'
import { cardDecisionCommand } from '../../policy/shards.js'
import { processPrograms } from '../../ports/child-process.js'
import { clientInvocation, FENCE_STOP_SIGNAL, sessionEnv, withAccountToken } from '../../ports/session.js'
import { sessionFence } from '../../ports/shift-settings.js'
import { launchDirOf } from '../../ports/tree-publish.js'
import { cardSessionOf } from '../answer/answer-source.js'
import { reachedContextLine } from './continuation.js'
import { isLimitWait, launchLogPath, limitWaitWords, missingReportDetail, REPORT_MISSING, threadInTheLaunchLog, usageLimitAtTheEnd } from './report-collect.js'
import { CONCEPT_WIDENING_REASON, followedLine } from './tree-pr-widening.js'
import { refusalOf, shiftTreeCard, treePr } from './tree-pr.js'

export const PREFIX = '[shift:tree-pr] '

export const RETURNED_TO_SESSION = 'tree-pr-return'
export const RETURN_CEILING_MINUTES = 60

export function busAllowances(bus: TreePullRequests, busPath: string): (cardId: number) => string[] {
  return cardId => bus.read(busPath, [], repository => repository.allowancesOf(cardId))
}

export function busClosedWaitTexts(bus: TreePullRequests, busPath: string): (cardId: number) => string[] {
  return cardId => bus.read(busPath, [], repository => repository.closedWaitTextsOf(cardId))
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
  waitOfTheReturned?: (cardId: number, worktree: string) => string | null
  collect?: (worktree: string, saved: string) => ReportCollection
  atContextLine?: (cardId: number, worktree: string) => boolean
  greenGate?: (cardId: number, worktree: string) => string | null
  catalog?: () => BusCatalog
}

export interface PrOpenedBus {
  bus: TreePullRequests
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

function startToStop(repository: TreePullRequestRepository, cardId: number): CardStartRow {
  const start = repository.latestStartOf(cardId)
  if (start === null)
    throw new Error(`card #${cardId} has no ${CARD_STARTED} to stop`)
  return start
}

function appendShiftEvent(shift: PrOpenedBus, what: string, event: (repository: TreePullRequestRepository) => ShiftEvent): void {
  try {
    shift.bus.write(shift.busPath, (repository) => {
      const ts = shift.now().toISOString()
      repository.append({ ts, actor: `worker:shift:${shift.pid}`, head: null, legacy: false, ...event(repository) })
    })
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

export function busScopeWidened(shift: PrOpenedBus): NonNullable<TreePrCliPorts['widened']> {
  return (cardId, pr, paths) => appendShiftEvent(shift, `${SCOPE_WIDENED} of PR #${pr}`, (repository) => {
    const admitted = repository.admittedCardOf(cardId)
    if (admitted === null)
      throw new Error(`card #${cardId} has no admission to widen`)
    return { type: SCOPE_WIDENED, cardId, pr, dedupeKey: `${SCOPE_WIDENED}:concept:${cardId}:${pr}:${admitted.admission}:${textSha([...paths].sort().join('\n'))}`, payload: { paths: [...paths], admission: admitted.admission, detail: CONCEPT_WIDENING_REASON } }
  })
}

export function busCardStopped(shift: PrOpenedBus): TreePrCliPorts['stopped'] {
  return (cardId, why, code) => appendShiftEvent(shift, `${CARD_STOPPED} of card #${cardId}`, (repository) => {
    const start = startToStop(repository, cardId)
    return { type: CARD_STOPPED, cardId, pr: null, dedupeKey: `${CARD_STOPPED}:tree-pr:${start.dedupe_key}`, payload: { reason: 'fault', detail: `tree-pr: card #${cardId}: ${why}`, code } }
  })
}

export function busCardWaited(shift: PrOpenedBus): TreePrCliPorts['waited'] {
  return (cardId, wait) => appendShiftEvent(shift, `${CARD_STOPPED} of card #${cardId}`, (repository) => {
    const start = startToStop(repository, cardId)
    const scope = wait.widen.length === 0 ? {} : { widen: wait.widen, touches: wait.touches }
    return { type: CARD_STOPPED, cardId, pr: null, dedupeKey: `${CARD_STOPPED}:tree-pr:${start.dedupe_key}`, payload: { reason: QUESTION_AGENT, detail: `tree-pr: card #${cardId}: ${wait.detail}`, code: wait.code, ...scope } }
  })
}

export function busCardReturned(shift: PrOpenedBus): TreePrCliPorts['returned'] {
  return (cardId, code, why) => appendShiftEvent(shift, `${CARD_WAITING} of card #${cardId}`, (repository) => {
    const start = startToStop(repository, cardId)
    const returns = repository.refusalCodesSince(cardId, start).length + 1
    return { type: CARD_WAITING, cardId, pr: null, dedupeKey: `${CARD_WAITING}:${RETURNED_TO_SESSION}:${start.dedupe_key}:${returns}`, payload: { reason: RETURNED_TO_SESSION, code, detail: `tree-pr: card #${cardId}: returned to its session: ${why}` } }
  })
}

export function busLastRefusal(bus: TreePullRequests, busPath: string): TreePrCliPorts['lastRefusal'] {
  return cardId => bus.read(busPath, null, (repository) => {
    const start = repository.latestStartOf(cardId)
    return start === null ? null : repository.refusalCodesSince(cardId, start)[0] ?? null
  })
}

function cardTextOf(repository: TreePullRequestRepository, cardId: number): string | null {
  return repository.admittedCardOf(cardId)?.text ?? null
}

interface ReturnedSession {
  session: string | undefined
  cardText: string | null
}

const NO_SESSION: ReturnedSession = { session: undefined, cardText: null }

export function claudeResume(bus: TreePullRequests, client: ClientAdapter, busPath: string, env: NodeJS.ProcessEnv, binary?: string, ceilingMs = RETURN_CEILING_MINUTES * 60_000, programs: Programs = processPrograms): TreePrCliPorts['resume'] {
  return (cardId, worktree, prompt) => {
    const { session, cardText } = bus.read<ReturnedSession>(busPath, NO_SESSION, repository => ({ session: cardSessionOf(repository.sessionReads(), cardId)?.session, cardText: cardTextOf(repository, cardId) }))
    if (session === undefined)
      return false
    const launchDir = launchDirOf(os.homedir(), busPath)
    const clientSession = client.capabilities.identity === 'reported' ? threadInTheLaunchLog(client, launchDir, cardId) : null
    const invocation = clientInvocation(client, { kind: 'resume', role: 'launch', session, clientSession, cwd: worktree, prompt, addDirs: [], pick: modelPickOf(client, 'launch'), policy: policyOf('launch', { gateCommands: readShiftGate(worktree).prepush, tools: cardToolsOf(`${cardId}.md`, cardText) }) }, { fence: sessionFence({ limitMs: ceilingMs, output: launchLogPath(launchDir, cardId), opensOutput: true }), binary })
    const endSignal = client.confinement(policyOf('launch')) === 'fence' ? FENCE_STOP_SIGNAL : 'SIGKILL'
    const { exitCode, startError, runError } = programs.runInTerminal(invocation.command, invocation.args, { cwd: worktree, env: { ...withAccountToken(sessionEnv(client, env, cardId)), ...invocation.env }, input: 'dropped', timeoutMs: ceilingMs, endSignal })
    return startError === null && runError === null && exitCode === 0
  }
}

export function waitOfTheReturned(bus: TreePullRequests, client: ClientAdapter, busPath: string, env: NodeJS.ProcessEnv): NonNullable<TreePrCliPorts['waitOfTheReturned']> {
  return (cardId, worktree) => {
    const session = bus.read(busPath, undefined, repository => cardSessionOf(repository.sessionReads(), cardId)?.session)
    const wait = session === undefined ? null : usageLimitAtTheEnd(launchDirOf(os.homedir(), busPath), client, env)({ session, worktree }, { cardId })
    return isLimitWait(wait) ? limitWaitWords(wait) : null
  }
}

export function busAtContextLine(bus: TreePullRequests, busPath: string): NonNullable<TreePrCliPorts['atContextLine']> {
  return (cardId, worktree) => bus.read(busPath, false, (repository) => {
    const turn = repository.latestTurnOf(cardId)
    const session = turn?.data?.session
    return turn !== null && turn.type !== CARD_STOPPED && typeof session === 'string' && reachedContextLine(worktree, session)
  })
}

export function busCardText(bus: TreePullRequests, busPath: string): TreePrCliPorts['card'] {
  return cardId => bus.read(busPath, null, repository => cardTextOf(repository, cardId))
}

export function shiftWaitAsk(cardId: number | null, text: string): LaunchWaitAsk {
  return { need: 'decision', question: growthQuestion(cardId, text), ...(cardId === null ? { command: OWNER_ANSWER_START } : { command: cardDecisionCommand(cardId), card: cardId }) }
}

export function busOwnerWait(shift: PrOpenedBus): OwnerWaitOpener {
  return (cardId, text) => shift.bus.write(shift.busPath, repository => repository.ownerWait(shift.now().toISOString(), `worker:shift:${shift.pid}`, { ...shiftWaitAsk(cardId, text), lift: { on: ['decision', 'amend'] } }))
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
    if (!ports.resume(cardId, places.worktree, returnPrompt(cardId, outcome.why, refusal, places))) {
      const endedOn = ports.waitOfTheReturned?.(cardId, places.worktree) ?? null
      return wait(`${outcome.why}; the session the card was returned to for ${refusal.code} did not run to its end${endedOn === null ? '' : ` (${endedOn})`}, so the card waits for the window`, [])
    }
  }
}
