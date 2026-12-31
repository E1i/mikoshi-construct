import type { ClientAdapter } from '../../../ports/client/contract.js'
import { execFileSync } from 'node:child_process'
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import process from 'node:process'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { policyOf } from '../../../policy/role-contract.js'
import { codexAdapter } from '../../../ports/client/codex/adapter.js'
import { fenceBackendOf } from '../../../ports/fence/backend.js'
import { NOT_STARTED_EXIT } from '../../../ports/fence/fence-run.js'
import { fenceRefusalOn } from '../../../ports/isolation.js'
import { spawnSession } from '../../../ports/session.js'
import { sessionFence } from '../../../ports/shift-settings.js'

const ROW_MS = 60_000
const CLIENT_EXIT = 7
const ON_LINUX = process.platform === 'linux'
const REFUSED = ON_LINUX ? /read-only file system/i : /not permitted/i
const SHOWN_TO_THE_CLIENT = ON_LINUX ? '/var/tmp' : tmpdir()

let root = ''
let tree = ''
let outside = ''
let program = ''

beforeEach(() => {
  root = realpathSync.native(mkdtempSync(path.join(SHOWN_TO_THE_CLIENT, 'unconfined-')))
  tree = path.join(root, 'tree')
  outside = path.join(root, 'outside')
  program = path.join(root, 'bin', 'unconfined')
  for (const folder of ['tree', 'outside', 'bin', 'home'])
    mkdirSync(path.join(root, folder))
  writeFileSync(program, `#!/bin/sh\necho started\n/usr/bin/touch "$1/inside"\n/usr/bin/touch "$2/canary"\nexit ${CLIENT_EXIT}\n`)
  chmodSync(program, 0o755)
  execFileSync('git', ['init', '-q', tree])
  execFileSync('git', ['-C', tree, 'config', 'user.name', 'Fence'])
  execFileSync('git', ['-C', tree, 'config', 'user.email', 'fence@example.invalid'])
})

afterEach(() => rmSync(root, { recursive: true, force: true }))

interface Ran { exit: number, output: string, errors: string }

async function started(): Promise<Ran> {
  const client: ClientAdapter = { ...codexAdapter, id: 'unconfined', confinement: () => 'fence', invocation: () => ({ command: program, args: [tree, outside], env: {}, stdin: null, fenceNeeds: { home: path.join(root, 'home'), hosts: [] } }) }
  const [stdoutPath, stderrPath] = [path.join(root, 'stdout'), path.join(root, 'stderr')]
  const exit = await spawnSession(client, { role: 'ghost', policy: policyOf('ghost'), cwd: tree, sessionId: 's-1', prompt: '', stdoutPath, stderrPath, fence: sessionFence({ limitMs: ROW_MS }) })
  return { exit, output: readFileSync(stdoutPath, 'utf8'), errors: readFileSync(stderrPath, 'utf8') }
}

function onTheMachine(): void {
  it(`a client with no confinement of its own writes its tree and nothing outside it ${ON_LINUX ? '[needs bwrap]' : '[needs sandbox-exec]'}`, async () => {
    const ran = await started()
    expect(ran).toEqual({ exit: CLIENT_EXIT, output: 'started\n', errors: expect.stringMatching(REFUSED) })
    expect({ inside: existsSync(path.join(tree, 'inside')), canary: existsSync(path.join(outside, 'canary')) }).toEqual({ inside: true, canary: false })
    expect(existsSync(path.join(tree, 'node_modules'))).toBe(false)
  }, ROW_MS)
}

function elsewhere(why: string): () => void {
  return () => {
    it('a client with no confinement of its own is not started', async () => {
      const ran = await started()
      expect(ran).toEqual({ exit: NOT_STARTED_EXIT, output: '', errors: expect.stringContaining(why) })
      expect(existsSync(path.join(tree, 'inside'))).toBe(false)
    }, ROW_MS)
  }
}

const refusal = fenceBackendOf(process.platform) === null ? `this machine is ${process.platform}` : fenceRefusalOn(process.platform, process.env, import.meta.dirname)

describe('an unconfined client on a real machine', refusal === null ? onTheMachine : elsewhere(refusal))
