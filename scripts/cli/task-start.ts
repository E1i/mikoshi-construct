import type { TaskStartPort } from '../core/repositories/task-start-repository.js'
import type { TaskStartDeps, TaskStartFlags } from '../ladder/brief-finish.js'
import type { TaskStartResult } from '../ladder/task-start.js'
import type { ClientAdapter } from '../ports/client/contract.js'
import { existsSync } from 'node:fs'
import path from 'node:path'
import process from 'node:process'
import { terminalStyle } from '../../src/ui/signal.js'
import { busAdmittedBodies } from '../core/card/card-bodies.js'
import { pnpmCommand } from '../core/command-registry/owner-commands.js'
import { defaultBusPath } from '../core/layout/bus-path.js'
import { taskStartsAt } from '../core/repositories/task-start-repository.js'
import { flagValue, gitIn, refuse, runTaskStart, WINDOW_LIMIT_SLOTS } from '../ladder/task-start.js'
import { clientCwdsOf } from '../ports/process-table.js'
import { liveSessionHolds } from '../ports/session-liveness.js'
import { windowModeOf } from '../ports/session.js'
import { pnpmInstall } from '../ports/worktree.js'
import { slotsOf } from '../supervisor/scheduler.js'

export interface TaskStartBus extends TaskStartPort {
  cardTree: (env: NodeJS.ProcessEnv, busPath: string, id: string) => string
}

const PNPM_LOCKFILE = 'pnpm-lock.yaml'
const CARD_ID = /^#(\d+)\s/

function installFromThePnpmLockfile(tree: string, args: string[]): void {
  if (existsSync(path.join(tree, PNPM_LOCKFILE)))
    pnpmInstall(tree, args)
}

export function realDeps(bus: TaskStartBus, flags: TaskStartFlags, client: ClientAdapter): TaskStartDeps {
  const cwds = clientCwdsOf(client.processes)
  return {
    starts: taskStartsAt(bus),
    flags,
    cwd: process.cwd(),
    git: gitIn,
    install: installFromThePnpmLockfile,
    exists: existsSync,
    bus: defaultBusPath(),
    now: () => new Date(),
    session: client.ownSession(process.env) ?? undefined,
    holds: tree => liveSessionHolds(tree, cwds),
    treeOf: id => bus.cardTree(process.env, defaultBusPath(), id),
    cardBody: busAdmittedBodies(bus, defaultBusPath()),
    style: terminalStyle(process.stdout.isTTY, process.env.NO_COLOR),
    windowLimit: () => slotsOf(WINDOW_LIMIT_SLOTS, process.env),
  }
}

function cardIdOf(argv: string[], cardFlag: string): string {
  return CARD_ID.exec(flagValue(argv, cardFlag).value ?? '')?.[1] ?? '<N>'
}

function refusedInWindow(argv: string[], cardFlag: string): TaskStartResult {
  return refuse(`a window does not start a task itself: the bus cuts its tree, ask it with ${pnpmCommand('bus:request', 'tree.cut', cardFlag, cardIdOf(argv, cardFlag))}; nothing written`)
}

export function startTask(bus: TaskStartBus, flags: TaskStartFlags, client: ClientAdapter, argv: string[]): TaskStartResult {
  return windowModeOf(process.env) === null ? runTaskStart(argv, realDeps(bus, flags, client)) : refusedInWindow(argv, flags.card)
}
