import type { IncomingMessage, RequestListener, Server } from 'node:http'
import type { AddressInfo, Socket } from 'node:net'
import type { Duplex } from 'node:stream'
import { createServer } from 'node:http'
import { connect } from 'node:net'

const LOOPBACK = '127.0.0.1'
const HTTPS_PORT = 443
const TARGET = /^([a-z0-9.-]+):(\d+)$/i
const PLAIN_PORT = '80'
const UNREADABLE_TARGET = 'a target that names no host and port'

export type Connect = (port: number, host: string) => Socket

export interface ProxySighting {
  at: string
  target: string
  verdict: 'allowed' | 'refused'
}

export type ProxyObserver = (sighting: ProxySighting) => void

export interface FenceProxy {
  port: number
  close: () => Promise<void>
}

export function allowedTarget(authority: string, hosts: readonly string[]): string | null {
  const [, name = '', port] = TARGET.exec(authority) ?? []
  const host = name.toLowerCase()
  return Number(port) === HTTPS_PORT && hosts.some(listed => listed.toLowerCase() === host) ? host : null
}

function connectTarget(authority: string): string {
  return TARGET.test(authority) ? authority.toLowerCase() : UNREADABLE_TARGET
}

function plainTarget(address: string): string {
  try {
    const { hostname, port } = new URL(address)
    return hostname === '' ? UNREADABLE_TARGET : `${hostname}:${port || PLAIN_PORT}`
  }
  catch {
    return UNREADABLE_TARGET
  }
}

function statusLine(status: string): string {
  return `HTTP/1.1 ${status}\r\n\r\n`
}

async function listening(server: Server, listen: (ready: () => void) => void): Promise<void> {
  return new Promise((resolve, reject) => {
    server.once('error', reject)
    listen(resolve)
  })
}

async function closed(server: Server): Promise<void> {
  return new Promise((resolve) => {
    server.close(() => resolve())
    server.closeAllConnections()
  })
}

export async function openProxy(hosts: readonly string[], connectTo: Connect = (port, host) => connect(port, host), observe: ProxyObserver = () => {}, socket?: string): Promise<FenceProxy> {
  const sighted = (target: string, verdict: ProxySighting['verdict']): void => observe({ at: new Date().toISOString(), target, verdict })
  const open = new Set<Duplex>()
  const track = (stream: Duplex): void => {
    open.add(stream)
    stream.once('close', () => open.delete(stream))
  }
  const refusePlain: RequestListener = (request, response) => {
    sighted(plainTarget(request.url ?? ''), 'refused')
    response.writeHead(403).end()
  }
  const tunnel = (request: IncomingMessage, client: Duplex, head: Uint8Array): void => {
    track(client)
    client.on('error', () => client.destroy())
    const host = allowedTarget(request.url ?? '', hosts)
    sighted(connectTarget(request.url ?? ''), host === null ? 'refused' : 'allowed')
    if (host === null) {
      client.end(statusLine('403 Forbidden'))
      return
    }
    const upstream = connectTo(HTTPS_PORT, host)
    track(upstream)
    let established = false
    upstream.once('connect', () => {
      established = true
      client.write(statusLine('200 Connection Established'))
      upstream.write(head)
      upstream.pipe(client).pipe(upstream)
    })
    upstream.on('error', () => established ? client.destroy() : client.end(statusLine('502 Bad Gateway')))
    client.once('close', () => upstream.destroy())
  }
  const serving = (): Server => createServer(refusePlain).on('connect', tunnel)
  const byPort = serving()
  const servers = [byPort]
  const close = async (): Promise<void> => {
    const ended = Promise.all(servers.map(closed))
    open.forEach(stream => stream.destroy())
    await ended
  }
  await listening(byPort, ready => byPort.listen(0, LOOPBACK, ready))
  if (socket !== undefined) {
    const bySocket = serving()
    try {
      await listening(bySocket, ready => bySocket.listen(socket, ready))
    }
    catch (error) {
      await close()
      throw error
    }
    servers.push(bySocket)
  }
  return { port: (byPort.address() as AddressInfo).port, close }
}
