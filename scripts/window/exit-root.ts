import type { ClientAdapter, SessionMeasures } from '../ports/client/contract.js'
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
import { measuredOr } from '../ports/client/contract.js'
import { OsProcessTable } from '../ports/process-table.js'
import { ROLE_BUS, WINDOW_SESSION_BUS, windowClientOfTheBus } from '../supervisor/composition.js'
import { appendExitLine, realExitReadings, UNKNOWN } from './eddies-measure.js'
import { chainRowsOf, endSession, exitRootOf, loopRequestOf, mtimeOf, runMikoExit, sessionClaudeOf } from './exit.js'
import { mikoHandoff, PREFIX } from './loop.js'
import { realRoleStopObserver } from './role-bus.js'
import { windowEndObserver } from './role-end.js'
import { tabWindowOf } from './tab.js'
import { dirtyOpenCardTrees, liveAgentsOf } from './window-agents.js'
import { busActivitySince } from './window-heartbeat.js'

export function realMikoExitDeps(client: ClientAdapter, handoff: string): MikoExitDeps {
  const root = exitRootOf(process.env, process.cwd())
  const session = client.ownSession(process.env)
  const measures = (): SessionMeasures => client.measure({ session: session ?? '', cwd: root, env: process.env })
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
    liveAgents: () => liveAgentsOf(root, session, measures().stoppedTasks),
    subagents: () => measures().subagents,
    dirtyTrees: () => dirtyOpenCardTrees({ open: windowPresenceAt(WINDOW_SESSION_BUS), treeOf: WINDOW_SESSION_BUS.cardTree }, process.env, defaultBusPath()),
    ownerMessages: () => measures().ownerMessages,
    spendBasis: () => measuredOr(measures().spendBasis, UNKNOWN),
  }
}

if (process.argv[1] !== undefined && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const client = windowClientOfTheBus()
  if ('kind' in client) {
    console.error(`${PREFIX}${client.reason}`)
    process.exit(1)
  }
  process.exitCode = runMikoExit(realMikoExitDeps(client, mikoHandoff(defaultHandoffDir())))
}
