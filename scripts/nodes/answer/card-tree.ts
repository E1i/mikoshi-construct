import type { AnswerCardReads } from '../../core/repositories/answer-repository.js'
import type { TreeReading, TreeRun } from '../../ports/git.js'
import type { GitHub } from '../../ports/github.js'
import type { TreePackages } from '../../ports/prepare-tree.js'
import type { CardSession } from './answer-source.js'
import { existsSync } from 'node:fs'
import process from 'node:process'
import { worktreeHome } from '../../../.claude/hooks/tab-window.mjs'
import { defaultBusPath } from '../../core/layout/bus-path.js'
import { retriedGit as git, pnpmRerun, treeReading } from '../../ports/git.js'
import { ghApi } from '../../ports/github.js'
import { Meter } from '../../ports/meter.js'
import { gitTreePackages, TreePackagesBroken, wholeOrRecreated } from '../../ports/prepare-tree.js'
import { pnpmInstall, takeFreeTree, taskWorktree } from '../../ports/worktree.js'
import { cardSessionOf, NO_RECORDED_SESSION, openPrHeadOf, openPrOfCard } from './answer-source.js'

const INSTALL_ARGS = ['install', '--frozen-lockfile', '--prefer-offline']

export class CardTreeRefused extends Error {}

export type CardTreeOfTheBus = (env: NodeJS.ProcessEnv, busPath: string, id: string) => string

export interface CardTreeTools {
  home: string
  treeOf?: (cardId: string) => string
  exists: (dir: string) => boolean
  branchOf: (pr: number) => string
  recreate: (worktree: string, branch: string) => void
  bringTo: (worktree: string, branch: string, head: string) => void
  packages?: TreePackages
}

function headRefOf(pull: unknown, pr: number): string {
  const ref = (pull as { head?: { ref?: unknown } } | null)?.head?.ref
  if (typeof ref !== 'string' || ref === '')
    throw new Error(`GitHub names no head branch for pull request #${pr}`)
  return ref
}

export function gitCardTrees(repo: string, home: string, install: (cwd: string) => void, now: () => number, gitHub: GitHub = ghApi(repo), treeOf?: (cardId: string) => string): CardTreeTools {
  return {
    home,
    treeOf,
    exists: existsSync,
    branchOf: pr => headRefOf(new Meter(gitHub, now).get(`repos/{owner}/{repo}/pulls/${pr}`), pr),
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

export function realCardTrees(cardTree: CardTreeOfTheBus, env: NodeJS.ProcessEnv, now: () => number): CardTreeTools {
  return gitCardTrees(process.cwd(), worktreeHome(env), cwd => pnpmInstall(cwd, INSTALL_ARGS), now, ghApi(process.cwd()), id => cardTree(env, defaultBusPath(), id))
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

export interface RecordedCardTree {
  session: CardSession | null
  pr: number | null
  head: string | null
}

export type RecordedTreeOf = (cardId: number) => RecordedCardTree

export function recordedTreeOf(answers: AnswerCardReads): RecordedTreeOf {
  return (cardId) => {
    const pr = openPrOfCard(answers, cardId)
    return { session: cardSessionOf(answers, cardId), pr, head: pr === null ? null : openPrHeadOf(answers, pr) }
  }
}

export function cardTreeReading(recordedOf: RecordedTreeOf, cardId: number, tools: CardTreeTools, run: TreeRun = pnpmRerun): TreeReading | null {
  const card = cardTreeOf(recordedOf, cardId, tools)
  return card === null ? null : treeReading(git, card.worktree, DERIVED_BASE, run)
}

function withWholePackages(worktree: string, branch: string, tools: CardTreeTools): void {
  if (tools.packages === undefined)
    return
  try {
    wholeOrRecreated(worktree, branch, tools.packages, tools.recreate)
  }
  catch (error) {
    if (error instanceof TreePackagesBroken)
      throw new CardTreeRefused(error.message)
    throw error
  }
}

export function cardTreeOf(recordedOf: RecordedTreeOf, cardId: number, tools: CardTreeTools): CardSession | null {
  const { session: recorded, pr, head } = recordedOf(cardId)
  if (recorded !== null && tools.exists(recorded.worktree)) {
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
    if (head !== null)
      tools.bringTo(worktree, branch, head)
  }
  else {
    tools.recreate(worktree, branch)
  }
  withWholePackages(worktree, branch, tools)
  return { session: recorded?.session ?? NO_RECORDED_SESSION, worktree, branch }
}
