import type { Fetcher, TerminalOpening, TerminalServer } from '../../src/commands/board/server.js'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { invokerOf } from '../../scripts/owner/channel.js'
import { BOARD_EXIT, exitOnceYielded } from '../../src/commands/board/index.js'
import { ALIVE_PATH, answersAsOwner, BEARER, inAWindowOrCardSession, NO_SHELL, olderVersion, openOwnerTerminal, OWNER_PORT_FILE, ownerTokenOf, PAGE_COOKIE, startTerminalServer, STOP_PATH } from '../../src/commands/board/server.js'
import { createUi } from '../../src/ui/console.js'
import { PLAIN_LORE } from '../../src/ui/lore/index.js'
import { resolveTheme } from '../../src/ui/theme.js'
import { VERSION } from '../../src/version.js'

const LIVE = '1.10.0'
const NEWER = '1.11.0'
const OLDER = '1.9.0'
const IN_SESSION = inAWindowOrCardSession(env => invokerOf(env, null))
const opened: TerminalServer[] = []
const roots: string[] = []

function ownerDirectory(): string {
  const root = mkdtempSync(path.join(tmpdir(), 'board-newest-'))
  roots.push(root)
  return path.join(root, '.construct-owner')
}

async function opening(directory: string, version: string, fetcher?: Fetcher): Promise<Exclude<TerminalOpening, { status: 'refused' }>> {
  const made = await openOwnerTerminal({}, { ownerDirectory: directory, shell: NO_SHELL, inSession: IN_SESSION, version }, fetcher)
  if (made.status === 'refused')
    throw new Error(made.refusal)
  if (made.status === 'started')
    opened.push(made.server)
  return made
}

async function live(directory: string, version?: string): Promise<TerminalServer> {
  const server = await startTerminalServer({ ownerDirectory: directory, port: 0, shell: NO_SHELL, inSession: IN_SESSION, version })
  opened.push(server)
  return server
}

function recordedPort(directory: string): string {
  return readFileSync(path.join(directory, OWNER_PORT_FILE), 'utf8').trim()
}

afterEach(async () => {
  await Promise.allSettled(opened.splice(0).map(server => server.close()))
  roots.splice(0).forEach(root => rmSync(root, { recursive: true, force: true }))
})

describe('the live board is the newest version on the machine', () => {
  it('a live server yields to a newer construct board, which starts itself and is the one the port file names', async () => {
    const directory = ownerDirectory()
    const old = await live(directory, LIVE)
    const next = await opening(directory, NEWER)
    expect(next.status).toBe('started')
    await old.yielded
    expect(await answersAsOwner(old.url, ownerTokenOf(directory))).toBe(false)
    expect(await answersAsOwner(next.server.url, ownerTokenOf(directory))).toBe(true)
    expect(recordedPort(directory)).toBe(new URL(next.server.url).port)
  })

  it('a live server does not yield to an older or an equal construct board, which opens it', async () => {
    const directory = ownerDirectory()
    const standing = await live(directory, LIVE)
    for (const version of [OLDER, LIVE]) {
      const next = await opening(directory, version)
      expect({ version, status: next.status, url: next.server.url }).toEqual({ version, status: 'running', url: standing.url })
      expect(await answersAsOwner(standing.url, ownerTokenOf(directory))).toBe(true)
    }
  })

  it('a live server that names no version is older: it is not asked to stop, and the port file names the new one', async () => {
    const directory = ownerDirectory()
    const old = await live(directory, LIVE)
    const asked: string[] = []
    const unversioned: Fetcher = async (url, init) => {
      asked.push(`${init.method} ${new URL(url).pathname}`)
      const { status } = await fetch(url, init)
      return { status, json: async () => ({ alive: true }) }
    }
    const next = await opening(directory, OLDER, unversioned)
    expect(next.status).toBe('started')
    expect(asked).toEqual([`GET ${ALIVE_PATH}`])
    expect(recordedPort(directory)).not.toBe(new URL(old.url).port)
  })

  it('an answer that is no JSON names no version', async () => {
    const directory = ownerDirectory()
    await live(directory, LIVE)
    const garbled: Fetcher = async () => ({ status: 200, json: async () => {
      throw new SyntaxError('not JSON')
    } })
    expect((await opening(directory, OLDER, garbled)).status).toBe('started')
  })

  it('starts beside an older server that does not answer the stop', async () => {
    const directory = ownerDirectory()
    await live(directory, LIVE)
    const deaf: Fetcher = async (url, init) => {
      if (init.method === 'POST')
        throw new Error('timed out')
      return fetch(url, init)
    }
    expect((await opening(directory, NEWER, deaf)).status).toBe('started')
  })

  it('names the version of the package it runs from', async () => {
    const directory = ownerDirectory()
    const server = await live(directory)
    const reply = await fetch(`${server.url}${ALIVE_PATH}`, { headers: { authorization: `${BEARER}${ownerTokenOf(directory)}` } })
    expect(await reply.json()).toEqual({ alive: true, version: VERSION })
  })

  it('orders versions by number, a preview before its release, and takes an unreadable one for older', () => {
    const older = [['1.9.0', '1.10.0'], ['1.10.0', '2.0.0'], ['1.10.0', '1.10.1'], ['1.10.0-next.2', '1.10.0'], ['1.10.0-next.2', '1.10.0-next.10'], [null, '0.0.1'], ['main', '0.0.1']] as const
    for (const [before, after] of older) {
      expect([before, after, olderVersion(before, after)]).toEqual([before, after, true])
      expect([after, before, olderVersion(after, before ?? '')]).toEqual([after, before, false])
    }
    expect(olderVersion('1.10.0', '1.10.0')).toBe(false)
    expect(olderVersion('1.10.0-next.2', '1.10.0-next.2')).toBe(false)
    expect(olderVersion('1.10.0+build.1', '1.10.0')).toBe(false)
    expect(olderVersion(null, 'main')).toBe(false)
  })
})

describe('the stop route of the board server', () => {
  it('stops only for the owner token outside a session', async () => {
    const directory = ownerDirectory()
    const server = await live(directory, LIVE)
    const token = ownerTokenOf(directory)
    const owner = { authorization: `${BEARER}${token}` }
    const refused: [Record<string, string>, number, string][] = [
      [{}, 401, 'POST'],
      [{ authorization: `${BEARER}wrong` }, 401, 'POST'],
      [{ cookie: `${PAGE_COOKIE}=${token}` }, 401, 'POST'],
      [{ ...owner, 'construct-card': '2967' }, 403, 'POST'],
      [{ ...owner, 'miko-window': '1' }, 403, 'POST'],
      [owner, 405, 'GET'],
    ]
    for (const [headers, status, method] of refused) {
      expect((await fetch(`${server.url}${STOP_PATH}`, { method, headers })).status).toBe(status)
      expect(await answersAsOwner(server.url, token)).toBe(true)
    }
    const stopped = await fetch(`${server.url}${STOP_PATH}`, { method: 'POST', headers: owner })
    expect([stopped.status, await stopped.json()]).toEqual([200, { stopping: true }])
    await server.yielded
    expect(await answersAsOwner(server.url, token)).toBe(false)
  })

  it('a server that yielded says so and exits 0, and one that only opened the running board exits nothing', async () => {
    const directory = ownerDirectory()
    const first = await opening(directory, LIVE)
    const lines: string[] = []
    const exits: number[] = []
    const ui = createUi(resolveTheme({ plain: true }), text => lines.push(text.trim()))
    await exitOnceYielded(ui, { status: 'running', server: first.server }, code => exits.push(code))
    await exitOnceYielded(ui, { status: 'refused', refusal: 'session' }, code => exits.push(code))
    expect([exits, lines]).toEqual([[], []])
    const exited = exitOnceYielded(ui, first, code => exits.push(code))
    await opening(directory, NEWER)
    await exited
    expect(exits).toEqual([BOARD_EXIT.yielded])
    expect(BOARD_EXIT.yielded).toBe(0)
    expect(lines).toEqual([PLAIN_LORE.boardTerminal.yielded])
  })
})
