import type { TreeDeps } from '../../ports/worktree.js'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { cutTree } from '../../ports/worktree.js'

const roots: string[] = []

afterEach(() => {
  for (const root of roots.splice(0))
    rmSync(root, { recursive: true, force: true })
})

function git(cwd: string, args: string[]): string {
  return execFileSync('git', ['-C', cwd, '-c', 'user.name=world', '-c', 'user.email=world@example.invalid', ...args], { encoding: 'utf8', stdio: 'pipe' })
}

interface World { root: string, repo: string, trees: string }

function newWorld(): World {
  const root = realpathSync(mkdtempSync(path.join(tmpdir(), 'tree-reset-branch-')))
  roots.push(root)
  const origin = path.join(root, 'origin.git')
  const repo = path.join(root, 'main-tree')
  const trees = path.join(root, 'worktrees')
  mkdirSync(origin)
  git(origin, ['init', '-q', '--bare', '-b', 'main'])
  git(root, ['clone', '-q', origin, repo])
  git(repo, ['checkout', '-q', '-b', 'main'])
  writeFileSync(path.join(repo, 'README.md'), 'world\n')
  git(repo, ['add', '.'])
  git(repo, ['commit', '-q', '-m', 'first'])
  git(repo, ['push', '-q', 'origin', 'main'])
  return { root, repo, trees }
}

function busDeps(world: World): TreeDeps {
  return { cwd: world.repo, git, install: () => {}, exists: existsSync, treeOf: id => path.join(world.trees, id), holds: () => false }
}

function advanceMain(repo: string): string {
  git(repo, ['commit', '-q', '--allow-empty', '-m', 'main moves on'])
  git(repo, ['push', '-q', 'origin', 'main'])
  return git(repo, ['rev-parse', 'HEAD']).trim()
}

function cutThenReset(world: World, id: string, branch: string): string {
  const first = cutTree(busDeps(world), id, branch)
  expect(first).toMatchObject({ origin: 'cut' })
  const tree = (first as { worktree: string }).worktree
  writeFileSync(path.join(tree, 'README.md'), 'half done\n')
  git(tree, ['stash', 'push', '-q', '-m', `tree-reset-${id}`])
  git(world.repo, ['worktree', 'remove', '--force', tree])
  expect(existsSync(tree)).toBe(false)
  return tree
}

describe('a card tree removed by a reset leaves its branch behind', () => {
  it('a removed tree with a commitless branch relaunches on the first try', () => {
    const world = newWorld()
    const tree = cutThenReset(world, '1651', 'feat/owner-decisions-one-home')
    const main = advanceMain(world.repo)
    const again = cutTree(busDeps(world), '1651', 'feat/owner-decisions-one-home')
    expect(again).toMatchObject({ worktree: tree, origin: 'cut' })
    expect(git(tree, ['branch', '--show-current']).trim()).toBe('feat/owner-decisions-one-home')
    expect(git(tree, ['rev-parse', 'HEAD']).trim()).toBe(main)
  })

  it('relaunches when main has not moved since the tree was removed', () => {
    const world = newWorld()
    const tree = cutThenReset(world, '1652', 'feat/still-at-main')
    const again = cutTree(busDeps(world), '1652', 'feat/still-at-main')
    expect(again).toMatchObject({ worktree: tree, origin: 'cut' })
    expect(git(tree, ['branch', '--show-current']).trim()).toBe('feat/still-at-main')
  })

  it('relaunches into a parked free tree when one waits', () => {
    const world = newWorld()
    const tree = cutThenReset(world, '1654', 'feat/takes-a-free-tree')
    const parked = cutTree(busDeps(world), '9999', 'feat/parked')
    const parkedTree = (parked as { worktree: string }).worktree
    git(parkedTree, ['checkout', '-q', '--detach'])
    git(world.repo, ['branch', '-D', 'feat/parked'])
    mkdirSync(path.join(world.trees, '.free'), { recursive: true })
    git(world.repo, ['worktree', 'move', parkedTree, path.join(world.trees, '.free', '9999')])
    const main = advanceMain(world.repo)
    const again = cutTree(busDeps(world), '1654', 'feat/takes-a-free-tree')
    expect(again).toMatchObject({ worktree: tree, origin: 'reused' })
    expect(git(tree, ['branch', '--show-current']).trim()).toBe('feat/takes-a-free-tree')
    expect(git(tree, ['rev-parse', 'HEAD']).trim()).toBe(main)
  })

  it('a branch with commits of its own is still refused', () => {
    const world = newWorld()
    const first = cutTree(busDeps(world), '1653', 'feat/carries-work')
    const tree = (first as { worktree: string }).worktree
    git(tree, ['commit', '-q', '--allow-empty', '-m', 'own work'])
    const own = git(tree, ['rev-parse', 'HEAD']).trim()
    git(world.repo, ['worktree', 'remove', '--force', tree])
    advanceMain(world.repo)
    const again = cutTree(busDeps(world), '1653', 'feat/carries-work')
    expect(again).toEqual({ refused: 'branch feat/carries-work already exists with 1 commit(s) of its own over origin/main; nothing written' })
    expect(existsSync(tree)).toBe(false)
    expect(git(world.repo, ['rev-parse', 'refs/heads/feat/carries-work']).trim()).toBe(own)
  })
})
