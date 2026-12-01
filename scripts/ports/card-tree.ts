import type { DatabaseSync } from 'node:sqlite'
import type { CardSession } from '../nodes/answer/answer-source.js'
import type { TreeReading, TreeRun } from './git.js'
import type { GitHub } from './github.js'
import { existsSync } from 'node:fs'
import process from 'node:process'
import { defaultBusPath } from '../core/bus-path.js'
import { cardSessionOf, NO_RECORDED_SESSION, openPrHeadOf, openPrOfCard } from '../nodes/answer/answer-source.js'
import { portGit as git, pnpmRerun, treeReading } from './git.js'
import { ghApi } from './github.js'
import { Meter } from './meter.js'
import { failureOf, lacksItsPackages, prepareTree } from './prepare-tree.js'
import { cardTree, worktreeHome } from './worktree-home.js'
import { pnpmInstall, takeFreeTree, taskWorktree } from './worktree.js'

export const TECHNOLOGY_WORDS = ['database'] as const

const INSTALL_ARGS = ['install', '--frozen-lockfile', '--prefer-offline']

export class CardTreeRefused extends Error {}

export interface TreePackages {
  whole: (worktree: string) => boolean
  restore: (worktree: string) => string | null
  discard: (worktree: string, branch: string) => void
}

export interface CardTreeTools {
  home: string
  treeOf?: (cardId: string) => string
  exists: (dir: string) => boolean
  branchOf: (pr: number) => string
  recreate: (worktree: string, branch: string) => void
  bringTo: (worktree: string, branch: string, head: string) => void
  packages?: TreePackages
}

function restoredPackages(worktree: string): string | null {
  try {
    prepareTree(worktree)
    return null
  }
  catch (error) {
    return failureOf(error)
  }
}

function discardTree(repo: string, worktree: string, branch: string): void {
  if (git(worktree, ['status', '--porcelain']).trim() !== '')
    throw new CardTreeRefused(`the card tree ${worktree} has broken packages and uncommitted changes; the bus does not recreate it over them`)
  git(worktree, ['fetch', '-q', 'origin', `+refs/heads/${branch}:refs/remotes/origin/${branch}`])
  if (!isAncestor(worktree, 'HEAD', `origin/${branch}`))
    throw new CardTreeRefused(`the card tree ${worktree} has broken packages and commits origin/${branch} lacks; the bus does not recreate it over them`)
  git(repo, ['worktree', 'remove', '--force', worktree])
}

export function gitTreePackages(repo: string): TreePackages {
  return { whole: worktree => !lacksItsPackages(worktree), restore: restoredPackages, discard: (worktree, branch) => discardTree(repo, worktree, branch) }
}

function headRefOf(pull: unknown, pr: number): string {
  const ref = (pull as { head?: { ref?: unknown } } | null)?.head?.ref
  if (typeof ref !== 'string' || ref === '')
    throw new Error(`GitHub names no head branch for pull request #${pr}`)
  return ref
}

export function gitCardTrees(repo: string, home: string, install: (cwd: string) => void, gitHub: GitHub = ghApi(repo), treeOf?: (cardId: string) => string): CardTreeTools {
  return {
    home,
    treeOf,
    exists: existsSync,
    branchOf: pr => headRefOf(new Meter(gitHub, Date.now).get(`repos/{owner}/{repo}/pulls/${pr}`), pr),
    recreate: (worktree, branch) => {
      git(repo, ['worktree', 'prune'])
      git(repo, ['fetch', '-q', 'origin', `+refs/heads/${branch}:refs/remotes/origin/${branch}`])
      if (!takeFreeTree(git, repo, worktree, tree => git(tree, ['checkout', '-q', '-f', '--no-track', '-B', branch, `origin/${branch}`])))
        git(repo, ['worktree', 'add', '-q', '-B', branch, worktree, `origin/${branch}`])
      install(worktree)
    },
    bringTo: (worktree, branch, head) => bringToHead(worktree, branch, head),
    packages: gitTreePackages(repo),
  }
}

function isAncestor(worktree: string, at: string, head: string): boolean {
  try {
    git(worktree, ['merge-base', '--is-ancestor', at, head])
    return true
  }
  catch {
    return false
  }
}

function bringToHead(worktree: string, branch: string, head: string): void {
  git(worktree, ['fetch', '-q', 'origin', `+refs/heads/${branch}:refs/remotes/origin/${branch}`])
  const at = git(worktree, ['rev-parse', 'HEAD']).trim()
  if (at === head)
    return
  const current = git(worktree, ['branch', '--show-current']).trim()
  if (current !== branch)
    throw new CardTreeRefused(`the card tree ${worktree} is on ${current || 'a detached head'}, not ${branch}; it is not brought to the task head ${head}`)
  if (isAncestor(worktree, head, at))
    return
  if (!isAncestor(worktree, at, head))
    throw new CardTreeRefused(`the card tree ${worktree} at ${at} is not behind the task head ${head}, it has commits the head lacks; it is not brought to it`)
  const uncommitted = git(worktree, ['status', '--porcelain']).trim() !== ''
  try {
    git(worktree, ['merge', '-q', '--ff-only', head])
  }
  catch (error) {
    if (!uncommitted)
      throw error
    throw new CardTreeRefused(`the card tree ${worktree} at ${at} has uncommitted changes the task head ${head} would overwrite; they are kept and the tree is not brought to it`)
  }
}

export function realCardTrees(): CardTreeTools {
  return gitCardTrees(process.cwd(), worktreeHome(process.env), cwd => pnpmInstall(cwd, INSTALL_ARGS), ghApi(process.cwd()), id => cardTree(process.env, defaultBusPath(), id))
}

const BRANCH_SEPARATORS = /[^\w.-]+/g

export function cardlessTreeName(branch: string): string {
  return `branch-${branch.replace(BRANCH_SEPARATORS, '-')}`
}

export function cardlessTreeOf(branch: string, tools: CardTreeTools): string {
  const name = cardlessTreeName(branch)
  const worktree = tools.treeOf?.(name) ?? taskWorktree(tools.home, name)
  if (!tools.exists(worktree))
    tools.recreate(worktree, branch)
  return worktree
}

export const DERIVED_BASE = 'origin/main'

export function cardTreeReading(db: DatabaseSync, cardId: number, tools: CardTreeTools = realCardTrees(), run: TreeRun = pnpmRerun): TreeReading | null {
  const card = cardTreeOf(db, cardId, tools)
  return card === null ? null : treeReading(git, card.worktree, DERIVED_BASE, run)
}

function withWholePackages(worktree: string, branch: string, tools: CardTreeTools): void {
  const packages = tools.packages
  if (packages === undefined || packages.whole(worktree))
    return
  const restoring = packages.restore(worktree)
  if (packages.whole(worktree))
    return
  packages.discard(worktree, branch)
  tools.recreate(worktree, branch)
  if (!packages.whole(worktree))
    throw new CardTreeRefused(`the packages of the card tree ${worktree} stay broken after the bus reinstalled them and recreated the tree on ${branch}${restoring === null ? '' : `: ${restoring}`}`)
}

export function cardTreeOf(db: DatabaseSync, cardId: number, tools: CardTreeTools): CardSession | null {
  const recorded = cardSessionOf(db, cardId)
  const pr = openPrOfCard(db, cardId)
  if (recorded !== null && tools.exists(recorded.worktree)) {
    const head = pr === null ? null : openPrHeadOf(db, pr)
    if (head !== null)
      tools.bringTo(recorded.worktree, recorded.branch, head)
    withWholePackages(recorded.worktree, recorded.branch, tools)
    return recorded
  }
  if (pr === null)
    return recorded
  const branch = tools.branchOf(pr)
  const worktree = recorded?.worktree ?? tools.treeOf?.(String(cardId)) ?? taskWorktree(tools.home, String(cardId))
  if (tools.exists(worktree)) {
    const head = openPrHeadOf(db, pr)
    if (head !== null)
      tools.bringTo(worktree, branch, head)
  }
  else {
    tools.recreate(worktree, branch)
  }
  withWholePackages(worktree, branch, tools)
  return { session: recorded?.session ?? NO_RECORDED_SESSION, worktree, branch }
}
