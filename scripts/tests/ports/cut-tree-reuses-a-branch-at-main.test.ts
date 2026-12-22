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

function newWorld(): { root: string, repo: string } {
  const root = realpathSync(mkdtempSync(path.join(tmpdir(), 'cut-tree-branch-')))
  roots.push(root)
  const origin = path.join(root, 'origin.git')
  const repo = path.join(root, 'main-tree')
  mkdirSync(origin)
  git(origin, ['init', '-q', '--bare', '-b', 'main'])
  git(root, ['clone', '-q', origin, repo])
  git(repo, ['checkout', '-q', '-b', 'main'])
  writeFileSync(path.join(repo, 'README.md'), 'world\n')
  git(repo, ['add', '.'])
  git(repo, ['commit', '-q', '-m', 'first'])
  git(repo, ['push', '-q', 'origin', 'main'])
  return { root, repo }
}

function depsOf(world: { root: string, repo: string }): TreeDeps {
  return { cwd: world.repo, git, install: () => {}, exists: existsSync, worktreeHome: world.root, holds: () => false }
}

function advanceMain(repo: string): string {
  git(repo, ['commit', '-q', '--allow-empty', '-m', 'main moves on'])
  git(repo, ['push', '-q', 'origin', 'main'])
  return git(repo, ['rev-parse', 'HEAD']).trim()
}

describe('cutTree and a branch that already exists', () => {
  it('reuses a branch whose tip is an ancestor of origin/main and resets it to the base', () => {
    const world = newWorld()
    git(world.repo, ['branch', 'feat/delivered'])
    const main = advanceMain(world.repo)
    const cut = cutTree(depsOf(world), '7', 'feat/delivered')
    expect(cut).toMatchObject({ origin: 'cut', how: expect.stringContaining('branch feat/delivered held no commit off origin/main and was reset to it') })
    const worktree = (cut as { worktree: string }).worktree
    expect(git(worktree, ['branch', '--show-current']).trim()).toBe('feat/delivered')
    expect(git(worktree, ['rev-parse', 'HEAD']).trim()).toBe(main)
  })

  it('still refuses a branch with a commit of its own and writes nothing', () => {
    const world = newWorld()
    git(world.repo, ['checkout', '-q', '-b', 'feat/own'])
    git(world.repo, ['commit', '-q', '--allow-empty', '-m', 'own work'])
    const own = git(world.repo, ['rev-parse', 'HEAD']).trim()
    git(world.repo, ['checkout', '-q', 'main'])
    advanceMain(world.repo)
    const cut = cutTree(depsOf(world), '8', 'feat/own')
    expect(cut).toEqual({ refused: 'branch feat/own already exists with 1 commit(s) of its own over origin/main; nothing written' })
    expect(existsSync(path.join(world.root, 'mc-8'))).toBe(false)
    expect(git(world.repo, ['rev-parse', 'refs/heads/feat/own']).trim()).toBe(own)
  })

  it('refuses a branch whose commits over origin/main cannot be counted and writes nothing', () => {
    const world = newWorld()
    git(world.repo, ['branch', 'feat/uncounted'])
    const tip = git(world.repo, ['rev-parse', 'refs/heads/feat/uncounted']).trim()
    advanceMain(world.repo)
    const countRefused = (cwd: string, args: string[]): string => {
      if (args[0] === 'rev-list' && args[1] === '--count')
        throw new Error('fatal: bad revision')
      return git(cwd, args)
    }
    const cut = cutTree({ ...depsOf(world), git: countRefused }, '9', 'feat/uncounted')
    expect(cut).toEqual({ refused: 'branch feat/uncounted already exists and its commits over origin/main could not be counted (fatal: bad revision); nothing written' })
    expect(existsSync(path.join(world.root, 'mc-9'))).toBe(false)
    expect(git(world.repo, ['rev-parse', 'refs/heads/feat/uncounted']).trim()).toBe(tip)
  })
})
