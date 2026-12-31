import type { AddressInfo, Server } from 'node:net'
import { spawn } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, realpathSync, rmSync } from 'node:fs'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import path from 'node:path'
import process from 'node:process'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { factoryAssets } from '../../../../tsup.config.js'

const RELAY = 'scripts/ports/fence/relay.mjs'
const RELAY_FILE = path.resolve(import.meta.dirname, '../../../ports/fence/relay.mjs')
const LOOPBACK = '127.0.0.1'
const ROW_MS = 30_000
const IMPORTED = /\b(?:from |import |import\(|require\()['"]([^'"]+)['"]/g
const ASKS_AND_ENDS = `const socket = require('node:net').connect(Number(process.argv[1]), '${LOOPBACK}')
socket.on('data', data => process.stdout.write(data))
socket.on('end', () => process.exit(5))
socket.on('error', (error) => { console.log(error.code); process.exit(3) })
socket.end('ping')`

let root = ''
let servers: Server[]

beforeEach(() => {
  root = realpathSync.native(mkdtempSync(path.join(tmpdir(), 'relay-')))
  servers = []
})

afterEach(async () => {
  await Promise.all(servers.map(async server => new Promise(resolve => server.close(resolve))))
  rmSync(root, { recursive: true, force: true })
})

async function listening(server: Server, place: { path: string } | { port: number, host: string }): Promise<Server> {
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject)
    server.listen(place, resolve)
  })
  servers.push(server)
  return server
}

async function takenPort(): Promise<number> {
  return ((await listening(createServer(), { port: 0, host: LOOPBACK })).address() as AddressInfo).port
}

async function freePort(): Promise<number> {
  const port = await takenPort()
  await new Promise(resolve => servers.pop()!.close(resolve))
  return port
}

async function relayed(port: number, socket: string, command: string, ...args: string[]): Promise<{ exit: number | null, output: string, errors: string }> {
  const relay = spawn(process.execPath, [RELAY_FILE, String(port), socket, command, ...args], { cwd: root, env: { PATH: process.env.PATH }, stdio: ['ignore', 'pipe', 'pipe'] })
  let [output, errors] = ['', '']
  relay.stdout.on('data', data => output += String(data))
  relay.stderr.on('data', data => errors += String(data))
  const exit = await new Promise<number | null>(resolve => relay.once('close', resolve))
  return { exit, output, errors }
}

describe('the relay inside the closed network', () => {
  it('carries a connection to the socket of the proxy and back, half-closed ends included [needs net-listen] [needs unix-socket]', async () => {
    const socket = path.join(root, 's')
    let asked = ''
    await listening(createServer({ allowHalfOpen: true }, (client) => {
      client.on('data', data => asked += String(data))
      client.on('end', () => client.end('pong'))
    }), { path: socket })
    const port = await freePort()
    expect(await relayed(port, socket, process.execPath, '-e', ASKS_AND_ENDS, String(port))).toEqual({ exit: 5, output: 'pong', errors: '' })
    expect(asked).toBe('ping')
  }, ROW_MS)

  it('ends with the exit code of the client, and with 128 and the signal that ended it [needs net-listen]', async () => {
    expect(await relayed(await freePort(), path.join(root, 's'), '/bin/sh', '-c', 'echo out; echo err >&2; exit 7')).toEqual({ exit: 7, output: 'out\n', errors: 'err\n' })
    expect(await relayed(await freePort(), path.join(root, 's'), '/bin/sh', '-c', 'kill -TERM $$')).toMatchObject({ exit: 143 })
  }, ROW_MS)

  it('starts no client when it cannot listen, and says when the client did not start [needs net-listen]', async () => {
    const canary = path.join(root, 'canary')
    expect(await relayed(await takenPort(), path.join(root, 's'), '/usr/bin/touch', canary)).toMatchObject({ exit: 125, errors: expect.stringContaining('[fence] no client was started: ') as unknown })
    expect(existsSync(canary)).toBe(false)
    expect(await relayed(await freePort(), path.join(root, 's'), path.join(root, 'absent'))).toMatchObject({ exit: 125, errors: expect.stringContaining('ENOENT') as unknown })
  }, ROW_MS)

  it('imports only modules of node and is carried by the build', () => {
    const imported = [...readFileSync(RELAY_FILE, 'utf8').matchAll(IMPORTED)].map(([, name]) => name!)
    expect(imported.length).toBeGreaterThan(0)
    expect(imported.filter(name => !name.startsWith('node:'))).toEqual([])
    expect(factoryAssets([])).toContain(RELAY)
  })
})
