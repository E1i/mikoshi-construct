import type { CheckoutRecord, ClientRecord } from '../../../src/client-record.js'
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { CLIENTS_FILE_NAME } from '../../../src/client-record.js'
import { MANIFEST_FILE, MANIFEST_VERSION } from '../../../src/manifest.js'
import { codexAdapter } from '../../ports/client/codex/adapter.js'
import { MACHINE_DIR_NAME_VARIABLE } from '../../ports/machine-limit-file.js'
import { clientConfigIn, clientPortOf } from '../../window/loop.js'
import { claudeClient } from './claude-client.js'

const DEFAULT = { id: null, model: 'auto' }

let scratch = ''
let machine = ''

beforeEach(() => {
  scratch = realpathSync.native(mkdtempSync(path.join(tmpdir(), 'two-checkouts-')))
  machine = path.join(scratch, 'machine')
  mkdirSync(machine)
  vi.stubEnv(MACHINE_DIR_NAME_VARIABLE, machine)
})

afterEach(() => {
  vi.unstubAllEnvs()
  rmSync(scratch, { recursive: true, force: true })
})

function git(cwd: string, ...args: string[]): string {
  return execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.invalid', '-c', 'commit.gpgsign=false', ...args], { cwd, encoding: 'utf8' })
}

function repository(client?: ClientRecord): string {
  const origin = path.join(scratch, 'origin')
  mkdirSync(origin)
  git(origin, 'init', '-q')
  writeFileSync(path.join(origin, MANIFEST_FILE), JSON.stringify({ manifestVersion: MANIFEST_VERSION, client }))
  git(origin, 'add', '-A')
  git(origin, 'commit', '-qm', 'base')
  return origin
}

function checkout(origin: string, name: string): string {
  git(scratch, 'clone', '-q', origin, name)
  return path.join(scratch, name)
}

function machineNames(checkouts: Record<string, CheckoutRecord>): void {
  writeFileSync(path.join(machine, CLIENTS_FILE_NAME), JSON.stringify({ checkouts }))
}

function adapterIn(root: string): string {
  const choice = clientPortOf(claudeClient).clientForRoleIn(root, 'launch')
  return 'kind' in choice ? choice.reason : choice.adapter.id
}

describe('two checkouts of one repository on one machine', () => {
  it('run on different clients, and git status stays clean in both', () => {
    const origin = repository()
    const [first, second] = [checkout(origin, 'first'), checkout(origin, 'second')]
    machineNames({ [first]: { id: codexAdapter.id }, [second]: { id: claudeClient.id, model: 'opus' } })
    expect([first, second].map(adapterIn)).toEqual([codexAdapter.id, claudeClient.id])
    expect(clientConfigIn(second, 'launch')).toEqual({ id: claudeClient.id, model: 'opus' })
    expect([first, second].map(root => git(root, 'status', '--porcelain'))).toEqual(['', ''])
  })

  it('a checkout with no entry reads construct.json, and then the default', () => {
    const naming = checkout(repository({ id: codexAdapter.id, model: 'some-model' }), 'naming')
    machineNames({ [path.join(scratch, 'elsewhere')]: { id: claudeClient.id } })
    expect(clientConfigIn(naming, 'launch')).toEqual({ id: codexAdapter.id, model: 'some-model' })
    writeFileSync(path.join(naming, MANIFEST_FILE), JSON.stringify({ manifestVersion: MANIFEST_VERSION }))
    expect(clientConfigIn(naming, 'launch')).toEqual(DEFAULT)
    rmSync(path.join(machine, CLIENTS_FILE_NAME))
    expect(clientConfigIn(naming, 'launch')).toEqual(DEFAULT)
  })

  it('a card tree and a link to the checkout read the entry of the main checkout', () => {
    const main = checkout(repository(), 'main')
    const tree = path.join(scratch, 'tree')
    const link = path.join(scratch, 'link')
    git(main, 'worktree', 'add', '-q', tree)
    symlinkSync(main, link)
    machineNames({ [main]: { id: codexAdapter.id } })
    expect([main, tree, link].map(adapterIn)).toEqual([codexAdapter.id, codexAdapter.id, codexAdapter.id])
  })
})

describe('the order of the sources', () => {
  it('a role goes by the entry, then construct.json, then the default', () => {
    const root = checkout(repository({ id: claudeClient.id, roles: { answer: codexAdapter.id } }), 'roles')
    machineNames({ [root]: { roles: { review: codexAdapter.id } } })
    expect((['launch', 'answer', 'review', 'window', 'ladder'] as const).map(role => clientConfigIn(root, role).id)).toEqual([claudeClient.id, codexAdapter.id, codexAdapter.id, claudeClient.id, claudeClient.id])
    machineNames({ [root]: { id: claudeClient.id } })
    expect(clientConfigIn(root, 'answer').id).toBe(claudeClient.id)
  })

  it('the model of construct.json goes with its client and never to another one the machine names', () => {
    const root = checkout(repository({ model: 'opus' }), 'models')
    machineNames({ [root]: { id: codexAdapter.id } })
    expect(clientConfigIn(root, 'launch')).toEqual({ id: codexAdapter.id, model: 'auto' })
    machineNames({ [root]: { id: claudeClient.id } })
    expect(clientConfigIn(root, 'launch')).toEqual({ id: claudeClient.id, model: 'opus' })
    machineNames({ [root]: { model: 'sonnet' } })
    expect(clientConfigIn(root, 'launch')).toEqual({ id: null, model: 'sonnet' })
  })

  it('a role on another client than the entry inherits neither its provider nor its model', () => {
    const root = checkout(repository(), 'mixed')
    const entry = { id: codexAdapter.id, provider: 'far', model: 'm1' }
    machineNames({ [root]: { ...entry, roles: { window: claudeClient.id, review: codexAdapter.id } } })
    expect(clientConfigIn(root, 'window')).toEqual({ id: claudeClient.id, model: 'auto' })
    for (const role of ['launch', 'review'] as const)
      expect(clientConfigIn(root, role), role).toEqual({ id: codexAdapter.id, model: 'far/m1' })
    machineNames({ [root]: { provider: 'far', model: 'm1', roles: { review: codexAdapter.id } } })
    expect(clientConfigIn(root, 'review')).toEqual({ id: codexAdapter.id, model: 'auto' })
    expect(clientConfigIn(root, 'launch')).toEqual({ id: null, model: 'far/m1' })
  })

  it('the provider reaches the session in front of the model, once, and never in silence without one', () => {
    const root = checkout(repository(), 'providers')
    machineNames({ [root]: { provider: 'some-provider', model: 'a/model' } })
    expect(clientConfigIn(root, 'launch').model).toBe('some-provider/a/model')
    machineNames({ [root]: { provider: 'some-provider', model: 'some-provider/model' } })
    expect(clientConfigIn(root, 'launch').model).toBe('some-provider/model')
    machineNames({ [root]: { provider: 'some-provider' } })
    expect(adapterIn(root)).toContain('the provider some-provider is named with no model')
  })
})

describe('a malformed machine file is a refusal with its path and field, never the default client', () => {
  const PROVIDER = { host: 'api.example.com', keyVariable: 'EXAMPLE_KEY' }

  it.each([
    ['text that is no JSON', '{ "checkouts": sk-secret', 'it is not valid JSON'],
    ['a branch that is no object', JSON.stringify({ checkouts: [] }), 'checkouts is not an object'],
    ['a checkout by a relative path', JSON.stringify({ checkouts: { 'a/b': {} } }), 'checkouts[a/b] is not keyed by an absolute path'],
    ['an unknown field of a checkout', JSON.stringify({ checkouts: { '/a': { modle: 'sk-secret' } } }), 'checkouts[/a].modle is not a field'],
    ['an unknown role', JSON.stringify({ checkouts: { '/a': { roles: { lunch: 'x' } } } }), 'checkouts[/a].roles.lunch is not a field'],
    ['an unknown field of a provider', JSON.stringify({ providers: { p: { ...PROVIDER, key: 'sk-secret' } } }), 'providers[p].key is not a field'],
    ['a provider with no host', JSON.stringify({ providers: { p: { keyVariable: 'A' } } }), 'providers[p].host is not a plain host name'],
    ['a provider by an address', JSON.stringify({ providers: { p: { ...PROVIDER, host: 'https://api.example.com/v1' } } }), 'providers[p].host is not a plain host name'],
    ['a key in the place of its variable', JSON.stringify({ providers: { p: { ...PROVIDER, keyVariable: 'sk-secret' } } }), 'providers[p].keyVariable is not the name of an environment variable'],
  ])('%s', (_what, text, why) => {
    const root = checkout(repository(), 'refused')
    writeFileSync(path.join(machine, CLIENTS_FILE_NAME), text)
    const reason = adapterIn(root)
    expect(reason).toContain(path.join(machine, CLIENTS_FILE_NAME))
    expect(reason).toContain(why)
    expect(reason).not.toContain('sk-secret')
  })
})
