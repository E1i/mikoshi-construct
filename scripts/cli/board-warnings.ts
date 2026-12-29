import type { BusFacts } from '../../src/commands/board/bus.js'
import type { HoldReads, StopRow } from '../core/card/card-hold.js'
import type { RecordedVerdict } from '../nodes/update/update-executor.js'
import type { GitHub } from '../ports/github.js'
import type { SessionHosts } from '../ports/session-hosts.js'
import type { SlotKind } from '../supervisor/scheduler.js'
import type { WindowOverhead } from '../window/board.js'
import type { BoardPageRepository } from './board-page/bus-port.js'
import { outsideTouchesStopsOn } from '../core/card/card-hold.js'
import { SESSION_HOSTS_FILE } from '../core/layout/factory-paths.js'
import { holdReason, questionReleasedLine, unexplainedStall } from '../nodes/launch/launch-holds.js'
import { ownerWaitingLine } from '../nodes/launch/owner-waiting-pr.js'
import { REVIEW_RULES_VERSION } from '../nodes/review/review-executor.js'
import { recordedVerdictOn } from '../nodes/update/update-executor.js'
import { Meter } from '../ports/meter.js'
import { sessionHostsOnMain } from '../ports/session-hosts.js'
import { MAIN_BRANCH } from '../ports/snapshot.js'
import { slotsOf, slotsVariable } from '../supervisor/scheduler.js'
import { holdsReadBy } from '../window/watch-holds.js'
import { IN_FLIGHT_CARDS, stalledOf, stallLine } from '../window/watch.js'
import { windowOpenPrs } from '../window/window-prs.js'
import { rerunModeOf } from './check-catalog.js'

export type WarningLevel = 'amber' | 'red'

export interface BoardWarning {
  level: WarningLevel
  text: string
}

export interface SessionContext {
  who: string
  context: number
}

export interface WarningReadings {
  contexts: readonly SessionContext[]
  contextLimit: number | null
  warnRatio: number | null
  openPrs: number
  openPrLimit: number | null
  ownerWaits: number
  stalls: readonly string[]
  savingOff: boolean
  stalePasses?: number
}

export const SAVING_OFF_WARNING = 'BUS_RERUN=by-layers, but main is strict: true (or a ruleset requires up-to-date) — the saving is off'
export const LAUNCH_GATE_SLOTS: SlotKind = 'review'
export const UP_TO_DATE_READ_MS = 10 * 60_000
const REPO = 'repos/{owner}/{repo}'
export const MAIN_PROTECTION_ENDPOINT = `${REPO}/branches/${MAIN_BRANCH}/protection`
export const MAIN_RULES_ENDPOINT = `${REPO}/rules/branches/${MAIN_BRANCH}`
const REQUIRED_CHECKS_RULE = 'required_status_checks'
const THOUSAND = 1_000

function thousands(tokens: number): string {
  return `${Math.round(tokens / THOUSAND)}k`
}

function eddiesLine(limit: number | null, warnRatio: number | null): number | null {
  return limit === null || warnRatio === null || warnRatio > 1 ? null : limit * warnRatio
}

function contextWarning({ who, context }: SessionContext, limit: number | null, line: number | null): BoardWarning[] {
  const reading = `${who}: ctx ${thousands(context)}${limit === null ? '' : ` of ${thousands(limit)}`}`
  if (limit !== null && context > limit)
    return [{ level: 'red', text: `${reading}, over the limit` }]
  return line !== null && context >= line ? [{ level: 'amber', text: `${reading}, past the Eddies line ${thousands(line)}` }] : []
}

function openPrWarning(openPrs: number, limit: number | null): BoardWarning[] {
  return limit !== null && openPrs > limit ? [{ level: 'amber', text: `${openPrs} open PRs, over the limit of ${limit} from ${slotsVariable(LAUNCH_GATE_SLOTS)}` }] : []
}

function ownerWaitWarning(waits: number): BoardWarning[] {
  return waits === 0 ? [] : [{ level: 'amber', text: `${waits} open owner wait${waits === 1 ? '' : 's'}` }]
}

export function stalePassText(count: number): string {
  return `${count} open pass verdict${count === 1 ? '' : 's'} under review rules older than version ${REVIEW_RULES_VERSION}`
}

function stalePassWarning(count: number | undefined): BoardWarning[] {
  return count === undefined || count === 0 ? [] : [{ level: 'amber', text: stalePassText(count) }]
}

export function sessionHostsWarnings(root: string, read: (root: string) => SessionHosts = sessionHostsOnMain): BoardWarning[] {
  const listed = read(root)
  if (listed.kind === 'unread')
    return [{ level: 'red', text: listed.reason }]
  return listed.kind === 'absent' || listed.hosts.length === 0 ? [] : [{ level: 'amber', text: `card sessions may also reach ${listed.hosts.join(', ')} (${SESSION_HOSTS_FILE} on main)` }]
}

function underOlderRules(verdict: RecordedVerdict | null): boolean {
  return verdict === null || verdict.rulesVersion === null || verdict.rulesVersion < REVIEW_RULES_VERSION
}

export function outsideTouchesStopsReadBy(holds: HoldReads, stops: readonly StopRow[]): Map<number, string> {
  return outsideTouchesStopsOn(holdsReadBy(holds), stops)
}

export function stalePassCountOf(board: Pick<BoardPageRepository, 'openPasses' | 'events'>): number {
  return readOr(() => board.openPasses().filter(({ pr, head }) => underOlderRules(recordedVerdictOn(board.events, pr, head))).length, 0)
}

export function boardWarnings(readings: WarningReadings): BoardWarning[] {
  const line = eddiesLine(readings.contextLimit, readings.warnRatio)
  return [
    ...readings.contexts.flatMap(session => contextWarning(session, readings.contextLimit, line)),
    ...openPrWarning(readings.openPrs, readings.openPrLimit),
    ...ownerWaitWarning(readings.ownerWaits),
    ...readings.stalls.map((stall): BoardWarning => ({ level: unexplainedStall(stall) ? 'red' : 'amber', text: stall })),
    ...(readings.savingOff ? [{ level: 'amber', text: SAVING_OFF_WARNING } as const] : []),
    ...stalePassWarning(readings.stalePasses),
  ]
}

function readOr<T>(read: () => T, unread: T): T {
  try {
    return read()
  }
  catch {
    return unread
  }
}

export function openPrLimitOf(env: NodeJS.ProcessEnv): number | null {
  return readOr<number | null>(() => slotsOf(LAUNCH_GATE_SLOTS, env), null)
}

export function openPrCountOf(board: Pick<BoardPageRepository, 'openPullRequests'>): number {
  return readOr(() => windowOpenPrs(board).length, 0)
}

export function stallLines(board: Pick<BoardPageRepository, 'lastEventsOfCardsIn'>, pulse: string | null, now: Date): string[] {
  const cards = readOr(() => board.lastEventsOfCardsIn(IN_FLIGHT_CARDS), []).map(({ cardId, id, type, ts }) => ({ cardId, lastEventId: id, lastType: type, lastTs: ts }))
  return stalledOf(cards, pulse ?? undefined, now.getTime()).map(stall => stallLine(stall, now.getTime()))
}

export function plannedStallLines(board: Pick<BoardPageRepository, 'launch'>, overhead: WindowOverhead, now: Date): string[] {
  const { launch } = board
  const stalls = readOr(() => launch.planned(now.getTime()), []).map(card => `#${card.cardId} planned and startable, not started for ${card.minutes} minutes: ${holdReason(card.hold)}`)
  return [...stalls, ...readOr(() => launch.released(now.getTime()), []).map(questionReleasedLine), ...readOr(() => launch.ownerWaiting(now.getTime()), []).map(ownerWaitingLine), ...readOr(() => overhead.warningLinesAt(now), [])]
}

function protectionStrict(meter: Meter): boolean {
  return readOr(() => (meter.get(MAIN_PROTECTION_ENDPOINT) as { required_status_checks?: { strict?: unknown } | null } | null)?.required_status_checks?.strict === true, false)
}

interface BranchRule {
  type?: unknown
  parameters?: { strict_required_status_checks_policy?: unknown } | null
}

function rulesetStrict(meter: Meter): boolean {
  return readOr(() => {
    const rules = meter.get(MAIN_RULES_ENDPOINT)
    return Array.isArray(rules) && (rules as BranchRule[]).some(rule => rule.type === REQUIRED_CHECKS_RULE && rule.parameters?.strict_required_status_checks_policy === true)
  }, false)
}

export class MainUpToDate {
  private last: { at: number, required: boolean } | null = null

  constructor(private readonly gitHub: GitHub, private readonly nowMs: () => number) {}

  required(): boolean {
    const now = this.nowMs()
    if (this.last === null || now - this.last.at >= UP_TO_DATE_READ_MS) {
      const meter = new Meter(this.gitHub, this.nowMs)
      this.last = { at: now, required: protectionStrict(meter) || rulesetStrict(meter) }
    }
    return this.last.required
  }
}

export function savingOff(env: NodeJS.ProcessEnv, main: MainUpToDate): boolean {
  return readOr(() => rerunModeOf(env) === 'by-layers' && main.required(), false)
}

export function overheadBusFacts(board: Pick<BoardPageRepository, 'facts'>, overhead: WindowOverhead, now: Date): BusFacts {
  return board.facts(now, at => overhead.readingAt(at))
}
