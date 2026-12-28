import type { GitCommand } from '../../ports/git.js'
import type { TreeOrigin } from '../../ports/worktree.js'
import type { LeftoverTree, TreeState, TreeTools } from './reviewer.js'
import { existsSync, realpathSync } from 'node:fs'
import path from 'node:path'
import { processGit, syncThroughPort } from '../../ports/git.js'
import { failureOf, prepareTree } from '../../ports/prepare-tree.js'
import { forgetDeadMove, FREE_TREE_CAPACITY, FREE_TREES, gitDirOf, gitIn, LEAVING_TREES, parkTree, takeFreeTree } from '../../ports/worktree.js'

export const HEAD_MOVED = 'HEAD'

function git(cwd: string, args: string[]): void {
  processGit.read(cwd, args)
}

function answeringNothing(run: TreeTools['git']): GitCommand {
  return (cwd, args) => {
    run(cwd, args)
    return ''
  }
}

function worktrees(repo: string): string[] {
  return processGit.read(repo, ['worktree', 'list', '--porcelain'])
    .split('\n')
    .filter(line => line.startsWith('worktree '))
    .map(line => line.slice('worktree '.length))
}

export function statusLines(porcelainZ: string): string[] {
  const fields = porcelainZ.split('\0').filter(field => field !== '')
  const lines: string[] = []
  for (let at = 0; at < fields.length; at += 1) {
    const field = fields[at]!
    lines.push(field)
    if (field[0] === 'R' && fields[at + 1] !== undefined) {
      lines.push(`${field.slice(0, 3)}${fields[at + 1]}`)
      at += 1
    }
    else if (field[0] === 'C') {
      at += 1
    }
  }
  return lines
}

function state(tree: string): TreeState {
  const read = (args: string[]): string => processGit.read(tree, args)
  return { head: read(['rev-parse', 'HEAD']).trim(), status: statusLines(read(['status', '--porcelain', '-z'])) }
}

export const GIT_TREE_TOOLS: TreeTools = { git, worktrees, prepare: prepareTree, state, freeTrees: FREE_TREE_CAPACITY }

function pathOfStatus(line: string): string {
  return line.slice(3)
}

export function mutatedPaths(before: TreeState, after: TreeState): string[] {
  return [...(after.head === before.head ? [] : [HEAD_MOVED]), ...after.status.map(pathOfStatus)]
}

function canonical(where: string): string {
  const resolved = path.resolve(where)
  if (existsSync(resolved))
    return realpathSync(resolved)
  const parent = path.dirname(resolved)
  return parent === resolved ? resolved : path.join(canonical(parent), path.basename(resolved))
}

export class ReviewTrees {
  private readonly held = new Set<string>()

  constructor(readonly repo: string, readonly dir: string, private readonly tools: TreeTools = GIT_TREE_TOOLS) {}

  add(tree: string, head: string): TreeOrigin {
    const reused = this.reuses() && takeFreeTree(gitIn, this.repo, tree, taken => gitIn(taken, ['checkout', '-q', '-f', '--detach', head]))
    if (!reused)
      this.tools.git(this.repo, ['worktree', 'add', '--detach', tree, head])
    this.held.add(canonical(tree))
    this.tools.prepare(tree)
    return reused ? 'reused' : 'cut'
  }

  state(tree: string): TreeState {
    return this.tools.state(tree)
  }

  holds(tree: string): boolean {
    return this.held.has(canonical(tree))
  }

  fetch(ref: string): void {
    syncThroughPort(answeringNothing(this.tools.git), this.repo, ['fetch', '--quiet', 'origin', ref])
  }

  release(tree: string): string | null {
    this.held.delete(canonical(tree))
    if (this.parked(tree))
      return null
    return this.remove(tree) ?? this.prune()
  }

  clearLeftovers(): LeftoverTree[] {
    const inside = canonical(this.dir) + path.sep
    const ofThePool = [FREE_TREES, LEAVING_TREES].map(name => canonical(path.join(this.dir, name)) + path.sep)
    const leftovers = this.tools.worktrees(this.repo).filter(tree => canonical(tree).startsWith(inside) && !ofThePool.some(place => canonical(tree).startsWith(place)) && !this.held.has(canonical(tree)))
    const cleared = leftovers.map((tree) => {
      const gitDir = gitDirOf(tree)
      if (gitDir !== null)
        forgetDeadMove(gitDir)
      return { path: tree, left: this.remove(tree) }
    })
    this.tools.git(this.repo, ['worktree', 'prune'])
    return cleared
  }

  private reuses(): boolean {
    return (this.tools.freeTrees ?? 0) > 0
  }

  private parked(tree: string): boolean {
    if (!this.reuses())
      return false
    try {
      return parkTree(gitIn, this.repo, tree, this.tools.freeTrees!) !== null
    }
    catch {
      return false
    }
  }

  private prune(): string | null {
    try {
      this.tools.git(this.repo, ['worktree', 'prune'])
      return null
    }
    catch (error) {
      return failureOf(error)
    }
  }

  private remove(tree: string): string | null {
    try {
      this.tools.git(this.repo, ['worktree', 'remove', '--force', tree])
      return null
    }
    catch (error) {
      return failureOf(error)
    }
  }
}
