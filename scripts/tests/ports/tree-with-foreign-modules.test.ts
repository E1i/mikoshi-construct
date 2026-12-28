import { existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import process from 'node:process'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { processGit } from '../../ports/git.js'
import { gitTreePackages, preinstallBrowser, PREPARE_TREE, prepareTree } from '../../ports/prepare-tree.js'

const FORCE = [...PREPARE_TREE.slice(1), '--force']
const LAB = 'scripts/construct/browser-lab.mjs'
const LAB_PACKAGE = '.construct/browser-lab/npm-cache/_npx/lab/node_modules/playwright-core'

const roots: string[] = []

afterEach(() => {
  vi.unstubAllEnvs()
  for (const root of roots.splice(0))
    rmSync(root, { recursive: true, force: true })
})

function scratch(): string {
  const dir = realpathSync(mkdtempSync(path.join(tmpdir(), 'tree-foreign-modules-')))
  roots.push(dir)
  return dir
}

function packageAt(dir: string, name: string): void {
  mkdirSync(dir, { recursive: true })
  writeFileSync(path.join(dir, 'package.json'), JSON.stringify({ name }))
}

function modulesOf(tree: string): string {
  return path.join(tree, 'node_modules')
}

function installed(tree: string, name: string): void {
  const entry = path.join(modulesOf(tree), '.pnpm', `${name.replace('/', '+')}@1.0.0`, 'node_modules', name)
  const link = path.join(modulesOf(tree), name)
  packageAt(entry, name)
  mkdirSync(path.dirname(link), { recursive: true })
  if (!existsSync(link))
    symlinkSync(entry, link)
}

function treeWith(root: string, card: string, names: readonly string[]): string {
  const tree = path.join(root, card)
  mkdirSync(modulesOf(tree), { recursive: true })
  writeFileSync(path.join(tree, 'pnpm-lock.yaml'), 'lockfileVersion: 9.0\n')
  writeFileSync(path.join(tree, 'package.json'), JSON.stringify({ name: 'a-tree', dependencies: { citty: '^1.0.0' } }))
  for (const name of names)
    installed(tree, name)
  return tree
}

function whole(tree: string): boolean {
  return gitTreePackages('/repo').whole(tree)
}

function installsOf(tree: string): (readonly string[])[] {
  const runs: (readonly string[])[] = []
  prepareTree(tree, (at, args) => {
    runs.push(args)
    installed(at, 'citty')
  })
  return runs
}

describe('a tree resolves its packages from no neighbour tree', () => {
  it('a tree whose package links into a neighbour tree is not whole and is installed again', () => {
    for (const name of ['vue', 'citty', '@scope/vue']) {
      const root = scratch()
      const neighbour = treeWith(root, 'neighbour', ['citty', name])
      const tree = treeWith(root, 'tree', name === 'citty' ? [] : ['citty'])
      const link = path.join(modulesOf(tree), name)
      mkdirSync(path.dirname(link), { recursive: true })
      symlinkSync(path.join(modulesOf(neighbour), name), link)

      expect(whole(tree), name).toBe(false)
      expect(installsOf(tree), name).toEqual([FORCE])
      expect(whole(tree), name).toBe(true)
      expect(whole(neighbour), name).toBe(true)
      expect(existsSync(path.join(modulesOf(neighbour), name, 'package.json')), name).toBe(true)
    }
  })

  it('a linked scope or store folder loses the link and the neighbour keeps what is in it', () => {
    for (const folder of ['@scope', '.pnpm']) {
      const root = scratch()
      const neighbour = treeWith(root, 'neighbour', ['citty', '@scope/vue'])
      const tree = treeWith(root, 'tree', folder === '.pnpm' ? [] : ['citty'])
      const link = path.join(modulesOf(tree), folder)
      const held = readdirSync(path.join(modulesOf(neighbour), folder))
      symlinkSync(path.join(modulesOf(neighbour), folder), link)

      expect(whole(tree), folder).toBe(false)
      expect(installsOf(tree), folder).toEqual([FORCE])
      expect(whole(tree), folder).toBe(true)
      expect(lstatSync(link, { throwIfNoEntry: false })?.isSymbolicLink() ?? false, folder).toBe(false)
      expect(readdirSync(path.join(modulesOf(neighbour), folder)), folder).toEqual(held)
    }
  })

  it('a linked node_modules loses the link and the neighbour keeps its packages', () => {
    const root = scratch()
    const neighbour = treeWith(root, 'neighbour', ['citty', 'vue'])
    const tree = treeWith(root, 'tree', [])
    rmSync(modulesOf(tree), { recursive: true })
    symlinkSync(modulesOf(neighbour), modulesOf(tree))

    expect(whole(tree)).toBe(false)
    expect(installsOf(tree)).toEqual([FORCE])
    expect(lstatSync(modulesOf(tree)).isSymbolicLink()).toBe(false)
    expect(whole(tree)).toBe(true)
    expect(readdirSync(modulesOf(neighbour)).sort()).toEqual(['.pnpm', 'citty', 'vue'])
    expect(whole(neighbour)).toBe(true)
  })

  it('the browser lab links leave a tree whole', () => {
    const root = scratch()
    const tree = treeWith(root, 'tree', ['citty'])
    const home = path.join(root, 'home')
    const bin = path.join(root, 'bin')
    const lab = path.join(home, LAB_PACKAGE)
    processGit.read(root, ['init', '-q', tree])
    writeFileSync(path.join(tree, '.gitignore'), 'node_modules\n')
    mkdirSync(path.join(tree, path.dirname(LAB)), { recursive: true })
    writeFileSync(path.join(tree, LAB), '')
    packageAt(lab, 'playwright-core')
    writeFileSync(path.join(lab, 'cli.js'), '')
    mkdirSync(bin)
    writeFileSync(path.join(bin, 'npx'), `#!/bin/sh\necho '${path.join(lab, 'cli.js')}'\n`, { mode: 0o755 })
    vi.stubEnv('HOME', home)
    vi.stubEnv('PATH', `${bin}:${process.env.PATH}`)
    preinstallBrowser(tree)

    const link = path.join(modulesOf(tree), 'playwright-core')
    expect(realpathSync(link)).toBe(lab)
    expect(realpathSync(path.join(modulesOf(tree), '.bin', 'playwright-core'))).toBe(path.join(lab, 'cli.js'))
    expect(whole(tree)).toBe(true)
    expect(installsOf(tree)).toEqual([PREPARE_TREE.slice(1)])
    expect(realpathSync(link)).toBe(lab)

    vi.stubEnv('HOME', path.join(root, 'another-home'))
    expect(whole(tree)).toBe(false)
  })
})
