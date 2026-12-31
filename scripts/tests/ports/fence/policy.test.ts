import { mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { readableRoots, writableRoots } from '../../../ports/fence/policy.js'
import { renderProfile } from '../../../ports/fence/profile.js'
import { shiftFencePolicy, shiftSettings } from '../../../ports/shift-settings.js'

const GATE = { prepush: ['pnpm run quality'], handoffWrite: null, codeMatrix: null }
const GRANTED_CARD = 2156
const FENCE = path.resolve(import.meta.dirname, '../../../ports/fence')
const IMPORTED = /from '(\.[^']+)'/g

let root = ''
let tree = ''
let home = ''
let common = ''
let gitDir = ''

beforeEach(() => {
  root = realpathSync(mkdtempSync(path.join(tmpdir(), 'fence-policy-')))
  tree = path.join(root, 'tree')
  home = path.join(root, 'home')
  common = path.join(root, 'main', '.git')
  gitDir = path.join(common, 'worktrees', 'tree')
  mkdirSync(path.join(tree, 'node_modules', '.pnpm'), { recursive: true })
  mkdirSync(path.join(tree, 'node_modules', '.vite'))
  mkdirSync(gitDir, { recursive: true })
  writeFileSync(path.join(tree, '.git'), `gitdir: ${gitDir}\n`)
  writeFileSync(path.join(gitDir, 'commondir'), '../..\n')
  writeFileSync(path.join(tree, 'node_modules', '.modules.yaml'), `{\n  "storeDir": "${path.join(home, 'a store')}",\n  "virtualStoreDir": ".pnpm"\n}\n`)
})

afterEach(() => rmSync(root, { recursive: true, force: true }))

describe('one neutral policy behind both renderings', () => {
  it('gives the settings and the profile the same writes, protected paths and hosts', () => {
    const report = path.join(root, 'report.md')
    const policy = shiftFencePolicy(tree, [report], home, GRANTED_CARD)
    const { sandbox, permissions } = shiftSettings(tree, GATE, [report], home, GRANTED_CARD)
    const { parameters } = renderProfile(policy, { home, clientHome: path.join(home, 'client'), temporary: path.join(root, 'tmp'), tools: [], proxyPort: 1 })
    const valuesOf = (name: RegExp): string[] => parameters.filter(([key]) => name.test(key)).map(([, value]) => value)

    expect(valuesOf(/^WRITE_\d+$/)).toEqual([tree, ...sandbox.filesystem!.allowWrite!, report])
    expect(permissions.allow).toContain(`Edit(/${report})`)
    expect(sandbox.filesystem!.allowWrite).toEqual([path.join(home, '.codex'), gitDir, ...['objects', 'refs', 'logs'].map(entry => path.join(common, entry))])
    expect(valuesOf(/^PROTECTED_\d+$/)).toEqual(sandbox.filesystem!.denyWrite)
    expect(sandbox.network.allowedDomains).toEqual(policy.hosts)
    expect(policy.hosts).toEqual(['api.openai.com', 'chatgpt.com', 'auth.openai.com'])
  })

  it('protects the packages of the tree and leaves the scratch folders of its tools open', () => {
    const { protectedPaths } = shiftFencePolicy(tree, [], home, null)
    expect(protectedPaths).toEqual([
      { path: path.join(tree, 'node_modules', '.pnpm'), kind: 'folder' },
      { path: path.join(tree, 'node_modules', '.modules.yaml'), kind: 'file' },
    ])
  })

  it('lets a linked tree read its shared git files, its packages and the package store, and write none of them', () => {
    const policy = shiftFencePolicy(tree, [], home, null)
    const reads = [...['HEAD', 'config', 'packed-refs', 'info', 'hooks'].map(entry => path.join(common, entry)), path.join(tree, 'node_modules'), path.join(home, 'a store')]
    expect(policy.reads).toEqual(reads)
    expect(writableRoots(policy).filter(file => reads.includes(file))).toEqual([])
    expect(readableRoots(policy)).toEqual([tree, ...reads, ...policy.writes])
  })

  it('a tree without packages, links or a store record names no read, and a store path that is not absolute is dropped', () => {
    writeFileSync(path.join(tree, 'node_modules', '.modules.yaml'), 'storeDir: relative/store\n')
    expect(shiftFencePolicy(tree, [], home, null).reads).not.toContain('relative/store')
    rmSync(path.join(tree, 'node_modules'), { recursive: true })
    rmSync(path.join(tree, '.git'))
    expect(shiftFencePolicy(tree, [], home, null).reads).toEqual([])
  })

  it('opens local connections, as the owner decided (Q1522), and names no host for a card without a grant', () => {
    const policy = shiftFencePolicy(tree, [], home, null)
    const { localConnections, hosts, treeWritable } = policy
    expect({ localConnections, hosts, treeWritable }).toEqual({ localConnections: true, hosts: [], treeWritable: true })
    expect(renderProfile(policy, { home, clientHome: path.join(home, 'client'), temporary: path.join(root, 'tmp'), tools: [], proxyPort: 1 }).text).toContain('(allow network-outbound (remote ip "localhost:*"))')
    expect(shiftSettings(tree, GATE, [], home, null).sandbox.network).not.toHaveProperty('allowedDomains')
  })

  it('a read-only tree is readable and not writable', () => {
    const policy = { ...shiftFencePolicy(tree, [], home, null), treeWritable: false }
    expect(writableRoots(policy)).not.toContain(tree)
    expect(readableRoots(policy)).toContain(tree)
  })

  it('the fence imports only itself, the layout and the ports, and never the settings', () => {
    const imported = readdirSync(FENCE).flatMap(file => [...readFileSync(path.join(FENCE, file), 'utf8').matchAll(IMPORTED)].map(([, specifier]) => specifier!))
    expect([...new Set(imported)].sort()).toEqual(['../../core/layout/built-entry.js', '../child-process.js', '../command-on-path.js', '../process/index.js', './backend.js', './bubblewrap.js', './policy.js', './profile.js', './proxy.js'])
  })
})
