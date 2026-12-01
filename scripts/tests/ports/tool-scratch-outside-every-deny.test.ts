import type { ShiftGate } from '../../../src/manifest.js'
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { shiftSettings } from '../../ports/shift-settings.js'

const GATE: ShiftGate = { prepush: ['pnpm run quality'], handoffWrite: null, codeMatrix: null }
const EDIT_RULE = /^Edit\(\/(.+)\)$/
const SUBTREE = '/**'

const roots: string[] = []

afterEach(() => {
  for (const root of roots.splice(0))
    rmSync(root, { recursive: true, force: true })
})

function installedTree(): string {
  const root = realpathSync(mkdtempSync(path.join(tmpdir(), 'tool-scratch-')))
  roots.push(root)
  const tree = path.join(root, 'worktrees', '4242')
  const modules = path.join(tree, 'node_modules')
  mkdirSync(path.join(modules, '.pnpm', 'citty@0.1.6', 'node_modules', 'citty'), { recursive: true })
  writeFileSync(path.join(modules, '.modules.yaml'), 'layoutVersion: 5\n')
  writeFileSync(path.join(modules, '.pnpm-workspace-state-v1.json'), '{}\n')
  for (const scratchDir of ['.vite-temp', '.vite', '.cache'])
    mkdirSync(path.join(modules, scratchDir))
  return tree
}

function editCovers(rule: string, file: string): boolean {
  const target = EDIT_RULE.exec(rule)?.[1]
  if (target === undefined)
    return false
  if (target.endsWith(SUBTREE))
    return file.startsWith(`${target.slice(0, -SUBTREE.length)}${path.sep}`)
  return file === target
}

function sandboxCovers(entry: string, file: string): boolean {
  return file === entry || file.startsWith(`${entry}${path.sep}`)
}

describe('tool scratch under the tree\'s node_modules stays outside every deny of a card session', () => {
  it('neither permissions.deny nor sandbox denyWrite covers .vite-temp, .vite or .cache, and both cover .pnpm and .modules.yaml', () => {
    const tree = installedTree()
    const modules = path.join(tree, 'node_modules')
    const settings = shiftSettings(tree, GATE, [], path.join(tree, '..', 'home'))
    const deny = settings.permissions.deny ?? []
    const denyWrite = settings.sandbox.filesystem?.denyWrite ?? []
    const reading = (files: string[]): { permissions: boolean[], sandbox: boolean[] } => ({
      permissions: files.map(file => deny.some(rule => editCovers(rule, file))),
      sandbox: files.map(file => denyWrite.some(entry => sandboxCovers(entry, file))),
    })
    const scratch = [path.join(modules, '.vite-temp', 'x.mjs'), path.join(modules, '.vite', 'vitest', 'results.json'), path.join(modules, '.cache', 'any')]
    const store = [path.join(modules, '.pnpm', 'citty@0.1.6', 'node_modules', 'citty', 'package.json'), path.join(modules, '.modules.yaml'), path.join(modules, '.pnpm-workspace-state-v1.json')]
    expect({ scratch: reading(scratch), store: reading(store) }).toEqual({
      scratch: { permissions: [false, false, false], sandbox: [false, false, false] },
      store: { permissions: [true, true, true], sandbox: [true, true, true] },
    })
  })

  it('a file of the store is denied by its exact path and a directory by its subtree', () => {
    const tree = installedTree()
    const modules = path.join(tree, 'node_modules')
    const deny = shiftSettings(tree, GATE, [], path.join(tree, '..', 'home')).permissions.deny ?? []
    expect(deny).toEqual(expect.arrayContaining([`Edit(/${path.join(modules, '.modules.yaml')})`, `Edit(/${path.join(modules, '.pnpm-workspace-state-v1.json')})`, `Edit(/${path.join(modules, '.pnpm')}/**)`]))
    expect(deny).not.toContain(`Edit(/${modules}/**)`)
  })
})
