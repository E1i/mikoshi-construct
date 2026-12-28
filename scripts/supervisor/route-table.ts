import { CHANGES_CARD, DEFERRED_CARD, FALLEN_CARD, IN_REVIEW_CARD, MERGED_CARD, QUEUED_CARD, READY_CARD, RUNNING_CARD, STOPPED_CARD } from '../core/card/card-automaton.js'
import { BOARD_ALARM, CARD_ADMITTED, PR_OBSERVED, QUESTION_AGENT, QUESTION_OWNER, REVIEW_RECORDED, TASK_COMPLETED, TASK_FAILED } from '../core/events/events.js'

export const DEAD_END = 'dead_end'

const FAULT_CONDITION = 'fault'

export const ROUTE_NODES = ['launch', 'review', 'answer', 'update', 'merge', 'witness', 'close', 'supervisor', 'window', 'owner'] as const

export type RouteNode = typeof ROUTE_NODES[number]

export const OWNER_NODE: RouteNode = 'owner'

export const ROUTE_STATES = [QUEUED_CARD, RUNNING_CARD, IN_REVIEW_CARD, CHANGES_CARD, READY_CARD, MERGED_CARD, FALLEN_CARD, STOPPED_CARD, DEFERRED_CARD] as const

export type RouteState = typeof ROUTE_STATES[number]

export const ROUTE_EVENTS = [
  'admitted',
  'session-ended',
  'pr-observed',
  'ci-red',
  'witness-green',
  'fast-lane-witness-green',
  'review-pass',
  'review-changes',
  'pr-dirty',
  'pr-behind',
  'pr-merged',
  'usage-limit',
  'fault',
  'agent-question',
  'owner-question',
  'question-answered',
  'task-failed',
  'no-head-of-line',
  'dependency-dropped',
] as const

export type RouteEvent = typeof ROUTE_EVENTS[number]

export type CardDecision = 'auto' | 'owner'

export interface Route {
  node: RouteNode
  owner?: RouteNode
}

export type RouteRow = Record<RouteEvent, Route>

export type RouteTable = Record<RouteState, RouteRow>

const LAUNCH: Route = { node: 'launch' }
const REVIEW: Route = { node: 'review' }
const ANSWER: Route = { node: 'answer' }
const UPDATE: Route = { node: 'update' }
const CLOSE: Route = { node: 'close' }
const SUPERVISOR: Route = { node: 'supervisor' }
const WINDOW: Route = { node: 'window' }
const OWNER: Route = { node: 'owner' }
const MERGE_OR_THE_OWNER: Route = { node: 'merge', owner: 'owner' }

export const ROUTE_TABLE: RouteTable = {
  [QUEUED_CARD]: {
    'admitted': LAUNCH,
    'session-ended': LAUNCH,
    'pr-observed': LAUNCH,
    'ci-red': LAUNCH,
    'witness-green': LAUNCH,
    'fast-lane-witness-green': LAUNCH,
    'review-pass': LAUNCH,
    'review-changes': LAUNCH,
    'pr-dirty': LAUNCH,
    'pr-behind': LAUNCH,
    'pr-merged': CLOSE,
    'usage-limit': LAUNCH,
    'fault': LAUNCH,
    'agent-question': ANSWER,
    'owner-question': OWNER,
    'question-answered': LAUNCH,
    'task-failed': LAUNCH,
    'no-head-of-line': LAUNCH,
    'dependency-dropped': WINDOW,
  },
  [RUNNING_CARD]: {
    'admitted': LAUNCH,
    'session-ended': LAUNCH,
    'pr-observed': REVIEW,
    'ci-red': ANSWER,
    'witness-green': REVIEW,
    'fast-lane-witness-green': MERGE_OR_THE_OWNER,
    'review-pass': MERGE_OR_THE_OWNER,
    'review-changes': ANSWER,
    'pr-dirty': UPDATE,
    'pr-behind': SUPERVISOR,
    'pr-merged': CLOSE,
    'usage-limit': LAUNCH,
    'fault': LAUNCH,
    'agent-question': ANSWER,
    'owner-question': OWNER,
    'question-answered': ANSWER,
    'task-failed': SUPERVISOR,
    'no-head-of-line': LAUNCH,
    'dependency-dropped': WINDOW,
  },
  [IN_REVIEW_CARD]: {
    'admitted': ANSWER,
    'session-ended': REVIEW,
    'pr-observed': REVIEW,
    'ci-red': ANSWER,
    'witness-green': REVIEW,
    'fast-lane-witness-green': MERGE_OR_THE_OWNER,
    'review-pass': MERGE_OR_THE_OWNER,
    'review-changes': ANSWER,
    'pr-dirty': UPDATE,
    'pr-behind': REVIEW,
    'pr-merged': CLOSE,
    'usage-limit': ANSWER,
    'fault': ANSWER,
    'agent-question': ANSWER,
    'owner-question': OWNER,
    'question-answered': ANSWER,
    'task-failed': REVIEW,
    'no-head-of-line': REVIEW,
    'dependency-dropped': WINDOW,
  },
  [CHANGES_CARD]: {
    'admitted': ANSWER,
    'session-ended': ANSWER,
    'pr-observed': ANSWER,
    'ci-red': ANSWER,
    'witness-green': ANSWER,
    'fast-lane-witness-green': ANSWER,
    'review-pass': MERGE_OR_THE_OWNER,
    'review-changes': ANSWER,
    'pr-dirty': UPDATE,
    'pr-behind': ANSWER,
    'pr-merged': CLOSE,
    'usage-limit': ANSWER,
    'fault': ANSWER,
    'agent-question': ANSWER,
    'owner-question': OWNER,
    'question-answered': ANSWER,
    'task-failed': ANSWER,
    'no-head-of-line': ANSWER,
    'dependency-dropped': WINDOW,
  },
  [READY_CARD]: {
    'admitted': ANSWER,
    'session-ended': MERGE_OR_THE_OWNER,
    'pr-observed': MERGE_OR_THE_OWNER,
    'ci-red': ANSWER,
    'witness-green': MERGE_OR_THE_OWNER,
    'fast-lane-witness-green': MERGE_OR_THE_OWNER,
    'review-pass': MERGE_OR_THE_OWNER,
    'review-changes': ANSWER,
    'pr-dirty': UPDATE,
    'pr-behind': MERGE_OR_THE_OWNER,
    'pr-merged': CLOSE,
    'usage-limit': ANSWER,
    'fault': ANSWER,
    'agent-question': ANSWER,
    'owner-question': OWNER,
    'question-answered': ANSWER,
    'task-failed': MERGE_OR_THE_OWNER,
    'no-head-of-line': MERGE_OR_THE_OWNER,
    'dependency-dropped': WINDOW,
  },
  [MERGED_CARD]: {
    'admitted': CLOSE,
    'session-ended': CLOSE,
    'pr-observed': CLOSE,
    'ci-red': CLOSE,
    'witness-green': CLOSE,
    'fast-lane-witness-green': CLOSE,
    'review-pass': CLOSE,
    'review-changes': CLOSE,
    'pr-dirty': CLOSE,
    'pr-behind': CLOSE,
    'pr-merged': CLOSE,
    'usage-limit': CLOSE,
    'fault': CLOSE,
    'agent-question': CLOSE,
    'owner-question': CLOSE,
    'question-answered': CLOSE,
    'task-failed': CLOSE,
    'no-head-of-line': CLOSE,
    'dependency-dropped': CLOSE,
  },
  [FALLEN_CARD]: {
    'admitted': LAUNCH,
    'session-ended': LAUNCH,
    'pr-observed': REVIEW,
    'ci-red': ANSWER,
    'witness-green': REVIEW,
    'fast-lane-witness-green': MERGE_OR_THE_OWNER,
    'review-pass': MERGE_OR_THE_OWNER,
    'review-changes': ANSWER,
    'pr-dirty': UPDATE,
    'pr-behind': LAUNCH,
    'pr-merged': CLOSE,
    'usage-limit': LAUNCH,
    'fault': LAUNCH,
    'agent-question': ANSWER,
    'owner-question': OWNER,
    'question-answered': LAUNCH,
    'task-failed': LAUNCH,
    'no-head-of-line': LAUNCH,
    'dependency-dropped': WINDOW,
  },
  [STOPPED_CARD]: {
    'admitted': LAUNCH,
    'session-ended': ANSWER,
    'pr-observed': ANSWER,
    'ci-red': ANSWER,
    'witness-green': ANSWER,
    'fast-lane-witness-green': MERGE_OR_THE_OWNER,
    'review-pass': MERGE_OR_THE_OWNER,
    'review-changes': ANSWER,
    'pr-dirty': UPDATE,
    'pr-behind': ANSWER,
    'pr-merged': CLOSE,
    'usage-limit': LAUNCH,
    'fault': LAUNCH,
    'agent-question': ANSWER,
    'owner-question': OWNER,
    'question-answered': ANSWER,
    'task-failed': ANSWER,
    'no-head-of-line': LAUNCH,
    'dependency-dropped': WINDOW,
  },
  [DEFERRED_CARD]: {
    'admitted': LAUNCH,
    'session-ended': OWNER,
    'pr-observed': OWNER,
    'ci-red': OWNER,
    'witness-green': OWNER,
    'fast-lane-witness-green': OWNER,
    'review-pass': OWNER,
    'review-changes': OWNER,
    'pr-dirty': OWNER,
    'pr-behind': OWNER,
    'pr-merged': CLOSE,
    'usage-limit': OWNER,
    'fault': OWNER,
    'agent-question': OWNER,
    'owner-question': OWNER,
    'question-answered': LAUNCH,
    'task-failed': OWNER,
    'no-head-of-line': OWNER,
    'dependency-dropped': OWNER,
  },
}

export function missingRoutes(table: Partial<Record<string, Partial<Record<string, Route>>>>): string[] {
  return ROUTE_STATES.flatMap(state => ROUTE_EVENTS.flatMap((event) => {
    const node = table[state]?.[event]?.node
    return node !== undefined && (ROUTE_NODES as readonly string[]).includes(node) ? [] : [`${state} × ${event}`]
  }))
}

function isRouteState(state: string): state is RouteState {
  return (ROUTE_STATES as readonly string[]).includes(state)
}

export function routeOf(state: string, event: RouteEvent, decision: CardDecision = 'auto', table: RouteTable = ROUTE_TABLE): RouteNode | null {
  if (!isRouteState(state))
    return null
  const route = table[state][event]
  return decision === 'owner' ? route.owner ?? route.node : route.node
}

const STOP_EVENTS: Readonly<Record<string, RouteEvent>> = {
  [QUESTION_AGENT]: 'agent-question',
  [QUESTION_OWNER]: 'owner-question',
  [FAULT_CONDITION]: 'fault',
}

const LAST_EVENTS: Readonly<Record<string, RouteEvent>> = {
  [CARD_ADMITTED]: 'admitted',
  [PR_OBSERVED]: 'pr-observed',
  [TASK_FAILED]: 'task-failed',
  [BOARD_ALARM]: 'fault',
}

export const REVIEW_PASS = 'pass'

const REVIEW_VERDICTS: Readonly<Record<string, RouteEvent>> = {
  [REVIEW_PASS]: 'review-pass',
}

const A_REVIEW_THAT_DID_NOT_PASS: RouteEvent = 'review-changes'

export interface JudgedEnd {
  state: string
  condition: string | null
  lastEvent: { type: string, verdict?: string | null }
}

export function routeEventOf(end: JudgedEnd): RouteEvent {
  const stopped = end.condition === null ? undefined : STOP_EVENTS[end.condition]
  if (stopped !== undefined)
    return stopped
  if (end.lastEvent.type === TASK_COMPLETED)
    return end.state === IN_REVIEW_CARD ? 'witness-green' : 'session-ended'
  if (end.lastEvent.type === REVIEW_RECORDED)
    return REVIEW_VERDICTS[end.lastEvent.verdict ?? ''] ?? A_REVIEW_THAT_DID_NOT_PASS
  return LAST_EVENTS[end.lastEvent.type] ?? 'session-ended'
}

export function routedAwayFromTheOwner(state: string, event: RouteEvent, decision: CardDecision = 'auto'): RouteNode | null {
  const node = routeOf(state, event, decision)
  return node === null || node === OWNER_NODE ? null : node
}

export interface DeadEndMove {
  routed: RouteNode | null
  asksTheOwner: boolean
}

export function deadEndMoveOf(end: JudgedEnd, decision: CardDecision): DeadEndMove {
  const routed = routedAwayFromTheOwner(end.state, routeEventOf(end), decision)
  return { routed, asksTheOwner: routed === null }
}
