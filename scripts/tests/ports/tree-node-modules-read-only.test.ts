import type { ShiftGate } from '../../../src/manifest.js'
import type { TreePackages } from '../../ports/prepare-tree.js'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import process from 'node:process'
import { afterEach, describe, expect, it } from 'vitest'
import { gitTreePackages, lacksItsPackages, packagesStayBrokenAfterRecreateLine, packagesStayBrokenLine, PREPARE_TREE, prepareBeforeSession, prepareTree, TreePackagesBroken, wholeOrRecreated } from '../../ports/prepare-tree.js'
import { shiftSettings } from '../../ports/shift-settings.js'

const GATE: ShiftGate = { prepush: ['pnpm run quality'], handoffWrite: null, codeMatrix: null }
const BRANCH = 'feat/card-1199'
const FORCE = [...PREPARE_TREE.slice(1), '--force']
const IDENTITY = { GIT_AUTHOR_NAME: 'bus', GIT_AUTHOR_EMAIL: 'bus@example.invalid', GIT_COMMITTER_NAME: 'bus', GIT_COMMITTER_EMAIL: 'bus@example.invalid' }

const roots: string[] = []

afterEach(() => {
  for (const root of roots.splice(0))
    rmSync(root, { recursive: true, force: true })
})

function scratch(): string {
  const dir = realpathSync(mkdtempSync(path.join(tmpdir(), 'tree-node-modules-')))
  roots.push(dir)
  return dir
}

function storeEntry(tree: string, name: string, version: string): string {
  return path.join(tree, 'node_modules', '.pnpm', `${name}@${version}`, 'node_modules', name)
}

function placed(tree: string, name: string, version: string): void {
  const entry = storeEntry(tree, name, version)
  mkdirSync(entry, { recursive: true })
  writeFileSync(path.join(entry, 'package.json'), JSON.stringify({ name, version }))
}

function installedTree(root: string): string {
  const tree = path.join(root, 'tree')
  mkdirSync(tree)
  writeFileSync(path.join(tree, 'pnpm-lock.yaml'), 'lockfileVersion: 9.0\n')
  writeFileSync(path.join(tree, 'package.json'), JSON.stringify({ name: 'a-tree', dependencies: { citty: '^0.1.0' } }))
  placed(tree, 'citty', '0.1.6')
  placed(tree, 'consola', '3.2.3')
  symlinkSync(storeEntry(tree, 'citty', '0.1.6'), path.join(tree, 'node_modules', 'citty'))
  symlinkSync(storeEntry(tree, 'consola', '3.2.3'), path.join(path.dirname(storeEntry(tree, 'citty', '0.1.6')), 'consola'))
  return tree
}

function halfPruned(tree: string): void {
  rmSync(path.dirname(path.dirname(storeEntry(tree, 'consola', '3.2.3'))), { recursive: true, force: true })
}

describe('the tree\'s node_modules reaches a card session read-only', () => {
  it('the sandbox of a card session denies writes to the node_modules of its tree', () => {
    const tree = path.join(scratch(), 'worktrees', '4242')
    const settings = shiftSettings(tree, GATE, [], path.join(tree, '..', 'home'))
    expect(settings.sandbox.filesystem?.denyWrite).toEqual([path.join(tree, 'node_modules')])
    expect(settings.permissions.deny).toEqual([`Edit(/${path.join(tree, 'node_modules')}/**)`])
    expect(settings.sandbox.filesystem?.allowWrite ?? []).not.toContain(path.join(tree, 'node_modules'))
  })

  it('a node_modules the tree links from elsewhere is denied at both its link and its target', () => {
    const root = scratch()
    const tree = path.join(root, 'tree')
    const elsewhere = path.join(root, 'shared-modules')
    mkdirSync(tree)
    mkdirSync(elsewhere)
    symlinkSync(elsewhere, path.join(tree, 'node_modules'))
    const settings = shiftSettings(tree, GATE, [], path.join(root, 'home'))
    expect(settings.sandbox.filesystem?.denyWrite).toEqual([path.join(tree, 'node_modules', '.pnpm'), path.join(tree, 'node_modules', '.modules.yaml'), path.join(elsewhere, '.pnpm'), path.join(elsewhere, '.modules.yaml')])
    expect(settings.permissions.deny).toEqual([`Edit(/${path.join(tree, 'node_modules', '.pnpm')}/**)`, `Edit(/${path.join(tree, 'node_modules', '.modules.yaml')})`, `Edit(/${path.join(elsewhere, '.pnpm')}/**)`, `Edit(/${path.join(elsewhere, '.modules.yaml')})`])
  })

  it('a sandboxed gate still writes the vite config bundle and the vitest cache under node_modules, while the package store stays denied', () => {
    const tree = installedTree(scratch())
    const modules = path.join(tree, 'node_modules')
    for (const scratchDir of ['.vite-temp', '.vite', '.cache'])
      mkdirSync(path.join(modules, scratchDir))
    const denied = shiftSettings(tree, GATE, [], path.join(tree, '..', 'home')).sandbox.filesystem?.denyWrite ?? []
    const covered = (file: string): boolean => denied.some(entry => file === entry || file.startsWith(`${entry}${path.sep}`))
    const gateWrites = [path.join(modules, '.vite-temp', 'vitest.config.ts.timestamp-1-abc.mjs'), path.join(modules, '.vite', 'vitest', 'results.json'), path.join(modules, '.cache', 'any')]
    const storeWrites = [path.join(storeEntry(tree, 'consola', '3.2.3'), 'package.json'), path.join(modules, '.modules.yaml'), path.join(modules, 'citty'), path.join(modules, '.pnpm', 'lock.yaml')]
    expect({ gate: gateWrites.map(covered), store: storeWrites.map(covered) }).toEqual({ gate: [false, false, false], store: [true, true, true, true] })
  })

  it('in this repository the vite temp directory a gate writes is open and the pnpm store is denied', () => {
    const root = path.join(import.meta.dirname, '..', '..', '..')
    const denied = shiftSettings(root, GATE, [], path.join(scratch(), 'home')).sandbox.filesystem?.denyWrite ?? []
    const modules = realpathSync(path.join(root, 'node_modules'))
    expect(denied).toContain(path.join(modules, '.pnpm'))
    expect(denied.some(entry => path.join(modules, '.vite-temp', 'x.mjs').startsWith(entry))).toBe(false)
  })
})

describe('a broken store is repaired by the bus before the session', () => {
  it('a whole pnpm store reads as holding its packages', () => {
    expect(lacksItsPackages(installedTree(scratch()))).toBe(false)
  })

  it('a store holding pnpm\'s own dot directories with no package in them still reads as whole', () => {
    const tree = installedTree(scratch())
    mkdirSync(path.join(tree, 'node_modules', '.pnpm', '.tmp-install-1'), { recursive: true })
    expect(lacksItsPackages(tree)).toBe(false)
  })

  it('the installed store of this repository reads as whole, so a sound tree is not reinstalled with --force', () => {
    expect(lacksItsPackages(path.join(import.meta.dirname, '..', '..', '..'))).toBe(false)
  })

  it('a tree whose node_modules/.pnpm was half-pruned is restored by the bus before the session', () => {
    const tree = installedTree(scratch())
    halfPruned(tree)
    const runs: (readonly string[])[] = []
    const restoring = (at: string, args: readonly string[]): void => {
      runs.push(args)
      if (args.includes('--force'))
        placed(at, 'consola', '3.2.3')
    }
    expect(lacksItsPackages(tree)).toBe(true)
    expect(prepareBeforeSession(tree, each => prepareTree(each, restoring), () => {})).toBeNull()
    expect(runs).toEqual([FORCE])
    expect(lacksItsPackages(tree)).toBe(false)
  })

  it('a plain install that leaves the store broken is followed by a forced one', () => {
    const tree = installedTree(scratch())
    const runs: (readonly string[])[] = []
    prepareTree(tree, (at, args) => {
      runs.push(args)
      if (args.includes('--force'))
        placed(at, 'consola', '3.2.3')
      else
        halfPruned(at)
    })
    expect(runs).toEqual([PREPARE_TREE.slice(1), FORCE])
  })

  it('a store the forced install cannot restore fails the preparation and names it', () => {
    const tree = installedTree(scratch())
    halfPruned(tree)
    expect(() => prepareTree(tree, () => {})).toThrow(packagesStayBrokenLine(tree))
  })
})

describe('a broken tree is recreated by the bus', () => {
  const worktree = '/worktrees/1199'

  function packagesThat(wholeAfter: 'restore' | 'recreate' | 'never', calls: string[], wholeAtFirst = false): TreePackages & { recreate: (worktree: string, branch: string) => void } {
    let whole = wholeAtFirst
    return {
      whole: () => whole,
      restore: (tree) => {
        calls.push(`restore ${tree}`)
        whole = wholeAfter === 'restore'
        return wholeAfter === 'restore' ? null : 'ERR_PNPM_ENOENT'
      },
      discard: (tree, branch) => {
        calls.push(`discard ${tree} ${branch}`)
      },
      recreate: (tree, branch) => {
        calls.push(`recreate ${tree} ${branch}`)
        whole = wholeAfter === 'recreate'
      },
    }
  }

  function ladder(wholeAfter: 'restore' | 'recreate' | 'never', wholeAtFirst = false): string[] {
    const calls: string[] = []
    const packages = packagesThat(wholeAfter, calls, wholeAtFirst)
    wholeOrRecreated(worktree, BRANCH, packages, packages.recreate)
    return calls
  }

  it('a card tree whose packages cannot be restored is recreated by the bus', () => {
    expect(ladder('recreate')).toEqual([`restore ${worktree}`, `discard ${worktree} ${BRANCH}`, `recreate ${worktree} ${BRANCH}`])
  })

  it('a card tree the reinstall restores is kept, not recreated', () => {
    expect(ladder('restore')).toEqual([`restore ${worktree}`])
  })

  it('a card tree whose packages are whole is neither reinstalled nor recreated', () => {
    expect(ladder('never', true)).toEqual([])
  })

  it('a card tree still broken after it was recreated stops the card naming the tree', () => {
    expect(() => ladder('never')).toThrow(TreePackagesBroken)
    expect(() => ladder('never')).toThrow(packagesStayBrokenAfterRecreateLine(worktree, BRANCH, 'ERR_PNPM_ENOENT'))
  })

  it('the git package tools read the store, so a half-pruned tree reads broken and a whole one whole', () => {
    const tree = installedTree(scratch())
    const packages = gitTreePackages('/repo')
    const before = packages.whole(tree)
    halfPruned(tree)
    expect({ before, after: packages.whole(tree) }).toEqual({ before: true, after: false })
  })
})

describe('the bus discards a broken card tree only when nothing in it would be lost', () => {
  function git(cwd: string, ...args: string[]): string {
    return execFileSync('git', ['-C', cwd, ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, ...IDENTITY } }).trim()
  }

  function pushedTree(root: string): { repo: string, tree: string } {
    const bare = path.join(root, 'origin.git')
    const repo = path.join(root, 'repo')
    const tree = path.join(root, 'worktrees', '1199')
    execFileSync('git', ['init', '-q', '--bare', '-b', 'main', bare])
    execFileSync('git', ['clone', '-q', bare, repo], { stdio: 'ignore' })
    git(repo, 'checkout', '-q', '-b', 'main')
    writeFileSync(path.join(repo, 'main.txt'), 'main\n')
    git(repo, 'add', 'main.txt')
    git(repo, 'commit', '-q', '-m', 'main')
    git(repo, 'push', '-q', 'origin', `main:${BRANCH}`)
    git(repo, 'worktree', 'add', '-q', tree, '-b', BRANCH)
    return { repo, tree }
  }

  it('a clean tree whose head is on its branch at origin is removed', () => {
    const { repo, tree } = pushedTree(scratch())
    gitTreePackages(repo).discard(tree, BRANCH)
    expect(existsSync(tree)).toBe(false)
  })

  it('a tree with uncommitted changes or unpushed commits is refused and kept', () => {
    const { repo, tree } = pushedTree(scratch())
    writeFileSync(path.join(tree, 'main.txt'), 'changed\n')
    expect(() => gitTreePackages(repo).discard(tree, BRANCH)).toThrow(TreePackagesBroken)
    git(tree, 'commit', '-q', '-am', 'local')
    expect(() => gitTreePackages(repo).discard(tree, BRANCH)).toThrow(`commits origin/${BRANCH} lacks`)
    expect(existsSync(tree)).toBe(true)
  })
})
