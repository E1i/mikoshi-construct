import type { ShellOpening, ShellPort, TerminalServer } from '../../src/commands/board/server.js'
import { Buffer } from 'node:buffer'
import { mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs'
import { request } from 'node:http'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { startBoardTerminal } from '../../src/commands/board/index.js'
import { OWNER_TOKEN_FILE, SHELL_PATH, startTerminalServer, TERMINAL_HOST, TERMINAL_STATUS } from '../../src/commands/board/server.js'
import { inAWindowOrCardSession } from '../../src/program.js'

interface Reply { status: number, body: Record<string, unknown> }

const opened: TerminalServer[] = []
const directories: string[] = []

function ownerDirectory(): string {
  const directory = mkdtempSync(path.join(tmpdir(), 'board-terminal-'))
  directories.push(directory)
  return path.join(directory, '.construct-owner')
}

function countingShell(): ShellPort & { asked: () => number } {
  let asked = 0
  return {
    open: (): ShellOpening => {
      asked += 1
      return { status: 'opened', id: `shell-${asked}` }
    },
    asked: () => asked,
  }
}

async function started(shell: ShellPort, directory = ownerDirectory()): Promise<TerminalServer> {
  const server = await startTerminalServer({ ownerDirectory: directory, port: 0, shell, inSession: inAWindowOrCardSession })
  opened.push(server)
  return server
}

function tokenOf(server: TerminalServer): string {
  return readFileSync(server.tokenFile, 'utf8').trim()
}

function send(server: TerminalServer, method: string, route: string, headers: Record<string, string>): Promise<Reply> {
  const url = new URL(route, server.url)
  return new Promise((resolve, reject) => {
    const outgoing = request({ host: url.hostname, port: url.port, path: url.pathname, method, headers }, (incoming) => {
      const chunks: Buffer[] = []
      incoming.on('data', (chunk: Buffer) => chunks.push(chunk))
      incoming.on('end', () => resolve({ status: incoming.statusCode ?? 0, body: JSON.parse(Buffer.concat(chunks).toString('utf8')) as Record<string, unknown> }))
      incoming.on('error', reject)
    })
    outgoing.on('error', reject)
    outgoing.end()
  })
}

function asOwner(server: TerminalServer, extra: Record<string, string> = {}): Record<string, string> {
  return { authorization: `Bearer ${tokenOf(server)}`, ...extra }
}

afterEach(async () => {
  for (const server of opened.splice(0))
    await server.close()
  for (const directory of directories.splice(0))
    rmSync(directory, { recursive: true, force: true })
})

describe('the board terminal server', () => {
  it('listens on 127.0.0.1 only', async () => {
    const server = await started(countingShell())
    const url = new URL(server.url)
    expect(TERMINAL_HOST).toBe('127.0.0.1')
    expect(url.hostname).toBe(TERMINAL_HOST)
    expect(Number(url.port)).toBeGreaterThan(0)
  })

  it('answers 401 without the owner token and with a wrong one, and opens no shell', async () => {
    const shell = countingShell()
    const server = await started(shell)
    const token = tokenOf(server)
    const wrong = `${token.slice(0, -1)}${token.endsWith('0') ? '1' : '0'}`
    expect((await send(server, 'POST', SHELL_PATH, {})).status).toBe(TERMINAL_STATUS.unauthorized)
    expect((await send(server, 'POST', SHELL_PATH, { authorization: `Bearer ${wrong}` })).status).toBe(TERMINAL_STATUS.unauthorized)
    expect((await send(server, 'POST', SHELL_PATH, { authorization: `Bearer ${token}x` })).status).toBe(TERMINAL_STATUS.unauthorized)
    expect((await send(server, 'POST', SHELL_PATH, { authorization: token })).status).toBe(TERMINAL_STATUS.unauthorized)
    expect((await send(server, 'POST', SHELL_PATH, { authorization: 'Bearer ' })).status).toBe(TERMINAL_STATUS.unauthorized)
    expect(shell.asked()).toBe(0)
  })

  it('admits the owner token from the owner channel directory, written there for the owner alone and kept across starts', async () => {
    const directory = ownerDirectory()
    const shell = countingShell()
    const first = await started(shell, directory)
    expect(first.tokenFile).toBe(path.join(directory, OWNER_TOKEN_FILE))
    expect(statSync(first.tokenFile).mode & 0o777).toBe(0o600)
    expect(statSync(directory).mode & 0o777).toBe(0o700)
    expect(tokenOf(first)).toMatch(/^[0-9a-f]{64}$/)
    const reply = await send(first, 'POST', SHELL_PATH, asOwner(first))
    expect(reply).toEqual({ status: TERMINAL_STATUS.admitted, body: { shell: 'opened', id: 'shell-1' } })
    const token = tokenOf(first)
    const second = await started(countingShell(), directory)
    expect(tokenOf(second)).toBe(token)
  })

  it('refuses a request carrying a window or card session environment, even with the owner token', async () => {
    const shell = countingShell()
    const server = await started(shell)
    const sessions: Record<string, string>[] = [{ 'construct-card': '2664' }, { 'miko-window': '1' }, { 'miko-window': 'tab' }, { 'miko-loop-pid': '4242' }, { 'miko-exit-request': '/tmp/exit' }]
    for (const marks of sessions) {
      const reply = await send(server, 'POST', SHELL_PATH, asOwner(server, marks))
      expect(reply, JSON.stringify(marks)).toEqual({ status: TERMINAL_STATUS.forbidden, body: { refused: 'session' } })
    }
    expect((await send(server, 'POST', SHELL_PATH, { 'construct-card': '2664' })).status).toBe(TERMINAL_STATUS.forbidden)
    expect((await send(server, 'POST', SHELL_PATH, asOwner(server, { 'miko-window': '' }))).status).toBe(TERMINAL_STATUS.admitted)
    expect((await send(server, 'POST', SHELL_PATH, asOwner(server, { 'miko-window': 'other' }))).status).toBe(TERMINAL_STATUS.admitted)
    expect(shell.asked()).toBe(2)
  })

  it('starts nothing until a shell is asked for', async () => {
    const shell = countingShell()
    const server = await started(shell)
    expect(shell.asked()).toBe(0)
    expect((await send(server, 'GET', '/', asOwner(server))).status).toBe(TERMINAL_STATUS.notFound)
    expect((await send(server, 'GET', SHELL_PATH, asOwner(server))).status).toBe(TERMINAL_STATUS.methodNotAllowed)
    expect(shell.asked()).toBe(0)
    expect((await send(server, 'POST', SHELL_PATH, asOwner(server))).status).toBe(TERMINAL_STATUS.admitted)
    expect(shell.asked()).toBe(1)
  })

  it('the board wires a port that reports no shell until the pty lands', async () => {
    const server = await startBoardTerminal(ownerDirectory(), 0, inAWindowOrCardSession)
    opened.push(server)
    const reply = await send(server, 'POST', SHELL_PATH, asOwner(server))
    expect(reply).toEqual({ status: TERMINAL_STATUS.noShell, body: { shell: 'absent' } })
  })
})
