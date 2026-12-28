import type { ClientAdapter } from '../ports/client/contract.js'
import type { MikoExitDeps, ProcessRow } from './exit.js'
import { mkdirSync, realpathSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import process from 'node:process'
import { fileURLToPath } from 'node:url'
import { defaultBusPath } from '../core/layout/bus-path.js'
import { defaultHandoffDir } from '../core/layout/handoff-dir.js'
import { windowPresenceAt, windowPresenceReadAt, windowRolesAt } from '../core/repositories/window-presence-repository.js'
import { statusOfFile } from '../core/session/handoff-status.js'
import { raisedByTheBus } from '../core/session/roles.js'
import { claudeAdapterWith } from '../ports/client/claude/adapter.js'
import { OsProcessTable } from '../ports/process-table.js'
import { settingsFlag, shiftSettings } from '../ports/shift-settings.js'
import { ROLE_BUS, WINDOW_SESSION_BUS } from '../supervisor/composition.js'
import { appendExitLine, realExitReadings } from './eddies-measure.js'
import { chainRowsOf, endSession, exitRootOf, loopRequestOf, mtimeOf, ownerMessagesIn, runMikoExit, sessionClaudeOf } from './exit.js'
import { mikoHandoff, PREFIX } from './loop.js'
import { realRoleStopObserver } from './role-bus.js'
import { windowEndObserver } from './role-end.js'
import { tabWindowOf } from './tab.js'
import { dirtyOpenCardTrees, liveAgentsOf, sessionTranscriptOf, stoppedTasksIn } from './window-agents.js'
import { busActivitySince } from './window-heartbeat.js'
import { SESSION_VARIABLE } from './window-requests.js'

export function realMikoExitDeps(client: ClientAdapter, handoff: string): MikoExitDeps {
  const root = exitRootOf(process.env, process.cwd())
  const transcript = (): string | null => sessionTranscriptOf(os.homedir(), process.env[SESSION_VARIABLE])
  const roles = windowRolesAt(ROLE_BUS)
  const table = (): ProcessRow[] => chainRowsOf(new OsProcessTable())
  return {
    client: client.processes,
    pid: process.pid,
    table,
    handoffMtime: () => mtimeOf(handoff),
    now: () => Date.now(),
    kill: endSession,
    loopRequest: loopRequestOf(process.env),
    requestEnd: (request) => {
      mkdirSync(path.dirname(request), { recursive: true })
      writeFileSync(request, `${sessionClaudeOf(client.processes, table, process.pid) ?? ''}\n`)
    },
    err: line => console.error(line),
    readings: () => realExitReadings(client, process.env, os.homedir(), root, defaultBusPath(), (busPath, startedAt) => busActivitySince(windowPresenceReadAt(WINDOW_SESSION_BUS), busPath, startedAt)),
    recordExit: line => appendExitLine(root, line),
    handoff,
    status: () => statusOfFile(handoff) ?? null,
    raised: raisedByTheBus(process.env),
    observeStop: realRoleStopObserver(roles, () => new Date(), line => console.error(`${PREFIX}${line}`)),
    endWindow: windowEndObserver({ open: roles, busPath: defaultBusPath(), pid: process.pid, now: () => new Date(), err: line => console.error(`${PREFIX}${line}`) }),
    tab: tabWindowOf(client, process.env) !== null,
    liveAgents: () => liveAgentsOf(root, process.env, stoppedTasksIn(transcript())),
    dirtyTrees: () => dirtyOpenCardTrees({ open: windowPresenceAt(WINDOW_SESSION_BUS), treeOf: WINDOW_SESSION_BUS.cardTree }, process.env, defaultBusPath()),
    ownerMessages: () => ownerMessagesIn(transcript()),
  }
}

if (process.argv[1] !== undefined && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url))
  process.exitCode = runMikoExit(realMikoExitDeps(claudeAdapterWith({ shiftSettings, settingsFlag }), mikoHandoff(defaultHandoffDir())))
