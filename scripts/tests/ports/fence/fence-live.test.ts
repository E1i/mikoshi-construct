import type { AddressInfo } from 'node:net'
import type { FenceSpec } from '../../../ports/fence/fence-run.js'
import { spawnSync } from 'node:child_process'
import { closeSync, existsSync, mkdirSync, mkdtempSync, openSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:net'
import { homedir, tmpdir } from 'node:os'
import path from 'node:path'
import process from 'node:process'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { fenceInvocation, machineParts, NOT_STARTED_EXIT, runFence, TIME_LIMIT_EXIT } from '../../../ports/fence/fence-run.js'

const ROW_MS = 60_000
const REFUSED = /not permitted|EPERM|EACCES/i
const DIALS = `const socket = require('node:net').connect(Number(process.argv[1]), '127.0.0.1')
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
  const file = path.join(root, 'output')
  const output = openSync(file, 'w')
  const said: string[] = []
  try {
    const exit = await runFence(specOf(command, args), { ...machineParts(), home, output, say: line => said.push(line) })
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

function onTheMachine(): void {
  it('a write in the tree, beside the protected path and in the client home passes [needs sandbox-exec]', async () => {
    const files = [path.join(tree, 'inside'), path.join(tree, 'node_modules', 'other'), path.join(home, 'client', 'state')]
    expect(await fenced('/usr/bin/touch', ...files)).toEqual({ exit: 0, output: '' })
    expect(files.every(existsSync)).toBe(true)
  }, ROW_MS)

  it('a write outside the tree is refused, from the client and from its child process [needs sandbox-exec]', async () => {
    const canary = path.join(outside, 'canary')
    expectRefused(await fenced('/usr/bin/touch', canary))
    expectRefused(await fenced('/bin/sh', '-c', '/bin/sh -c \'/usr/bin/touch "$0"\' "$0"; exit $?', canary))
    expect(existsSync(canary)).toBe(false)
  }, ROW_MS)

  it('a protected file is not written, and no parent of it is renamed, the tree included [needs sandbox-exec]', async () => {
    const packages = path.join(tree, 'node_modules')
    expectRefused(await fenced('/usr/bin/touch', path.join(packages, '.pnpm', 'canary')))
    expectRefused(await fenced('/bin/mv', packages, path.join(tree, 'moved')))
    expectRefused(await fenced('/bin/mv', tree, path.join(home, 'client', 'moved')))
    expect(existsSync(path.join(packages, '.pnpm', 'kept'))).toBe(true)
  }, ROW_MS)

  it('a hard link opens neither a protected file, nor a file outside, nor a file of the home [needs sandbox-exec]', async () => {
    const link = path.join(tree, 'link')
    for (const file of [path.join(tree, 'node_modules', '.pnpm', 'kept'), path.join(outside, 'kept'), path.join(home, 'secret')]) {
      expectRefused(await fenced('/bin/ln', file, link))
      expect(existsSync(link), file).toBe(false)
    }
  }, ROW_MS)

  it('a file of the home is neither read nor cloned, and the home is not listed [needs sandbox-exec]', async () => {
    const secret = path.join(home, 'secret')
    const copy = path.join(tree, 'copy')
    for (const ran of [await fenced('/bin/cat', secret), await fenced('/bin/ls', home), await fenced('/bin/cp', '-c', secret, copy)]) {
      expectRefused(ran)
      expect(ran.output).not.toContain('a secret')
    }
    expect(existsSync(copy) ? readFileSync(copy, 'utf8') : '').toBe('')
  }, ROW_MS)

  it('the home of the user is not listed through the starter as a process [needs sandbox-exec]', () => {
    expectRefused(started(specOf('/bin/ls', [homedir()])))
  }, ROW_MS)

  it('a direct connection is refused, and the proxy refuses a host off the list [needs sandbox-exec]', async () => {
    let reached = 0
    const server = createServer((socket) => {
      reached += 1
      socket.destroy()
    })
    await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
    try {
      const direct = await fenced(process.execPath, '-e', DIALS, String((server.address() as AddressInfo).port))
      expect({ ...direct, reached }).toEqual({ exit: 3, output: 'EPERM\n', reached: 0 })
    }
    finally {
      await new Promise(resolve => server.close(resolve))
    }
    expect(await fenced(process.execPath, '-e', ASKS_THE_PROXY)).toEqual({ exit: 0, output: 'HTTP/1.1 403 Forbidden\n' })
  }, ROW_MS)

  it('a socket opens in the listed folder and nowhere else [needs sandbox-exec]', async () => {
    expect(await fenced(process.execPath, '-e', OPENS_A_SOCKET, path.join(tree, 's', 'a'))).toEqual({ exit: 0, output: 'connected\n' })
    expectRefused(await fenced(process.execPath, '-e', OPENS_A_SOCKET, path.join(tree, 'b')))
  }, ROW_MS)

  it('git takes the name it was given and works in the tree [needs sandbox-exec]', async () => {
    const ran = await fenced('/bin/sh', '-c', '{ git init -q . && git config --global user.name; } 2>/dev/null')
    expect(ran).toEqual({ exit: 0, output: 'Fence\n' })
  }, ROW_MS)

  it('the exit code of the client comes through, and what it left running ends with it [needs sandbox-exec]', () => {
    expect(started(specOf('/bin/sh', ['-c', 'sleep 300 & exit 7']))).toEqual({ exit: 7, output: '', timedOut: false })
  }, ROW_MS)

  it('the time limit ends the whole group [needs sandbox-exec]', () => {
    const ran = started({ ...specOf('/bin/sh', ['-c', 'sleep 300 & sleep 300']), limitMs: 1000 })
    expect(ran).toEqual({ exit: TIME_LIMIT_EXIT, output: '[fence] the client ran past its limit of 1000 ms and its process group was ended\n', timedOut: false })
  }, ROW_MS)
}

function elsewhere(): void {
  it('the starter refuses and starts no client', () => {
    const canary = path.join(tree, 'canary')
    const ran = started(specOf('/usr/bin/touch', [canary]))
    expect({ exit: ran.exit, canary: existsSync(canary) }).toEqual({ exit: NOT_STARTED_EXIT, canary: false })
    expect(ran.output).toContain(`this machine is ${process.platform}`)
  }, ROW_MS)
}

describe('the fence on a real machine', process.platform === 'darwin' ? onTheMachine : elsewhere)
