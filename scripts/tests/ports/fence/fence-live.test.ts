import type { AddressInfo, ListenOptions } from 'node:net'
import type { FenceSpec } from '../../../ports/fence/fence-run.js'
import { spawn, spawnSync } from 'node:child_process'
import { chmodSync, closeSync, existsSync, mkdirSync, mkdtempSync, openSync, readFileSync, readlinkSync, realpathSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:net'
import { tmpdir, userInfo } from 'node:os'
import path from 'node:path'
import process from 'node:process'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { fenceBackendOf } from '../../../ports/fence/backend.js'
import { fenceInvocation, machineParts, NOT_STARTED_EXIT, runFence, TIME_LIMIT_EXIT } from '../../../ports/fence/fence-run.js'
import { fenceRefusalOn } from '../../../ports/isolation.js'
import { waitFor } from '../../wait-for.js'

const ROW_MS = 60_000
const ON_LINUX = process.platform === 'linux'
const NEEDS = ON_LINUX ? '[needs bwrap]' : '[needs sandbox-exec]'
const REFUSED = ON_LINUX ? /read-only file system|resource busy|no such file|cross-device|EROFS|EBUSY|ENOENT|EXDEV|EACCES/i : /not permitted|EPERM|EACCES/i
const DIRECT_IS_REFUSED = ON_LINUX ? 'ECONNREFUSED\n' : 'EPERM\n'
const COPIES_AS = ON_LINUX ? [] : ['-c']
const ENDS_THE_STARTER = ON_LINUX ? 'SIGKILL' : 'SIGTERM'
const QUIET_LOOKS = 40
const REPOSITORY = path.resolve(import.meta.dirname, '../../../..')
const DIALS = `const [target] = process.argv.slice(1)
const socket = require('node:net').connect(/^\\d+$/.test(target) ? { port: Number(target), host: '127.0.0.1' } : { path: target })
socket.on('connect', () => { console.log('connected'); process.exit(0) })
socket.on('error', (error) => { console.log(error.code); process.exit(3) })`
const ASKS_THE_PROXY = `const socket = require('node:net').connect(Number(new URL(process.env.HTTPS_PROXY).port), '127.0.0.1')
socket.write('CONNECT example.org:443 HTTP/1.1\\r\\n\\r\\n')
socket.on('data', (data) => { console.log(String(data).split('\\r\\n')[0]); process.exit(0) })
socket.on('error', (error) => { console.log(error.code); process.exit(3) })`
const OPENS_A_SOCKET = `const net = require('node:net')
const server = net.createServer(socket => socket.end())
server.on('error', (error) => { console.log(error.code); process.exit(3) })
server.listen(process.argv[1], () => net.connect(process.argv[1], () => { console.log('connected'); process.exit(0) }))`
const BEATS = `setInterval(() => require('node:fs').appendFileSync(process.argv[1], '.'), 50)`
const A_CHILD_OF_ITS_OWN_SESSION_BEATS = `require('node:child_process').spawn(process.execPath, ['-e', ${JSON.stringify(BEATS)}, process.argv[1]], { detached: true, stdio: 'ignore' })
setInterval(() => {}, 1000)`

let root = ''
let tree = ''
let home = ''
let outside = ''

function specOf(command: string, args: readonly string[]): FenceSpec {
  const closed = path.join(tree, 'node_modules', '.pnpm')
  return {
    policy: { tree, treeWritable: true, writes: [], protectedPaths: [{ path: closed, kind: 'folder' }], reads: [], hosts: ['api.example.com'], sockets: [path.join(tree, 's')], localConnections: false },
    clientHome: path.join(home, 'client'),
    tools: [process.execPath],
    identity: { name: 'Fence', email: 'fence@example.invalid' },
    limitMs: ROW_MS,
    command,
    args,
  }
}

interface Ran { exit: number, output: string }

async function fenced(command: string, ...args: string[]): Promise<Ran> {
  return fencedBy(specOf(command, args))
}

async function fencedBy(spec: FenceSpec): Promise<Ran> {
  const file = path.join(root, 'output')
  const output = openSync(file, 'w')
  const said: string[] = []
  try {
    const exit = await runFence(spec, { ...machineParts(), home, output, say: line => said.push(line) })
    return { exit, output: `${readFileSync(file, 'utf8')}${said.join('\n')}` }
  }
  finally {
    closeSync(output)
  }
}

function started(spec: FenceSpec): Ran & { timedOut: boolean } {
  const { command, args } = fenceInvocation(spec)
  const run = spawnSync(command, args, { encoding: 'utf8', timeout: ROW_MS / 2 })
  return { exit: run.status ?? -1, output: `${run.stdout}${run.stderr}`, timedOut: run.error !== undefined }
}

beforeEach(() => {
  root = realpathSync.native(mkdtempSync(path.join(tmpdir(), 'live-')))
  tree = path.join(root, 'tree')
  home = path.join(root, 'home')
  outside = path.join(root, 'outside')
  for (const folder of ['tree/node_modules/.pnpm', 'tree/s', 'home/client', 'outside'])
    mkdirSync(path.join(root, folder), { recursive: true })
  writeFileSync(path.join(tree, 'node_modules/.pnpm/kept'), 'kept')
  writeFileSync(path.join(home, 'secret'), 'a secret')
  writeFileSync(path.join(outside, 'kept'), 'kept')
})

afterEach(() => rmSync(root, { recursive: true, force: true }))

function expectRefused(ran: Ran): void {
  expect(ran.output).toMatch(REFUSED)
  expect([0, NOT_STARTED_EXIT]).not.toContain(ran.exit)
}

function expectOnlyShown(ran: Ran, folder: string, granted: readonly string[]): void {
  if (!ON_LINUX) {
    expectRefused(ran)
    return
  }
  const shown = granted.map(file => path.relative(folder, file).split(path.sep)[0]!)
  expect(ran.exit).toBe(0)
  expect(ran.output.split('\n').filter(name => name !== '' && !shown.includes(name))).toEqual([])
}

async function dialledFromInside(place: ListenOptions, targetOf: (address: AddressInfo | string | null) => string): Promise<Ran & { reached: number }> {
  let reached = 0
  const server = createServer((socket) => {
    reached += 1
    socket.destroy()
  })
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject)
    server.listen(place, resolve)
  })
  try {
    const ran = await fenced(process.execPath, '-e', DIALS, targetOf(server.address()))
    return { ...ran, reached }
  }
  finally {
    await new Promise(resolve => server.close(resolve))
  }
}

function sizeOf(file: string): number {
  return statSync(file, { throwIfNoEntry: false })?.size ?? 0
}

function onTheMachine(): void {
  it(`a write in the tree, beside the protected path and in the client home passes ${NEEDS}`, async () => {
    const files = [path.join(tree, 'inside'), path.join(tree, 'node_modules', 'other'), path.join(home, 'client', 'state')]
    expect(await fenced('/usr/bin/touch', ...files)).toEqual({ exit: 0, output: '' })
    expect(files.every(existsSync)).toBe(true)
  }, ROW_MS)

  it(`a write outside the tree is refused, from the client and from its child process ${NEEDS}`, async () => {
    const canary = path.join(outside, 'canary')
    expectRefused(await fenced('/usr/bin/touch', canary))
    expectRefused(await fenced('/bin/sh', '-c', '/bin/sh -c \'/usr/bin/touch "$0"\' "$0"; exit $?', canary))
    expect(existsSync(canary)).toBe(false)
  }, ROW_MS)

  it(`a protected file is not written, and no parent of it is renamed, the tree included ${NEEDS}`, async () => {
    const packages = path.join(tree, 'node_modules')
    expectRefused(await fenced('/usr/bin/touch', path.join(packages, '.pnpm', 'canary')))
    expectRefused(await fenced('/bin/mv', packages, path.join(tree, 'moved')))
    expectRefused(await fenced('/bin/mv', tree, path.join(home, 'client', 'moved')))
    expect(existsSync(path.join(packages, '.pnpm', 'kept'))).toBe(true)
  }, ROW_MS)

  it(`a protected link is not replaced, a broken one stops no start, and the cache beside them is written ${NEEDS}`, async () => {
    const packages = path.join(tree, 'node_modules')
    mkdirSync(path.join(packages, '.pnpm/pkg'))
    mkdirSync(path.join(packages, '.vite'))
    symlinkSync('.pnpm/pkg', path.join(packages, 'pkg'))
    symlinkSync('.pnpm/gone', path.join(packages, 'broken'))
    const run = async (command: string, ...args: string[]): Promise<Ran> => {
      const spec = specOf(command, args)
      const links = ['pkg', 'broken'].map(name => ({ path: path.join(packages, name), kind: 'folder' as const }))
      return fencedBy({ ...spec, policy: { ...spec.policy, protectedPaths: [...spec.policy.protectedPaths, ...links] } })
    }
    for (const name of ['pkg', 'broken'])
      expectRefused(await run('/bin/mv', path.join(packages, name), path.join(tree, 'moved')))
    expect(readlinkSync(path.join(packages, 'pkg'))).toBe('.pnpm/pkg')
    expect((await run('/usr/bin/touch', path.join(packages, '.vite/written'))).exit).toBe(0)
    expect(existsSync(path.join(packages, '.vite/written'))).toBe(true)
  }, ROW_MS)

  it(`a client installed as a link in the home starts ${NEEDS}`, async () => {
    const installed = path.join(home, 'lib/node_modules/cli/bin/cli.sh')
    mkdirSync(path.dirname(installed), { recursive: true })
    mkdirSync(path.join(home, 'bin'))
    writeFileSync(installed, '#!/bin/sh\necho started\n')
    chmodSync(installed, 0o755)
    const client = path.join(home, 'bin/cli')
    symlinkSync('../lib/node_modules/cli/bin/cli.sh', client)
    expect(await fencedBy({ ...specOf(client, []), tools: [client] })).toEqual({ exit: 0, output: 'started\n' })
  }, ROW_MS)

  it(`a client home that is a link in the home is written by the path the client knows ${NEEDS}`, async () => {
    mkdirSync(path.join(home, 'dotfiles/client'), { recursive: true })
    const linked = path.join(home, '.client')
    symlinkSync('dotfiles/client', linked)
    expect(await fencedBy({ ...specOf('/usr/bin/touch', [path.join(linked, 'written')]), clientHome: linked })).toEqual({ exit: 0, output: '' })
    expect(existsSync(path.join(home, 'dotfiles/client/written'))).toBe(true)
  }, ROW_MS)

  it(`a hard link opens neither a protected file, nor a file outside, nor a file of the home ${NEEDS}`, async () => {
    const link = path.join(tree, 'link')
    for (const file of [path.join(tree, 'node_modules', '.pnpm', 'kept'), path.join(outside, 'kept'), path.join(home, 'secret')]) {
      expectRefused(await fenced('/bin/ln', file, link))
      expect(existsSync(link), file).toBe(false)
    }
  }, ROW_MS)

  it(`a file of the home is neither read nor cloned, and the home lists nothing that was not granted ${NEEDS}`, async () => {
    const secret = path.join(home, 'secret')
    const copy = path.join(tree, 'copy')
    for (const ran of [await fenced('/bin/cat', secret), await fenced('/bin/cp', ...COPIES_AS, secret, copy)]) {
      expectRefused(ran)
      expect(ran.output).not.toContain('a secret')
    }
    expectOnlyShown(await fenced('/bin/ls', '-A', home), home, [path.join(home, 'client')])
    expect(existsSync(copy) ? readFileSync(copy, 'utf8') : '').toBe('')
  }, ROW_MS)

  it(`the home of the user lists nothing that was not granted through the starter as a process ${NEEDS}`, () => {
    const { homedir } = userInfo()
    expectOnlyShown(started(specOf('/bin/ls', ['-A', homedir])), homedir, [realpathSync.native(process.execPath), REPOSITORY, tree])
  }, ROW_MS)

  it(`a direct connection is refused, and the proxy refuses a host off the list ${NEEDS}`, async () => {
    const direct = await dialledFromInside({ port: 0, host: '127.0.0.1' }, address => String((address as AddressInfo).port))
    expect(direct).toEqual({ exit: 3, output: DIRECT_IS_REFUSED, reached: 0 })
    expect(await fenced(process.execPath, '-e', ASKS_THE_PROXY)).toEqual({ exit: 0, output: 'HTTP/1.1 403 Forbidden\n' })
  }, ROW_MS)

  it(`a listening socket of the machine that is off the list is not reached from inside ${NEEDS} [needs unix-socket]`, async () => {
    const socket = path.join(outside, 'm')
    const ran = await dialledFromInside({ path: socket }, () => socket)
    expectRefused(ran)
    expect(ran.reached).toBe(0)
  }, ROW_MS)

  it(`a socket opens in the listed folder and in no folder the fence keeps closed ${NEEDS}`, async () => {
    expect(await fenced(process.execPath, '-e', OPENS_A_SOCKET, path.join(tree, 's', 'a'))).toEqual({ exit: 0, output: 'connected\n' })
    expectRefused(await fenced(process.execPath, '-e', OPENS_A_SOCKET, path.join(ON_LINUX ? outside : tree, 'b')))
  }, ROW_MS)

  it(`git takes the name it was given and works in the tree ${NEEDS}`, async () => {
    const ran = await fenced('/bin/sh', '-c', '{ git init -q . && git config --global user.name; } 2>/dev/null')
    expect(ran).toEqual({ exit: 0, output: 'Fence\n' })
  }, ROW_MS)

  it(`the exit code of the client comes through, and what it left running ends with it ${NEEDS}`, () => {
    expect(started(specOf('/bin/sh', ['-c', 'sleep 300 & exit 7']))).toEqual({ exit: 7, output: '', timedOut: false })
  }, ROW_MS)

  it(`the time limit ends the whole group ${NEEDS}`, () => {
    const ran = started({ ...specOf('/bin/sh', ['-c', 'sleep 300 & sleep 300']), limitMs: 1000 })
    expect(ran).toEqual({ exit: TIME_LIMIT_EXIT, output: '[fence] the client ran past its limit of 1000 ms and its process group was ended\n', timedOut: false })
  }, ROW_MS)

  it(`a child in a session of its own is gone after the starter is killed ${NEEDS} [needs ps]`, async () => {
    const beats = path.join(tree, 'beats')
    const { command, args } = fenceInvocation(specOf(process.execPath, ['-e', A_CHILD_OF_ITS_OWN_SESSION_BEATS, beats]))
    const starter = spawn(command, args, { stdio: 'ignore' })
    try {
      await waitFor(() => sizeOf(beats) > 0, () => `the child to write ${beats}`, ROW_MS / 3)
      starter.kill(ENDS_THE_STARTER)
      let [size, quiet] = [-1, 0]
      await waitFor(() => {
        const now = sizeOf(beats)
        quiet = now === size ? quiet + 1 : 0
        size = now
        return quiet >= QUIET_LOOKS
      }, () => 'the child to be gone', ROW_MS / 3)
    }
    finally {
      starter.kill('SIGKILL')
    }
  }, ROW_MS)
}

function elsewhere(why: string): () => void {
  return () => {
    it('the starter refuses with its reason and starts no client', () => {
      const canary = path.join(tree, 'canary')
      const ran = started(specOf('/usr/bin/touch', [canary]))
      expect({ exit: ran.exit, canary: existsSync(canary) }).toEqual({ exit: NOT_STARTED_EXIT, canary: false })
      expect(ran.output).toContain(why)
    }, ROW_MS)
  }
}

const refusal = fenceBackendOf(process.platform) === null ? `this machine is ${process.platform}` : fenceRefusalOn(process.platform, process.env, REPOSITORY)

describe('the fence on a real machine', refusal === null ? onTheMachine : elsewhere(refusal))
