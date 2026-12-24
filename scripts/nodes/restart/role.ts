import type { EventPayload } from '../../core/events.js'
import type { Role, RoleRepository, RoleRow, RoleStop, SignStamp, WindowEnd } from '../../core/roles.js'
import { roleStartQuestion } from '../../core/bus-questions.js'
import { MIKO_START } from '../../core/consumer-commands.js'
import { OWNER_WAIT_CLOSED, ROLE_RETURNED, ROLE_STOPPED, ROLE_TO_OWNER } from '../../core/events.js'
import { pnpmCommand } from '../../core/owner-commands.js'
import { OWNER } from '../../core/roles.js'

export interface RoleToOwner {
  role: Role
  handoff: string
  detail: string
  wait: string | null
}

export interface RoleReturned {
  role: Role
  handoff: string
  lastSign: string
}

function latestOf(stamps: readonly string[]): string | null {
  return stamps.reduce<string | null>((latest, ts) => latest === null || ts > latest ? ts : latest, null)
}

function earliestOf(stamps: readonly string[]): string | null {
  return stamps.reduce<string | null>((earliest, ts) => earliest === null || ts < earliest ? ts : earliest, null)
}

export function lastWindowEnd(roles: Pick<RoleRepository, 'windowReturns'>): string | null {
  return latestOf(roles.windowReturns().flatMap(returned => returned.data?.ended === undefined || returned.data.ended === null ? [] : [returned.ts]))
}

export interface SilentOwnerSession {
  role: Role
  handoff: string
  event_id: number
  last_sign: string
}

export function silentOwnerSession(owned: readonly Pick<RoleRow, 'role' | 'handoff' | 'event_id'>[], signs: readonly SignStamp[], silentSince: string): SilentOwnerSession | null {
  for (const row of owned) {
    const lastSign = latestOf(signs.filter(sign => sign.id > row.event_id).map(sign => sign.ts))
    if (lastSign !== null && lastSign < silentSince)
      return { role: row.role, handoff: row.handoff, event_id: row.event_id, last_sign: lastSign }
  }
  return null
}

function silentOwnerSessionIn(roles: RoleRepository, silentSince: string): SilentOwnerSession | null {
  const owned = roles.withTheOwner()
  if (owned.length === 0)
    return null
  return silentOwnerSession(owned, roles.windowSignsAfter(Math.min(...owned.map(row => row.event_id))), silentSince)
}

export function observeRoleStop(roles: RoleRepository, ts: string, actor: string, stop: RoleStop): boolean {
  return roles.inTransaction(() => roles.record({ ts, type: ROLE_STOPPED, actor, cardId: null, pr: null, head: null, dedupeKey: `${ROLE_STOPPED}:${stop.role}:${ts}`, payload: { ...stop }, legacy: false }))
}

const ROLE_STARTS: Record<Role, string | null> = { miko: MIKO_START, operator: null }

const CHECKOUT_ROLE_STARTS: readonly string[] = [pnpmCommand('miko')]

function ownerDetail(row: RoleRow, start: string | null): string {
  const stopped = `${row.role} stopped at its ${row.reason} threshold on ${row.handoff}; the bus raises no role`
  return start === null ? `${stopped}, and ${row.role} has no launcher since the shift runner was removed` : `${stopped}: start it in a terminal with ${start}`
}

const START_COMMANDS = [...Object.values(ROLE_STARTS).filter((start): start is string => start !== null), ...CHECKOUT_ROLE_STARTS]

interface AnsweredStartWait {
  id: string
  beat: string
}

function byWaitId(a: AnsweredStartWait, b: AnsweredStartWait): number {
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0
}

function startWaitsAWindowBeatAnswered(roles: RoleRepository): AnsweredStartWait[] {
  const opened = roles.openedWaits()
    .filter(open => open.data?.need === 'command' && START_COMMANDS.includes(open.data.command as string) && typeof open.data.id === 'string')
  if (opened.length === 0)
    return []
  const closed = new Set<unknown>([...roles.closedWaitIds(), ...roles.waitIdsClosedByAnEvent()])
  const beats = roles.windowBeatsAfter(Math.min(...opened.map(open => open.id)))
  return opened.flatMap((open) => {
    const id = open.data!.id as string
    const beat = earliestOf(beats.filter(each => each.id > open.id).map(each => each.ts))
    return closed.has(id) || beat === null ? [] : [{ id, beat }]
  }).sort(byWaitId)
}

function closeStartWaitsAWindowBeatAnswered(roles: RoleRepository, ts: string, actor: string): void {
  for (const { id, beat } of startWaitsAWindowBeatAnswered(roles))
    roles.append({ ts, type: OWNER_WAIT_CLOSED, actor, cardId: null, pr: null, head: null, dedupeKey: `${OWNER_WAIT_CLOSED}:${id}`, payload: { id, answer: `the window beat again at ${beat}` }, legacy: false })
}

export function roleToOwner(roles: RoleRepository, ts: string, actor: string, thresholds: readonly string[]): RoleToOwner | null {
  return roles.inTransaction(() => {
    closeStartWaitsAWindowBeatAnswered(roles, ts, actor)
    const stopped = roles.stoppedAtAThreshold(thresholds)
    const live = stopped.some(each => ROLE_STARTS[each.role] !== null) && roles.windowLive(Date.parse(ts), lastWindowEnd(roles))
    const row = stopped.find(each => !live || ROLE_STARTS[each.role] === null)
    if (row === undefined)
      return null
    const start = ROLE_STARTS[row.role]
    const detail = ownerDetail(row, start)
    const wait = start === null ? null : roles.openOwnerAnswerWait(ts, actor, { need: 'command', question: roleStartQuestion(detail), command: start })
    roles.record({ ts, type: ROLE_TO_OWNER, actor, cardId: null, pr: null, head: null, dedupeKey: `${ROLE_TO_OWNER}:${row.role}:${row.event_id}`, payload: { role: row.role, handoff: row.handoff, detail, wait } satisfies EventPayload<typeof ROLE_TO_OWNER>, legacy: false })
    return { role: row.role, handoff: row.handoff, detail, wait }
  })
}

export function returnSilentRole(roles: RoleRepository, ts: string, actor: string): RoleReturned | null {
  return roles.inTransaction(() => {
    const silentSince = new Date(Date.parse(ts) - roles.leaseMs).toISOString()
    const row = silentOwnerSessionIn(roles, silentSince)
    if (row === null)
      return null
    roles.record({ ts, type: ROLE_RETURNED, actor, cardId: null, pr: null, head: null, dedupeKey: `${ROLE_RETURNED}:${row.role}:${row.event_id}`, payload: { role: row.role, handoff: row.handoff, last_sign: row.last_sign }, legacy: false })
    return { role: row.role, handoff: row.handoff, lastSign: row.last_sign }
  })
}

export function returnEndedRole(roles: RoleRepository, ts: string, actor: string, role: Role, end: WindowEnd): RoleReturned | null {
  return roles.inTransaction(() => {
    const row = roles.rowOf(role)
    if (row?.state !== OWNER)
      return null
    roles.record({ ts, type: ROLE_RETURNED, actor, cardId: null, pr: null, head: null, dedupeKey: `${ROLE_RETURNED}:${row.role}:${row.event_id}`, payload: { role: row.role, handoff: row.handoff, last_sign: ts, ended: end }, legacy: false })
    return { role: row.role, handoff: row.handoff, lastSign: ts }
  })
}
