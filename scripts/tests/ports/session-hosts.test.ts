import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { SESSION_HOSTS_FILE } from '../../core/layout/factory-paths.js'
import { SESSION_HOSTS_REF, sessionHostsIn, sessionHostsOnMain } from '../../ports/session-hosts.js'

const LISTED = JSON.stringify({ hosts: ['registry.example.com'] })
const WIDER = JSON.stringify({ hosts: ['registry.example.com', 'wider.example.com'] })

describe('the hosts a consumer lists for its card sessions', () => {
  let scratch = ''
  let main = ''
  let tree = ''

  function git(where: string, ...args: string[]): void {
    execFileSync('git', ['-C', where, '-c', 'user.email=t@t', '-c', 'user.name=t', '-c', 'commit.gpgsign=false', ...args], { stdio: 'ignore' })
  }

  function commitHosts(where: string, text: string): void {
    writeFileSync(path.join(where, SESSION_HOSTS_FILE), text)
    git(where, 'add', SESSION_HOSTS_FILE)
    git(where, 'commit', '-q', '-m', 'hosts')
  }

  function publishMain(): void {
    git(main, 'update-ref', SESSION_HOSTS_REF, 'HEAD')
  }

  beforeEach(() => {
    scratch = realpathSync(mkdtempSync(path.join(tmpdir(), 'construct-session-hosts-')))
    main = path.join(scratch, 'main')
    tree = path.join(scratch, 'tree')
    mkdirSync(main)
    git(main, 'init', '-q')
    git(main, 'commit', '-q', '--allow-empty', '-m', 'base')
    publishMain()
    git(main, 'worktree', 'add', '-q', '--detach', tree)
  })

  afterEach(() => rmSync(scratch, { recursive: true, force: true }))

  it('a file on main is read from a card tree cut before it', () => {
    commitHosts(main, LISTED)
    publishMain()
    expect(sessionHostsOnMain(tree)).toEqual({ kind: 'read', hosts: ['registry.example.com'] })
  })

  it('a host written only in the card tree is not read', () => {
    writeFileSync(path.join(tree, SESSION_HOSTS_FILE), WIDER)
    expect(sessionHostsOnMain(tree)).toEqual({ kind: 'absent' })
    commitHosts(tree, WIDER)
    expect(sessionHostsOnMain(tree)).toEqual({ kind: 'absent' })
  })

  it('a card tree that widens the file main holds gets the hosts of main', () => {
    commitHosts(main, LISTED)
    publishMain()
    commitHosts(tree, WIDER)
    expect(sessionHostsOnMain(tree)).toEqual({ kind: 'read', hosts: ['registry.example.com'] })
  })

  it('a local branch and a tag named origin/main do not stand in for main', () => {
    commitHosts(tree, WIDER)
    git(tree, 'branch', 'origin/main', 'HEAD')
    git(tree, 'tag', 'origin/main', 'HEAD')
    expect(sessionHostsOnMain(tree)).toEqual({ kind: 'absent' })
  })

  it('a directory that is no repository has no hosts', () => {
    const outside = path.join(scratch, 'outside')
    mkdirSync(outside)
    expect(sessionHostsOnMain(outside)).toEqual({ kind: 'absent' })
  })
})

describe('the form of the hosts file', () => {
  it('plain host names pass and a repeated one is held once', () => {
    expect(sessionHostsIn(JSON.stringify({ hosts: ['registry.example.com', 'a-b.example.org', 'gitlab', 'registry.example.com'] }))).toEqual({ kind: 'read', hosts: ['registry.example.com', 'a-b.example.org', 'gitlab'] })
    expect(sessionHostsIn('{"hosts": []}')).toEqual({ kind: 'read', hosts: [] })
  })

  it.each([
    ['a scheme', 'https://registry.example.com'],
    ['a port', 'registry.example.com:443'],
    ['a path', 'registry.example.com/npm'],
    ['a wildcard', '*.example.com'],
    ['a bare wildcard', '*'],
    ['an empty string', ''],
    ['a space', ' registry.example.com'],
    ['a line end', 'registry.example.com\n'],
    ['a trailing dot', 'registry.example.com.'],
    ['an address', '10.0.0.1'],
    ['a number', 7],
    ['null', null],
  ])('%s leaves the whole file unread and names the entry', (_, entry) => {
    expect(sessionHostsIn(JSON.stringify({ hosts: ['registry.example.com', entry] }))).toEqual({ kind: 'unread', reason: `construct.hosts.json on main is unread and gives no hosts: ${JSON.stringify(entry)} is not a plain host name` })
  })

  it.each([
    ['text that is not JSON', '{"hosts": [', 'it is not JSON'],
    ['a bare list', '["registry.example.com"]', 'it holds no list under "hosts"'],
    ['null', 'null', 'it holds no list under "hosts"'],
    ['hosts that are one string', '{"hosts": "registry.example.com"}', 'it holds no list under "hosts"'],
  ])('%s is unread with its reason', (_, text, why) => {
    expect(sessionHostsIn(text)).toEqual({ kind: 'unread', reason: `construct.hosts.json on main is unread and gives no hosts: ${why}` })
  })
})
