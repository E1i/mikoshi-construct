import type { PtyModule } from '../../src/commands/board/pty.js'
import type { ShellOpening, ShellPort, TerminalServer } from '../../src/commands/board/server.js'
import { Buffer } from 'node:buffer'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { request } from 'node:http'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { WebSocket } from 'ws'
import { invokerOf } from '../../scripts/owner/channel.js'
import { OwnerShells } from '../../src/commands/board/pty.js'
import { admitsOwner, admitsOwnerSocket, ALIVE_MARK, answersAsOwner, BOARD_FILE, boardPageFiles, fitScriptFile, inAWindowOrCardSession, NO_SHELL, openOwnerTerminal, OWNER_PORT_FILE, OWNER_TOKEN_FILE, ownerTokenOf, PAGE_COOKIE, servesLiveBoard, SHELL_PATH, SHELL_SOCKET_PREFIX, shellIdOf, startTerminalServer, TERMINAL_HOST, TERMINAL_PROTOCOL, TERMINAL_STATUS, terminalRefusal, TOKEN_PARAMETER, XTERM_ROUTES, xtermScriptFile } from '../../src/commands/board/server.js'

const IN_SESSION = inAWindowOrCardSession(env => invokerOf(env, null))
const PING_MS = 40
const ABNORMAL_CLOSE = 1006
const ANSWERED_TICKS = 4

function fakePtys(): { module: PtyModule, spawned: { killed: boolean }[] } {
  const spawned: { killed: boolean }[] = []
  const module: PtyModule = {
    spawn: () => {
      const made = { killed: false }
      spawned.push(made)
      const none = { dispose: () => {} }
      return { onData: () => none, onExit: () => none, write: () => {}, resize: () => {}, kill: () => {
        made.killed = true
      } }
    },
  }
  return { module, spawned }
}

interface Reply { status: number, body: Record<string, unknown> }

const opened: TerminalServer[] = []
const directories: string[] = []

function ownerDirectory(): string {
  const directory = mkdtempSync(path.join(tmpdir(), 'board-terminal-'))
  directories.push(directory)
  return path.join(directory, '.construct-owner')
}

function countingShell(): ShellPort & { asked: () => number, attached: () => string[] } {
  let asked = 0
  const ids = new Set<string>()
  const attached: string[] = []
  return {
    open: async (): Promise<ShellOpening> => {
      await Promise.resolve()
      asked += 1
      ids.add(`shell-${asked}`)
      return { status: 'opened', id: `shell-${asked}` }
    },
    opened: id => ids.has(id),
    attach: (id, socket) => {
      attached.push(id)
      socket.send(`attached ${id}`)
    },
    asked: () => asked,
    attached: () => [...attached],
  }
}

function upgrade(server: TerminalServer, route: string, headers: Record<string, string>, protocols: string[] = []): Promise<number | string> {
  const url = new URL(route, server.url)
  return new Promise((resolve, reject) => {
    const socket = new WebSocket(`ws://${url.host}${url.pathname}`, protocols, { headers })
    socket.on('open', () => {
      if (protocols.length > 0 && socket.protocol !== TERMINAL_PROTOCOL)
        resolve(`chose ${socket.protocol}`)
    })
    socket.on('unexpected-response', (_request, incoming) => {
      resolve(incoming.statusCode ?? 0)
      socket.terminate()
    })
    socket.on('message', (data: Buffer) => {
      resolve(data.toString('utf8'))
      socket.close()
    })
    socket.on('error', reject)
  })
}

async function started(shell: ShellPort, directory = ownerDirectory(), page = boardPageFiles({ boardDirectory: directory, xtermScript: null })): Promise<TerminalServer> {
  const server = await startTerminalServer({ ownerDirectory: directory, port: 0, shell, inSession: IN_SESSION, page })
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

interface RawReply { status: number, headers: Record<string, unknown>, body: string }

function fetched(server: TerminalServer, method: string, route: string, headers: Record<string, string> = {}): Promise<RawReply> {
  const url = new URL(route, server.url)
  return new Promise((resolve, reject) => {
    const outgoing = request({ host: url.hostname, port: url.port, path: `${url.pathname}${url.search}`, method, headers }, (incoming) => {
      const chunks: Buffer[] = []
      incoming.on('data', (chunk: Buffer) => chunks.push(chunk))
      incoming.on('end', () => resolve({ status: incoming.statusCode ?? 0, headers: incoming.headers, body: Buffer.concat(chunks).toString('utf8') }))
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

  it('the port the board wires reports no shell until the pty lands', async () => {
    const server = await started(NO_SHELL)
    const reply = await send(server, 'POST', SHELL_PATH, asOwner(server))
    expect(reply).toEqual({ status: TERMINAL_STATUS.noShell, body: { shell: 'absent' } })
  })

  it('async shell port', async () => {
    const shell = countingShell()
    const server = await started(shell)
    expect(await send(server, 'POST', SHELL_PATH, asOwner(server))).toEqual({ status: TERMINAL_STATUS.admitted, body: { shell: 'opened', id: 'shell-1' } })
    const absent = await started(NO_SHELL)
    expect(await NO_SHELL.open()).toEqual({ status: 'absent' })
    expect(await send(absent, 'POST', SHELL_PATH, asOwner(absent))).toEqual({ status: TERMINAL_STATUS.noShell, body: { shell: 'absent' } })
    const failing = await started({ ...NO_SHELL, open: async () => Promise.reject(new Error('no pty')) })
    expect(await send(failing, 'POST', SHELL_PATH, asOwner(failing))).toEqual({ status: TERMINAL_STATUS.failed, body: { shell: 'failed', reason: 'no pty' } })
  })

  it('shell socket upgrade', async () => {
    const shell = countingShell()
    const server = await started(shell)
    await send(server, 'POST', SHELL_PATH, asOwner(server))
    const route = `${SHELL_SOCKET_PREFIX}shell-1`
    expect(await upgrade(server, route, asOwner(server, { 'construct-card': '2764' }))).toBe(TERMINAL_STATUS.forbidden)
    expect(await upgrade(server, route, asOwner(server, { 'miko-window': '1' }))).toBe(TERMINAL_STATUS.forbidden)
    expect(await upgrade(server, route, { 'construct-card': '2764' })).toBe(TERMINAL_STATUS.forbidden)
    expect(await upgrade(server, route, {})).toBe(TERMINAL_STATUS.unauthorized)
    expect(await upgrade(server, route, { authorization: 'Bearer wrong' })).toBe(TERMINAL_STATUS.unauthorized)
    expect(await upgrade(server, `${SHELL_SOCKET_PREFIX}wrong`, {})).toBe(TERMINAL_STATUS.unauthorized)
    for (const unknown of ['shell-2', 'shell-1/x', ''])
      expect(await upgrade(server, `${SHELL_SOCKET_PREFIX}${unknown}`, asOwner(server)), unknown).toBe(TERMINAL_STATUS.notFound)
    expect(await upgrade(server, SHELL_PATH, asOwner(server))).toBe(TERMINAL_STATUS.notFound)
    expect(shell.attached()).toEqual([])
    expect(await upgrade(server, route, asOwner(server))).toBe('attached shell-1')
    expect(shell.attached()).toEqual(['shell-1'])
    expect(await upgrade(await started(NO_SHELL), route, asOwner(server))).toBe(TERMINAL_STATUS.unauthorized)
  })

  it('admits a socket by the owner token carried as a subprotocol beside the terminal protocol, answers with the terminal protocol alone and never echoes the token', async () => {
    const shell = countingShell()
    const server = await started(shell)
    await send(server, 'POST', SHELL_PATH, asOwner(server))
    const route = `${SHELL_SOCKET_PREFIX}shell-1`
    expect(await upgrade(server, route, {}, [TERMINAL_PROTOCOL, 'wrong'])).toBe(TERMINAL_STATUS.unauthorized)
    expect(await upgrade(server, route, {}, [tokenOf(server)])).toBe(TERMINAL_STATUS.unauthorized)
    expect(await upgrade(server, route, { 'construct-card': '2665' }, [TERMINAL_PROTOCOL, tokenOf(server)])).toBe(TERMINAL_STATUS.forbidden)
    expect(shell.attached()).toEqual([])
    expect(await upgrade(server, route, {}, [TERMINAL_PROTOCOL, tokenOf(server)])).toBe('attached shell-1')
    expect(admitsOwner({ 'sec-websocket-protocol': `${TERMINAL_PROTOCOL}, ${tokenOf(server)}` }, tokenOf(server))).toBe(false)
    expect(admitsOwnerSocket({ 'sec-websocket-protocol': `${TERMINAL_PROTOCOL}, ${tokenOf(server)}` }, tokenOf(server))).toBe(true)
    expect(admitsOwnerSocket({ 'sec-websocket-protocol': `${TERMINAL_PROTOCOL}, ` }, '')).toBe(false)
    const posted = await fetched(server, 'POST', SHELL_PATH, { 'sec-websocket-protocol': `${TERMINAL_PROTOCOL}, ${tokenOf(server)}` })
    expect(posted.status).toBe(TERMINAL_STATUS.unauthorized)
  })

  it('serves the board page files and the xterm assets same-origin only to the owner token, from the address once and then from its HttpOnly SameSite=Strict cookie, still refuses a session, and opens no CORS on any answer', async () => {
    const directory = ownerDirectory()
    mkdirSync(directory, { recursive: true })
    writeFileSync(path.join(directory, BOARD_FILE), '<html>board</html>')
    writeFileSync(path.join(directory, 'board-data.js'), 'window.BOARD = {}')
    writeFileSync(path.join(directory, 'bus.db'), 'secret')
    const shell = countingShell()
    const server = await started(shell, directory, boardPageFiles({ boardDirectory: directory, xtermScript: xtermScriptFile() }))
    const token = tokenOf(server)
    expect(server.pageUrl).toBe(`${server.url}/${BOARD_FILE}?${TOKEN_PARAMETER}=${token}`)
    for (const route of [`/${BOARD_FILE}`, '/', '/board-data.js', XTERM_ROUTES.script, XTERM_ROUTES.style, `/${BOARD_FILE}?${TOKEN_PARAMETER}=x`, `/${BOARD_FILE}?${TOKEN_PARAMETER}=`])
      expect((await fetched(server, 'GET', route)).status, route).toBe(TERMINAL_STATUS.unauthorized)
    for (const cookie of [`${PAGE_COOKIE}=x`, `${PAGE_COOKIE}=`, `other=${token}`])
      expect((await fetched(server, 'GET', '/board-data.js', { cookie })).status, cookie).toBe(TERMINAL_STATUS.unauthorized)
    expect((await fetched(server, 'GET', '/board-data.js', asOwner(server))).status).toBe(TERMINAL_STATUS.notFound)
    const page = await fetched(server, 'GET', `/${BOARD_FILE}?${TOKEN_PARAMETER}=${token}`)
    expect(page).toMatchObject({ status: TERMINAL_STATUS.admitted, body: '<html>board</html>' })
    expect(page.headers['content-type']).toBe('text/html; charset=utf-8')
    expect(page.headers['set-cookie']).toEqual([`${PAGE_COOKIE}=${token}; HttpOnly; SameSite=Strict; Path=/`])
    const owner = { cookie: `theme=dark; ${PAGE_COOKIE}=${token}` }
    const reloaded = await fetched(server, 'GET', '/', owner)
    expect(reloaded.body).toBe('<html>board</html>')
    expect(reloaded.headers['set-cookie']).toBeUndefined()
    expect((await fetched(server, 'GET', '/board-data.js', owner)).headers['content-type']).toBe('text/javascript; charset=utf-8')
    expect((await fetched(server, 'GET', XTERM_ROUTES.script, owner)).body).toContain('Terminal')
    expect((await fetched(server, 'GET', XTERM_ROUTES.style, owner)).headers['content-type']).toBe('text/css; charset=utf-8')
    for (const route of ['/bus.db', '/board-missing.js', '/board.css', '/%2e%2e/%2e%2e/etc/board.html', '/..%2fbus.db', '/board-..%2fbus.js', '/x/board.html', OWNER_TOKEN_FILE, `/${OWNER_TOKEN_FILE}`])
      expect((await fetched(server, 'GET', route, owner)).status, route).toBe(TERMINAL_STATUS.unauthorized)
    expect((await fetched(server, 'POST', `/${BOARD_FILE}`, owner)).status).toBe(TERMINAL_STATUS.unauthorized)
    expect((await fetched(server, 'POST', SHELL_PATH, owner)).status).toBe(TERMINAL_STATUS.unauthorized)
    expect((await fetched(server, 'GET', `/${BOARD_FILE}`, { ...owner, 'construct-card': '2665' })).status).toBe(TERMINAL_STATUS.forbidden)
    for (const site of ['same-origin', 'none'])
      expect((await fetched(server, 'GET', '/board-data.js', { ...owner, 'sec-fetch-site': site })).status, site).toBe(TERMINAL_STATUS.admitted)
    for (const site of ['cross-site', 'same-site'])
      expect((await fetched(server, 'GET', '/board-data.js', { ...owner, 'sec-fetch-site': site })).status, site).toBe(TERMINAL_STATUS.unauthorized)
    for (const host of ['rebound.example', `rebound.example:${new URL(server.url).port}`, 'localhost', `127.0.0.1:${Number(new URL(server.url).port) + 1}`])
      expect((await fetched(server, 'GET', `/${BOARD_FILE}?${TOKEN_PARAMETER}=${token}`, { ...owner, host })).status, host).toBe(TERMINAL_STATUS.unauthorized)
    const answers = [page, await fetched(server, 'OPTIONS', SHELL_PATH, { 'origin': 'https://elsewhere.example', 'access-control-request-method': 'POST' }), await fetched(server, 'POST', SHELL_PATH, asOwner(server, { origin: 'https://elsewhere.example' }))]
    for (const reply of answers)
      expect(Object.keys(reply.headers).filter(name => name.startsWith('access-control-'))).toEqual([])
    expect(shell.asked()).toBe(1)
  })

  it('the server serves the xterm fit addon beside xterm', async () => {
    const directory = ownerDirectory()
    const server = await started(countingShell(), directory, boardPageFiles({ boardDirectory: directory, xtermScript: xtermScriptFile(), fitScript: fitScriptFile() }))
    const owner = { cookie: `${PAGE_COOKIE}=${tokenOf(server)}` }
    expect(fitScriptFile()).not.toBeNull()
    const fit = await fetched(server, 'GET', XTERM_ROUTES.fit, owner)
    expect(fit.status).toBe(TERMINAL_STATUS.admitted)
    expect(fit.headers['content-type']).toBe('text/javascript; charset=utf-8')
    expect(fit.body).toContain('FitAddon')
    expect((await fetched(server, 'GET', XTERM_ROUTES.fit)).status).toBe(TERMINAL_STATUS.unauthorized)
    expect(boardPageFiles({ boardDirectory: directory, xtermScript: xtermScriptFile(), fitScript: null })(XTERM_ROUTES.fit)).toBeNull()
    expect(boardPageFiles({ boardDirectory: directory, xtermScript: null, fitScript: fitScriptFile() })(XTERM_ROUTES.fit)).toBeNull()
  })

  it('a socket that stops answering pings is closed within seconds', async () => {
    const { module, spawned } = fakePtys()
    const shells = new OwnerShells({ folder: tmpdir(), platform: 'linux', env: {} }, async () => module, () => 'shell-1')
    const directory = ownerDirectory()
    const server = await startTerminalServer({ ownerDirectory: directory, port: 0, shell: shells, inSession: IN_SESSION, pingEveryMs: PING_MS })
    opened.push(server)
    await send(server, 'POST', SHELL_PATH, asOwner(server))
    const url = new URL(`${SHELL_SOCKET_PREFIX}shell-1`, server.url)
    const silent = new WebSocket(`ws://${url.host}${url.pathname}`, [TERMINAL_PROTOCOL, tokenOf(server)], { autoPong: false })
    const heard: string[] = []
    silent.on('message', (data: Buffer) => heard.push(data.toString('utf8')))
    const began = Date.now()
    const closed = await new Promise<number>(resolve => silent.on('close', resolve))
    expect(Date.now() - began).toBeLessThan(PING_MS * 10)
    expect(closed).toBe(ABNORMAL_CLOSE)
    expect(heard).toContain(ALIVE_MARK)
    expect(spawned[0]!.killed).toBe(false)
    expect(shells.opened('shell-1')).toBe(true)
    const answering = new WebSocket(`ws://${url.host}${url.pathname}`, [TERMINAL_PROTOCOL, tokenOf(server)])
    const marks = await new Promise<number>((resolve) => {
      let count = 0
      answering.on('message', (data: Buffer) => {
        count += data.toString('utf8') === ALIVE_MARK ? 1 : 0
        if (count === ANSWERED_TICKS)
          resolve(count)
      })
    })
    expect(marks).toBe(ANSWERED_TICKS)
    expect(answering.readyState).toBe(WebSocket.OPEN)
    answering.close()
  })

  it('serves no xterm route when the package cannot be resolved', () => {
    const page = boardPageFiles({ boardDirectory: ownerDirectory(), xtermScript: null })
    expect(page(XTERM_ROUTES.script)).toBeNull()
    expect(xtermScriptFile(() => {
      throw new Error('absent')
    })).toBeNull()
  })

  it('takes the shell id from the socket path alone', () => {
    expect(shellIdOf('/shell/abc')).toBe('abc')
    for (const url of [undefined, '/shell', '/shell/', '/shell/a/b', '/shells/a', '/x/shell/a'])
      expect(shellIdOf(url), String(url)).toBeNull()
  })

  it('starts against an owner directory that already exists with a looser token file, sets the file back to 0600 and keeps its token', async () => {
    const directory = ownerDirectory()
    mkdirSync(directory, { recursive: true, mode: 0o755 })
    const file = path.join(directory, OWNER_TOKEN_FILE)
    writeFileSync(file, 'a'.repeat(64), { mode: 0o644 })
    const server = await started(countingShell(), directory)
    expect(statSync(file).mode & 0o777).toBe(0o600)
    expect(statSync(directory).mode & 0o777).toBe(0o755)
    expect((await send(server, 'POST', SHELL_PATH, { authorization: `Bearer ${'a'.repeat(64)}` })).status).toBe(TERMINAL_STATUS.admitted)
  })

  it('admits nobody on an empty token file, not even a bearer with nothing after it', async () => {
    const directory = ownerDirectory()
    mkdirSync(directory, { recursive: true })
    writeFileSync(path.join(directory, OWNER_TOKEN_FILE), '\n')
    const shell = countingShell()
    const server = await started(shell, directory)
    expect((await send(server, 'POST', SHELL_PATH, { authorization: 'Bearer ' })).status).toBe(TERMINAL_STATUS.unauthorized)
    expect((await send(server, 'POST', SHELL_PATH, { authorization: 'Bearer' })).status).toBe(TERMINAL_STATUS.unauthorized)
    expect(shell.asked()).toBe(0)
    expect(admitsOwner({ authorization: 'Bearer ' }, '')).toBe(false)
    expect(admitsOwner({ authorization: 'Bearer x' }, 'x')).toBe(true)
  })
})

describe('starting the board terminal', () => {
  const STALE_HOURS = 4
  const BARE = { json: false, every: undefined, prs: undefined, geek: false, all: false, stale: String(STALE_HOURS) }

  it('refuses to start in a window or card session and starts no server', async () => {
    for (const env of [{ CONSTRUCT_CARD: '2664' }, { MIKO_WINDOW: '1' }, { MIKO_WINDOW: 'tab' }, { MIKO_LOOP_PID: '4242' }]) {
      const directory = ownerDirectory()
      const opening = await openOwnerTerminal(env, { ownerDirectory: directory, shell: NO_SHELL, inSession: IN_SESSION })
      expect(opening, JSON.stringify(env)).toEqual({ status: 'refused', refusal: 'session' })
      expect(existsSync(directory)).toBe(false)
      expect(terminalRefusal(env, IN_SESSION)).toBe('session')
    }
    expect(terminalRefusal({}, IN_SESSION)).toBeNull()
  })

  it('starts in the owner shell on a port the system chooses, and records that port beside the token, owner-only', async () => {
    const directory = ownerDirectory()
    const opening = await openOwnerTerminal({}, { ownerDirectory: directory, shell: NO_SHELL, inSession: IN_SESSION })
    expect(opening.status).toBe('started')
    if (opening.status !== 'started')
      return
    opened.push(opening.server)
    const portFile = path.join(directory, OWNER_PORT_FILE)
    expect(`${TERMINAL_HOST}:${readFileSync(portFile, 'utf8').trim()}`).toBe(new URL(opening.server.url).host)
    expect(statSync(portFile).mode & 0o777).toBe(0o600)
    expect(await answersAsOwner(opening.server.url, ownerTokenOf(directory))).toBe(true)
    expect(await answersAsOwner(opening.server.url, 'another token')).toBe(false)
  })

  it('hands back the server that already answers to the owner token instead of starting a second one, and starts anew when the recorded port is dead', async () => {
    const directory = ownerDirectory()
    const first = await openOwnerTerminal({}, { ownerDirectory: directory, shell: NO_SHELL, inSession: IN_SESSION })
    if (first.status !== 'started')
      throw new Error(first.status)
    const again = await openOwnerTerminal({}, { ownerDirectory: directory, shell: NO_SHELL, inSession: IN_SESSION })
    expect(again).toEqual({ status: 'running', server: { url: first.server.url, pageUrl: first.server.pageUrl, tokenFile: first.server.tokenFile } })
    await first.server.close()
    const after = await openOwnerTerminal({}, { ownerDirectory: directory, shell: NO_SHELL, inSession: IN_SESSION })
    expect(after.status).toBe('started')
    if (after.status === 'started')
      opened.push(after.server)
  })

  it('serves the live board for a bare construct board outside a session, and draws the board for any flag or inside a session', () => {
    expect(servesLiveBoard(BARE, false, STALE_HOURS)).toBe(true)
    expect(servesLiveBoard(BARE, true, STALE_HOURS)).toBe(false)
    for (const flag of [{ json: true }, { every: '5' }, { prs: 'prs.json' }, { geek: true }, { all: true }, { stale: '2' }])
      expect(servesLiveBoard({ ...BARE, ...flag }, false, STALE_HOURS), JSON.stringify(flag)).toBe(false)
  })
})
