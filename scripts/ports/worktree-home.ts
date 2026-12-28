import { existsSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { busStartedTree } from '../core/db.js'
import { busWorktreeHome } from '../core/layout/bus-path.js'
import { taskWorktree } from './worktree.js'

export { busWorktreeHome }

export const WORKTREE_HOME_VARIABLE = 'CONSTRUCT_WORKTREE_HOME'
export const DEFAULT_WORKTREE_HOME = path.join(os.homedir(), '.construct', 'worktrees')

export type StartedTreeReader = (busPath: string, id: string) => string | null

export function worktreeHome(env: NodeJS.ProcessEnv): string {
  const set = env[WORKTREE_HOME_VARIABLE]
  return set === undefined || set === '' ? DEFAULT_WORKTREE_HOME : set
}

function oldBusOf(oldHome: string): string {
  return path.join(path.dirname(oldHome), 'bus.db')
}

export function cardTree(env: NodeJS.ProcessEnv, busPath: string, id: string, oldHome: string = DEFAULT_WORKTREE_HOME, exists: (target: string) => boolean = existsSync, startedTree: StartedTreeReader = busStartedTree): string {
  const set = env[WORKTREE_HOME_VARIABLE]
  if (set !== undefined && set !== '')
    return taskWorktree(set, id)
  const old = taskWorktree(oldHome, id)
  const oldIsThisBus = path.resolve(busPath) === path.resolve(oldBusOf(oldHome))
  const keepsOld = exists(old) && (oldIsThisBus || startedTree(busPath, id) === old)
  return keepsOld ? old : path.join(busWorktreeHome(busPath), id)
}

export function cardTreeRoots(env: NodeJS.ProcessEnv, busPath: string, repo: string): { homes: string[], perBus: string } {
  const perBus = busWorktreeHome(busPath)
  return { homes: [worktreeHome(env), DEFAULT_WORKTREE_HOME, perBus, path.dirname(repo)], perBus }
}
