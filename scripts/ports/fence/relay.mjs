import { spawn } from 'node:child_process'
import { connect, createServer } from 'node:net'
import { constants } from 'node:os'
import process from 'node:process'

const LOOPBACK = '127.0.0.1'
const NOT_STARTED_EXIT = 125
const SIGNAL_EXIT_BASE = 128

const [port, proxySocket, command, ...args] = process.argv.slice(2)

function notStarted(error) {
  console.error(`[fence] no client was started: ${error.message}`)
  process.exit(NOT_STARTED_EXIT)
}

export function passToTheProxy(client) {
  const proxy = connect({ path: proxySocket, allowHalfOpen: true })
  client.on('error', () => proxy.destroy())
  proxy.on('error', () => client.destroy())
  client.pipe(proxy).pipe(client)
}

function startTheClient() {
  const client = spawn(command, args, { stdio: 'inherit' })
  client.once('error', notStarted)
  client.once('exit', (code, signal) => process.exit(code ?? SIGNAL_EXIT_BASE + (constants.signals[signal] ?? 0)))
}

const relay = createServer({ allowHalfOpen: true }, passToTheProxy)
relay.once('error', notStarted)
relay.listen(Number(port), LOOPBACK, startTheClient)
