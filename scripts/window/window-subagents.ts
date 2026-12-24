import type { DatabaseSync } from 'node:sqlite'
import type { BusEventDraft } from '../core/bus-contract.js'
import process from 'node:process'
import { parseArgs } from 'node:util'
import { WINDOW_SUBAGENT_EVENT } from '../core/events.js'
import { TSX_COMMAND } from '../core/owner-commands.js'
import { endedSubagentStampOf, startedSubagentStampOf } from '../policy/role-contract.js'
import { agentLines, agentsFileText } from './window-agents.js'

export const WINDOW_ACTOR = 'owner'

export interface WindowSubagent {
  session: string
  role: string
  task?: string
  phase: 'started' | 'ended'
  agent?: string
  tree?: string
  step?: string
}

export function windowSubagentKey(subagent: Pick<WindowSubagent, 'session' | 'phase' | 'agent' | 'step'>): string {
  const { session, phase, agent, step } = subagent
  return agent === undefined ? `${WINDOW_SUBAGENT_EVENT}:${session}:${phase}:${step ?? ''}` : `${WINDOW_SUBAGENT_EVENT}:${session}:${agent}:${phase}`
}

export type AppendToTheBus = (db: DatabaseSync, event: BusEventDraft) => boolean

export interface SubagentBus {
  openBus: (busPath: string) => DatabaseSync
  appendEvent: AppendToTheBus
}

export function recordWindowSubagent(appendEvent: AppendToTheBus, db: DatabaseSync, subagent: WindowSubagent, at: Date, root: string): boolean {
  const { session, role, task, phase, tree, step } = subagent
  const stamp = phase === 'started' ? startedSubagentStampOf(role, root) : endedSubagentStampOf(role)
  return appendEvent(db, {
    ts: at.toISOString(),
    type: WINDOW_SUBAGENT_EVENT,
    actor: WINDOW_ACTOR,
    cardId: null,
    pr: null,
    head: null,
    dedupeKey: windowSubagentKey(subagent),
    payload: { session, role, ...stamp, task: task ?? null, phase, tree: tree ?? null, step: step ?? null },
    legacy: false,
  })
}

const PHASE_OF_HOOK_EVENT: Record<string, WindowSubagent['phase']> = { start: 'started', stop: 'ended' }
const UNTYPED_AGENT = 'agent'

export interface HookSubagent {
  subagent: WindowSubagent
  at: string | null
}

export function hookSubagentsIn(root: string): HookSubagent[] {
  return agentLines(agentsFileText(root)).flatMap((line) => {
    const phase = PHASE_OF_HOOK_EVENT[line.event]
    if (phase === undefined || line.session === null || line.session === '')
      return []
    return [{ subagent: { session: line.session, role: line.type ?? UNTYPED_AGENT, phase, agent: line.id }, at: line.at }]
  })
}

const USAGE = `${TSX_COMMAND} scripts/window/window-subagents-root.ts --session <id> --role <role> --task <#card> --phase <started|ended> [--tree <path>] [--step <text>]`

export type WindowSubagentCall
  = | { kind: 'record', subagent: WindowSubagent }
    | { kind: 'refused', reason: string }

export function windowSubagentCall(argv: string[]): WindowSubagentCall {
  let values: Record<string, string | undefined>
  try {
    values = parseArgs({ args: argv, options: { session: { type: 'string' }, role: { type: 'string' }, task: { type: 'string' }, phase: { type: 'string' }, tree: { type: 'string' }, step: { type: 'string' } } }).values
  }
  catch (error) {
    return { kind: 'refused', reason: `${error instanceof Error ? error.message : String(error)}; ${USAGE}` }
  }
  const { session, role, task, phase, tree, step } = values
  if (session === undefined || role === undefined || task === undefined)
    return { kind: 'refused', reason: `--session, --role and --task are required; ${USAGE}` }
  if (phase !== 'started' && phase !== 'ended')
    return { kind: 'refused', reason: `--phase is started or ended; ${USAGE}` }
  return { kind: 'record', subagent: { session, role, task, phase, tree, step } }
}

export function runWindowSubagent(bus: SubagentBus, argv: string[], busPath: string, now: () => Date, root: string = process.cwd()): number {
  const call = windowSubagentCall(argv)
  if (call.kind === 'refused') {
    console.error(call.reason)
    return 1
  }
  const db = bus.openBus(busPath)
  try {
    recordWindowSubagent(bus.appendEvent, db, call.subagent, now(), root)
    return 0
  }
  finally {
    db.close()
  }
}
