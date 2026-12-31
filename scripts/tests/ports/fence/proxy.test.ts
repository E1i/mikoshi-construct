import type { AddressInfo, Server, Socket } from 'node:net'
import type { FenceProxy, ProxySighting } from '../../../ports/fence/proxy.js'
import { once } from 'node:events'
import { existsSync, mkdtempSync, rmSync } from 'node:fs'
import { connect, createServer } from 'node:net'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { allowedTarget, openProxy } from '../../../ports/fence/proxy.js'

const LISTED = 'api.example.com'
const LOOPBACK = '127.0.0.1'

let echo: Server
let proxy: FenceProxy
let dialled: string[]
let upstreamPort: number

beforeEach(async () => {
  dialled = []
  echo = createServer(socket => socket.pipe(socket))
  await new Promise<void>(resolve => echo.listen(0, LOOPBACK, resolve))
  upstreamPort = (echo.address() as AddressInfo).port
  proxy = await openProxy([LISTED], (port, host) => {
    dialled.push(`${host}:${port}`)
    return connect(upstreamPort, LOOPBACK)
  })
})

afterEach(async () => {
  await proxy.close()
  await new Promise(resolve => echo.close(resolve))
})

async function answerTo(request: string): Promise<{ client: Socket, answer: string }> {
  const client = connect(proxy.port, LOOPBACK)
  client.write(request)
  const [answer] = await once(client, 'data')
  return { client, answer: String(answer) }
}

describe('the proxy of the fence', () => {
  it.each([
    [`${LISTED}:443`, LISTED],
    ['API.Example.com:443', LISTED],
    [`${LISTED}:80`, null],
    [`${LISTED}:0443x`, null],
    [`${LISTED}.:443`, null],
    [`sub.${LISTED}:443`, null],
    [`${LISTED}.evil.test:443`, null],
    [`user@${LISTED}:443`, null],
    ['other.example.com:443', null],
    [LISTED, null],
    ['', null],
  ])('the target %s is read as %s', (authority, host) => {
    expect(allowedTarget(authority, [LISTED])).toBe(host)
  })

  it('tells its observer the time, the target and the verdict, and no header, path or body', async () => {
    const seen: ProxySighting[] = []
    const observed = await openProxy([LISTED], () => connect(upstreamPort, LOOPBACK), sighting => seen.push(sighting))
    try {
      for (const request of [
        `CONNECT ${LISTED}:443 HTTP/1.1\r\nProxy-Authorization: hidden\r\n\r\n`,
        'CONNECT Other.example.com:443 HTTP/1.1\r\n\r\n',
        'CONNECT user:hidden@other.example.com:443 HTTP/1.1\r\n\r\n',
        'POST http://user:hidden@plain.example.com/hidden?hidden=1 HTTP/1.1\r\nHost: plain.example.com\r\nX-Key: hidden\r\nContent-Length: 6\r\n\r\nhidden',
        'GET /hidden HTTP/1.1\r\nHost: plain.example.com\r\n\r\n',
      ]) {
        const client = connect(observed.port, LOOPBACK)
        client.write(request)
        await once(client, 'data')
        client.destroy()
      }
    }
    finally {
      await observed.close()
    }
    expect(seen.map(({ target, verdict }) => [target, verdict])).toEqual([
      [`${LISTED}:443`, 'allowed'],
      ['other.example.com:443', 'refused'],
      ['a target that names no host and port', 'refused'],
      ['plain.example.com:80', 'refused'],
      ['a target that names no host and port', 'refused'],
    ])
    expect(seen.map(sighting => Object.keys(sighting))).toEqual(seen.map(() => ['at', 'target', 'verdict']))
    expect(JSON.stringify(seen)).not.toContain('hidden')
  })

  it('an empty list allows nothing', () => {
    expect(allowedTarget(`${LISTED}:443`, [])).toBeNull()
  })

  it('carries the bytes of a listed host both ways', async () => {
    const { client, answer } = await answerTo(`CONNECT ${LISTED}:443 HTTP/1.1\r\n\r\n`)
    expect(answer).toBe('HTTP/1.1 200 Connection Established\r\n\r\n')
    client.write('ping')
    expect(String((await once(client, 'data'))[0])).toBe('ping')
    expect(dialled).toEqual([`${LISTED}:443`])
    client.destroy()
  })

  it.each([
    ['a host off the list', 'CONNECT other.example.com:443 HTTP/1.1\r\n\r\n'],
    ['a listed host on another port', `CONNECT ${LISTED}:22 HTTP/1.1\r\n\r\n`],
    ['a plain request to a listed host', `GET http://${LISTED}/ HTTP/1.1\r\nHost: ${LISTED}\r\n\r\n`],
  ])('refuses %s and dials nobody', async (_, request) => {
    const { client, answer } = await answerTo(request)
    expect(answer).toMatch(/^HTTP\/1\.1 403 /)
    expect(dialled).toEqual([])
    client.destroy()
  })

  it('answers 502 when the listed host does not answer', async () => {
    const dead = createServer()
    await new Promise<void>(resolve => dead.listen(0, LOOPBACK, resolve))
    upstreamPort = (dead.address() as AddressInfo).port
    await new Promise(resolve => dead.close(resolve))
    const { client, answer } = await answerTo(`CONNECT ${LISTED}:443 HTTP/1.1\r\n\r\n`)
    expect(answer).toMatch(/^HTTP\/1\.1 502 /)
    client.destroy()
  })

  it('serves the same list on a unix socket when it is given one, and closing it ends both [needs unix-socket]', async () => {
    const folder = mkdtempSync(path.join(tmpdir(), 'proxy-'))
    const socket = path.join(folder, 's')
    const both = await openProxy([LISTED], () => connect(upstreamPort, LOOPBACK), undefined, socket)
    try {
      for (const [target, answered] of [[`${LISTED}:443`, /^HTTP\/1\.1 200 /], ['other.example.com:443', /^HTTP\/1\.1 403 /]] as const) {
        for (const client of [connect(socket), connect(both.port, LOOPBACK)]) {
          client.write(`CONNECT ${target} HTTP/1.1\r\n\r\n`)
          expect(String((await once(client, 'data'))[0])).toMatch(answered)
          client.destroy()
        }
      }
    }
    finally {
      await both.close()
    }
    expect(existsSync(socket)).toBe(false)
    rmSync(folder, { recursive: true })
  })

  it('a socket it cannot listen on opens no proxy', async () => {
    await expect(openProxy([LISTED], undefined, undefined, path.join(tmpdir(), 'no-such-folder', 's'))).rejects.toThrow('listen')
  })

  it('closing it ends an open tunnel', async () => {
    const { client } = await answerTo(`CONNECT ${LISTED}:443 HTTP/1.1\r\n\r\n`)
    const closed = once(client, 'close')
    client.on('error', () => {})
    await proxy.close()
    await closed
    expect(client.destroyed).toBe(true)
  })
})
