import type { IncomingHttpHeaders, IncomingMessage, Server, ServerResponse } from 'node:http'
import type { AddressInfo, Socket } from 'node:net'
import type { WebSocket } from 'ws'
import { Buffer } from 'node:buffer'
import { randomBytes, timingSafeEqual } from 'node:crypto'
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { createServer, STATUS_CODES } from 'node:http'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { WebSocketServer } from 'ws'
import { busIdOf, busIdRefused, busPathOfId, machineBusPath, recordBusFolder } from '../../../scripts/core/layout/bus-path.js'
import { VERSION } from '../../version.js'

export const TERMINAL_HOST = '127.0.0.1'
export const OWNER_TOKEN_FILE = 'board-terminal.token'
export const SHELL_PATH = '/shell'
export const DROP_PATH = '/drop'
export const SHELL_SOCKET_PREFIX = `${SHELL_PATH}/`
export const BEARER = 'Bearer '
export const TERMINAL_PROTOCOL = 'construct-terminal'
export const TOKEN_PARAMETER = 'token'
export const BOARD_FILE = 'board.html'
export const XTERM_ROUTES = { script: '/xterm/xterm.js', style: '/xterm/xterm.css', fit: '/xterm/addon-fit.js', fontLatin: '/xterm/martian-mono-latin-400-normal.woff2', fontCyrillic: '/xterm/martian-mono-cyrillic-400-normal.woff2' }
export const ALIVE_MARK = '\u0000alive'
export const SHELL_EXIT_CODE = 4000
export const SHELL_TAKEN_CODE = 4001
export const PING_EVERY_MS = 5_000
export const ALIVE_PATH = '/alive'
export const STOP_PATH = '/stop'
export const OWNER_PORT_FILE = 'board-terminal.port'
export const ANY_PORT = 0

const TOKEN_BYTES = 32
const OWNER_ONLY_FILE = 0o600
const OWNER_ONLY_DIRECTORY = 0o700
const ALIVE_WAIT_MS = 1_000
const DROP_BODY_LIMIT = 16_384

export const TERMINAL_STATUS = { admitted: 200, badRequest: 400, unauthorized: 401, forbidden: 403, notFound: 404, methodNotAllowed: 405, conflict: 409, failed: 500, noShell: 501, noDrop: 501 }

export type CardDropping = { status: 'absent' } | { status: 'dropped' | 'asked', request: number } | { status: 'refused', reason: string }

export interface CardDropPort {
  drop: (repo: string | null, card: number, reason: string) => Promise<CardDropping>
}

export const NO_CARD_DROP: CardDropPort = { drop: async () => ({ status: 'absent' }) }

export type ShellOpening = { status: 'absent' } | { status: 'opened', id: string, kept?: boolean }

export interface ShellPort {
  open: (repo?: string | null) => Promise<ShellOpening>
  opened: (id: string) => boolean
  attach: (id: string, socket: WebSocket) => void
}

export const NO_SHELL: ShellPort = {
  open: async () => ({ status: 'absent' }),
  opened: () => false,
  attach: () => {},
}

export type SessionMarks = (env: NodeJS.ProcessEnv) => boolean

export interface SessionInvoker {
  card: string | null
  window: string | null
}

export function inAWindowOrCardSession(invokerOf: (env: NodeJS.ProcessEnv) => SessionInvoker): SessionMarks {
  return (env) => {
    const invoker = invokerOf(env)
    return invoker.card !== null || invoker.window !== null
  }
}

export interface ServedFile {
  type: string
  body: string | Buffer
}

export type PageFiles = (pathname: string) => ServedFile | null

export const NO_PAGE: PageFiles = () => null

export const REPO_PARAMETER = 'repo'

export interface BoardRoutes {
  current: string | null
  refused: (repo: string) => boolean
  pageOf: (repo: string | null) => PageFiles
}

export function oneBoard(page: PageFiles = NO_PAGE): BoardRoutes {
  return { current: null, refused: () => false, pageOf: () => page }
}

export interface TerminalServerOptions {
  ownerDirectory: string
  port: number
  shell: ShellPort
  inSession: SessionMarks
  page?: PageFiles
  routes?: BoardRoutes
  drops?: CardDropPort
  pingEveryMs?: number
  version?: string
}

export interface ServerAddress {
  url: string
  pageUrl: string
  tokenFile: string
}

export interface TerminalServer extends ServerAddress {
  yielded: Promise<void>
  close: () => Promise<void>
}

function headerValue(headers: IncomingHttpHeaders, name: string): string | undefined {
  const value = headers[name]
  return Array.isArray(value) ? value[0] : value
}

export function environmentOfHeaders(headers: IncomingHttpHeaders): NodeJS.ProcessEnv {
  return Object.fromEntries(Object.keys(headers).map(name => [name.toUpperCase().replaceAll('-', '_'), headerValue(headers, name)]))
}

export function ownerTokenOf(ownerDirectory: string): string {
  const file = path.join(ownerDirectory, OWNER_TOKEN_FILE)
  mkdirSync(ownerDirectory, { recursive: true, mode: OWNER_ONLY_DIRECTORY })
  try {
    writeFileSync(file, `${randomBytes(TOKEN_BYTES).toString('hex')}\n`, { flag: 'wx', mode: OWNER_ONLY_FILE })
  }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'EEXIST')
      throw error
  }
  chmodSync(file, OWNER_ONLY_FILE)
  return readFileSync(file, 'utf8').trim()
}

function sameToken(offered: string, token: string): boolean {
  const left = Buffer.from(offered)
  const right = Buffer.from(token)
  return token !== '' && left.length === right.length && timingSafeEqual(left, right)
}

export function admitsOwner(headers: IncomingHttpHeaders, token: string): boolean {
  const authorization = headerValue(headers, 'authorization') ?? ''
  return authorization.startsWith(BEARER) && sameToken(authorization.slice(BEARER.length), token)
}

export function offeredProtocols(headers: IncomingHttpHeaders): string[] {
  return (headerValue(headers, 'sec-websocket-protocol') ?? '').split(',').map(protocol => protocol.trim()).filter(protocol => protocol !== '')
}

export function admitsOwnerSocket(headers: IncomingHttpHeaders, token: string): boolean {
  const offered = offeredProtocols(headers)
  const carried = offered.includes(TERMINAL_PROTOCOL) && offered.some(protocol => protocol !== TERMINAL_PROTOCOL && sameToken(protocol, token))
  return carried || admitsOwner(headers, token)
}

export function chosenProtocol(offered: ReadonlySet<string>): string | false {
  return offered.has(TERMINAL_PROTOCOL) ? TERMINAL_PROTOCOL : false
}

function answer(response: ServerResponse, status: number, body: Record<string, unknown>): void {
  response.writeHead(status, { 'content-type': 'application/json', 'cache-control': 'no-store' })
  response.end(`${JSON.stringify(body)}\n`)
}

function shellAnswer(response: ServerResponse, opening: ShellOpening): void {
  if (opening.status === 'absent')
    return answer(response, TERMINAL_STATUS.noShell, { shell: 'absent' })
  answer(response, TERMINAL_STATUS.admitted, { shell: 'opened', id: opening.id, ...(opening.kept === true ? { folder: 'kept' } : {}) })
}

function repoOfAddress(address: string | undefined): string | null {
  if (address === undefined)
    return null
  try {
    return new URL(address, `http://${TERMINAL_HOST}`).searchParams.get(REPO_PARAMETER)
  }
  catch {
    return null
  }
}

export function requestedRepo(request: Pick<IncomingMessage, 'headers' | 'url'>): string | null {
  return repoOfAddress(request.url) ?? repoOfAddress(headerValue(request.headers, 'referer'))
}

export interface TerminalRefused { status: number, refused: string }

type Admits = (headers: IncomingHttpHeaders, token: string) => boolean

const SESSION_REFUSAL: TerminalRefused = { status: TERMINAL_STATUS.forbidden, refused: 'session' }

export function callerRefusal(headers: IncomingHttpHeaders, token: string, inSession: SessionMarks, admits: Admits = admitsOwner): TerminalRefused | null {
  if (inSession(environmentOfHeaders(headers)))
    return SESSION_REFUSAL
  if (!admits(headers, token))
    return { status: TERMINAL_STATUS.unauthorized, refused: 'token' }
  return null
}

export function pathnameOf(url: string | undefined): string {
  return new URL(url ?? '/', `http://${TERMINAL_HOST}`).pathname
}

const PAGE_FETCH_SITES = new Set(['same-origin', 'none'])

export function sameOriginPageRequest(headers: IncomingHttpHeaders, localPort: number | undefined): boolean {
  const site = headerValue(headers, 'sec-fetch-site')
  return headerValue(headers, 'host') === `${TERMINAL_HOST}:${localPort}` && (site === undefined || PAGE_FETCH_SITES.has(site))
}

export const PAGE_COOKIE = 'construct-board-terminal'

export function cookieOf(headers: IncomingHttpHeaders, name: string): string | null {
  const pairs = (headerValue(headers, 'cookie') ?? '').split(';').map(pair => pair.trim().split('='))
  const found = pairs.find(([key]) => key === name)
  return found === undefined ? null : found.slice(1).join('=')
}

export type PageAdmission = 'refused' | 'cookie' | 'address'

export function pageAdmission(request: Pick<IncomingMessage, 'headers' | 'url'>, localPort: number | undefined, token: string): PageAdmission {
  if (!sameOriginPageRequest(request.headers, localPort))
    return 'refused'
  if (sameToken(cookieOf(request.headers, PAGE_COOKIE) ?? '', token))
    return 'cookie'
  const offered = new URL(request.url ?? '/', `http://${TERMINAL_HOST}`).searchParams.get(TOKEN_PARAMETER)
  return sameToken(offered ?? '', token) ? 'address' : 'refused'
}

function pageCookie(token: string): string {
  return `${PAGE_COOKIE}=${token}; HttpOnly; SameSite=Strict; Path=/`
}

function serve(response: ServerResponse, file: ServedFile, cookie: string | null): void {
  response.writeHead(TERMINAL_STATUS.admitted, { 'content-type': file.type, 'cache-control': 'no-store', ...(cookie === null ? {} : { 'set-cookie': cookie }) })
  response.end(file.body)
}

export interface ServerStanding {
  version: string
  stop: () => void
}

function stopAnswer(request: IncomingMessage, response: ServerResponse, stop: () => void): void {
  if (request.method !== 'POST')
    return answer(response, TERMINAL_STATUS.methodNotAllowed, { refused: 'method' })
  response.once('close', stop)
  response.setHeader('connection', 'close')
  answer(response, TERMINAL_STATUS.admitted, { stopping: true })
}

function bodyOf(request: IncomingMessage): Promise<string | null> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = []
    let size = 0
    request.on('data', (chunk: Buffer) => {
      size += chunk.length
      if (size <= DROP_BODY_LIMIT)
        chunks.push(chunk)
    })
    request.on('end', () => resolve(size > DROP_BODY_LIMIT ? null : Buffer.concat(chunks).toString('utf8')))
    request.on('error', reject)
  })
}

interface DropAsked { card: number, reason: string }

function dropAskedIn(body: string | null): DropAsked | null {
  try {
    const { card, reason } = JSON.parse(body ?? '') as { card?: unknown, reason?: unknown }
    return typeof card === 'number' && Number.isSafeInteger(card) && card > 0 && typeof reason === 'string' && reason.trim() !== '' ? { card, reason: reason.trim() } : null
  }
  catch {
    return null
  }
}

async function dropAnswer(request: IncomingMessage, response: ServerResponse, repo: string | null, drops: CardDropPort): Promise<void> {
  if (request.method !== 'POST')
    return answer(response, TERMINAL_STATUS.methodNotAllowed, { refused: 'method' })
  try {
    const asked = dropAskedIn(await bodyOf(request))
    if (asked === null)
      return answer(response, TERMINAL_STATUS.badRequest, { refused: 'body', reason: 'a drop names a card number and a reason; nothing written' })
    const dropping = await drops.drop(repo, asked.card, asked.reason)
    if (dropping.status === 'absent')
      return answer(response, TERMINAL_STATUS.noDrop, { drop: 'absent' })
    if (dropping.status === 'refused')
      return answer(response, TERMINAL_STATUS.conflict, { refused: 'drop', reason: dropping.reason })
    answer(response, TERMINAL_STATUS.admitted, { drop: dropping.status, request: dropping.request })
  }
  catch (error) {
    answer(response, TERMINAL_STATUS.failed, { drop: 'failed', reason: (error as Error).message })
  }
}

export function terminalHandler(token: string, shell: ShellPort, inSession: SessionMarks, standing: ServerStanding, page: PageFiles = NO_PAGE, routes: BoardRoutes = oneBoard(page), drops: CardDropPort = NO_CARD_DROP): (request: IncomingMessage, response: ServerResponse) => Promise<void> {
  return async (request, response) => {
    request.resume()
    if (inSession(environmentOfHeaders(request.headers)))
      return answer(response, SESSION_REFUSAL.status, { refused: SESSION_REFUSAL.refused })
    const asked = requestedRepo(request)
    if (asked !== null && routes.refused(asked))
      return answer(response, TERMINAL_STATUS.forbidden, { refused: 'repo' })
    const repo = asked ?? routes.current
    const admission = request.method === 'GET' ? pageAdmission(request, request.socket.localPort, token) : 'refused'
    const file = admission === 'refused' ? null : routes.pageOf(repo)(pathnameOf(request.url))
    if (file !== null)
      return serve(response, file, admission === 'address' ? pageCookie(token) : null)
    const refusal = callerRefusal(request.headers, token, inSession)
    if (refusal !== null)
      return answer(response, refusal.status, { refused: refusal.refused })
    if (request.url === ALIVE_PATH && request.method === 'GET')
      return answer(response, TERMINAL_STATUS.admitted, { alive: true, version: standing.version })
    if (request.url === STOP_PATH)
      return stopAnswer(request, response, standing.stop)
    if (pathnameOf(request.url) === DROP_PATH)
      return dropAnswer(request, response, repo, drops)
    if (pathnameOf(request.url) !== SHELL_PATH)
      return answer(response, TERMINAL_STATUS.notFound, { refused: 'path' })
    if (request.method !== 'POST')
      return answer(response, TERMINAL_STATUS.methodNotAllowed, { refused: 'method' })
    try {
      shellAnswer(response, await shell.open(repo))
    }
    catch (error) {
      answer(response, TERMINAL_STATUS.failed, { shell: 'failed', reason: (error as Error).message })
    }
  }
}

export function shellIdOf(url: string | undefined): string | null {
  if (url === undefined || !url.startsWith(SHELL_SOCKET_PREFIX))
    return null
  const id = url.slice(SHELL_SOCKET_PREFIX.length)
  return id === '' || id.includes('/') ? null : id
}

export type SocketAdmission = TerminalRefused | { status: typeof TERMINAL_STATUS.admitted, id: string }

export function socketAdmission(request: IncomingMessage, token: string, shell: ShellPort, inSession: SessionMarks): SocketAdmission {
  const refusal = callerRefusal(request.headers, token, inSession, admitsOwnerSocket)
  if (refusal !== null)
    return refusal
  const id = shellIdOf(request.url)
  return id !== null && shell.opened(id) ? { status: TERMINAL_STATUS.admitted, id } : { status: TERMINAL_STATUS.notFound, refused: 'shell' }
}

function refuseUpgrade(socket: Socket, status: number): void {
  socket.end(`HTTP/1.1 ${status} ${STATUS_CODES[status]}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`)
}

function upgradeHandler(sockets: WebSocketServer, token: string, shell: ShellPort, inSession: SessionMarks): (request: IncomingMessage, socket: Socket, head: Buffer) => void {
  return (request, socket, head) => {
    const admission = socketAdmission(request, token, shell, inSession)
    if (!('id' in admission))
      return refuseUpgrade(socket, admission.status)
    sockets.handleUpgrade(request, socket, head, (accepted) => {
      sockets.emit('connection', accepted, request)
      shell.attach(admission.id, accepted)
    })
  }
}

export function keepAlive(sockets: WebSocketServer, everyMs: number): () => void {
  const answered = new WeakSet<WebSocket>()
  sockets.on('connection', (socket: WebSocket) => {
    answered.add(socket)
    socket.on('pong', () => answered.add(socket))
  })
  const timer = setInterval(() => {
    for (const socket of sockets.clients) {
      if (!answered.has(socket)) {
        socket.terminate()
        continue
      }
      answered.delete(socket)
      socket.ping()
      socket.send(ALIVE_MARK)
    }
  }, everyMs)
  timer.unref()
  return () => clearInterval(timer)
}

function listening(server: Server, port: number): Promise<AddressInfo> {
  return new Promise((resolve, reject) => {
    server.once('error', reject)
    server.listen(port, TERMINAL_HOST, () => resolve(server.address() as AddressInfo))
  })
}

function closing(server: Server, sockets: WebSocketServer, stopPings: () => void): Promise<void> {
  stopPings()
  for (const client of sockets.clients)
    client.terminate()
  sockets.close()
  return new Promise<void>((resolve, reject) => {
    server.close(error => error === undefined ? resolve() : reject(error))
    server.closeAllConnections()
  })
}

function addressOf(ownerDirectory: string, port: number, token: string, repo: string | null = null): ServerAddress {
  const url = `http://${TERMINAL_HOST}:${port}`
  return {
    url,
    pageUrl: `${url}/${BOARD_FILE}?${new URLSearchParams({ [TOKEN_PARAMETER]: token, ...(repo === null ? {} : { [REPO_PARAMETER]: repo }) })}`,
    tokenFile: path.join(ownerDirectory, OWNER_TOKEN_FILE),
  }
}

export async function startTerminalServer(options: TerminalServerOptions): Promise<TerminalServer> {
  const token = ownerTokenOf(options.ownerDirectory)
  const routes = options.routes ?? oneBoard(options.page)
  let stop = (): void => {}
  const asked = new Promise<void>((resolve) => {
    stop = resolve
  })
  const handler = terminalHandler(token, options.shell, options.inSession, { version: options.version ?? VERSION, stop }, options.page, routes, options.drops)
  const server = createServer((request, response) => void handler(request, response))
  const sockets = new WebSocketServer({ noServer: true, handleProtocols: chosenProtocol })
  server.on('upgrade', upgradeHandler(sockets, token, options.shell, options.inSession))
  const address = await listening(server, options.port)
  writeFileSync(path.join(options.ownerDirectory, OWNER_PORT_FILE), `${address.port}\n`, { mode: OWNER_ONLY_FILE })
  const stopPings = keepAlive(sockets, options.pingEveryMs ?? PING_EVERY_MS)
  const close = (): Promise<void> => closing(server, sockets, stopPings)
  const yielded = (async () => {
    await asked
    try {
      await close()
    }
    catch {}
  })()
  return { ...addressOf(options.ownerDirectory, address.port, token, routes.current), close, yielded }
}

export type Fetcher = (url: string, init: { method?: string, headers: Record<string, string>, signal: AbortSignal }) => Promise<{ status: number, json?: () => Promise<unknown> }>

interface LiveServer { version: string | null }

function askedAsOwner(fetcher: Fetcher, method: string, url: string, token: string): ReturnType<Fetcher> {
  return fetcher(url, { method, headers: { authorization: `${BEARER}${token}` }, signal: AbortSignal.timeout(ALIVE_WAIT_MS) })
}

async function namedVersion(answered: Awaited<ReturnType<Fetcher>>): Promise<string | null> {
  try {
    const body = await answered.json?.() as { version?: unknown } | null | undefined
    return typeof body?.version === 'string' ? body.version : null
  }
  catch {
    return null
  }
}

async function liveServer(url: string, token: string, fetcher: Fetcher): Promise<LiveServer | null> {
  try {
    const answered = await askedAsOwner(fetcher, 'GET', `${url}${ALIVE_PATH}`, token)
    return answered.status === TERMINAL_STATUS.admitted ? { version: await namedVersion(answered) } : null
  }
  catch {
    return null
  }
}

export async function answersAsOwner(url: string, token: string, fetcher: Fetcher = fetch): Promise<boolean> {
  return await liveServer(url, token, fetcher) !== null
}

const VERSION_SHAPE = /^(\d+)\.(\d+)\.(\d+)(?:-([^+]+))?(?:\+.*)?$/

export function olderVersion(live: string | null, own: string): boolean {
  const ownParts = VERSION_SHAPE.exec(own)
  const liveParts = VERSION_SHAPE.exec(live ?? '')
  if (ownParts === null || liveParts === null)
    return ownParts !== null
  const apart = [1, 2, 3].map(part => Number(liveParts[part]) - Number(ownParts[part])).find(difference => difference !== 0)
  if (apart !== undefined)
    return apart < 0
  const [livePreview, ownPreview] = [liveParts[4], ownParts[4]]
  if (livePreview === undefined || ownPreview === undefined)
    return livePreview !== undefined && ownPreview === undefined
  return livePreview.localeCompare(ownPreview, 'en', { numeric: true }) < 0
}

async function askToStop(url: string, token: string, fetcher: Fetcher): Promise<void> {
  try {
    await askedAsOwner(fetcher, 'POST', `${url}${STOP_PATH}`, token)
  }
  catch {}
}

function recordedPort(ownerDirectory: string): number | null {
  const file = path.join(ownerDirectory, OWNER_PORT_FILE)
  const port = existsSync(file) ? Number(readFileSync(file, 'utf8').trim()) : Number.NaN
  return Number.isInteger(port) && port > ANY_PORT ? port : null
}

export async function newestRunningServer(ownerDirectory: string, version: string, fetcher: Fetcher = fetch, repo: string | null = null): Promise<ServerAddress | null> {
  const port = recordedPort(ownerDirectory)
  if (port === null)
    return null
  const token = ownerTokenOf(ownerDirectory)
  const address = addressOf(ownerDirectory, port, token, repo)
  const live = await liveServer(address.url, token, fetcher)
  if (live === null)
    return null
  if (!olderVersion(live.version, version))
    return address
  if (live.version !== null)
    await askToStop(address.url, token, fetcher)
  return null
}

export interface LiveBoardFlags {
  json: boolean
  every: string | undefined
  prs: string | undefined
  geek: boolean
  all: boolean
  stale: string
}

export function servesLiveBoard(flags: LiveBoardFlags, inSession: boolean, staleHours: number): boolean {
  return !inSession && !flags.json && flags.every === undefined && flags.prs === undefined && !flags.geek && !flags.all && Number(flags.stale) === staleHours
}

export type TerminalRefusal = 'session'

export type TerminalOpening = { status: 'refused', refusal: TerminalRefusal } | { status: 'started', server: TerminalServer } | { status: 'running', server: ServerAddress }

export function terminalRefusal(env: NodeJS.ProcessEnv, inSession: SessionMarks): TerminalRefusal | null {
  return inSession(env) ? 'session' : null
}

export async function openOwnerTerminal(env: NodeJS.ProcessEnv, options: Omit<TerminalServerOptions, 'port'>, fetcher: Fetcher = fetch): Promise<TerminalOpening> {
  const refusal = terminalRefusal(env, options.inSession)
  if (refusal !== null)
    return { status: 'refused', refusal }
  const running = await newestRunningServer(options.ownerDirectory, options.version ?? VERSION, fetcher, options.routes?.current ?? null)
  if (running !== null)
    return { status: 'running', server: running }
  return { status: 'started', server: await startTerminalServer({ ...options, port: ANY_PORT }) }
}

const BOARD_PAGE_FILE = /^\/(board(?:-[\w.-]+)?\.(html|js))$/
const XTERM_PACKAGE = '@xterm/xterm'
const FIT_PACKAGE = '@xterm/addon-fit'
const XTERM_STYLE_FROM_SCRIPT = path.join('..', 'css', 'xterm.css')
const SERVED_TYPES: Record<string, string> = { html: 'text/html; charset=utf-8', js: 'text/javascript; charset=utf-8', css: 'text/css; charset=utf-8', woff2: 'font/woff2' }
const FONTS_FROM_THE_BUNDLE = path.join('src', 'commands', 'board', 'fonts')

export function boardDirectoryOf(busPath: string): string {
  return path.dirname(busPath)
}

export interface PageSources {
  boardDirectory: string
  xtermScript: string | null
  fitScript?: string | null
  fontFolder?: string | null
}

type Resolve = (specifier: string) => string

const resolveHere: Resolve = specifier => import.meta.resolve(specifier)

function packageScriptFile(specifier: string, resolve: Resolve): string | null {
  try {
    return fileURLToPath(resolve(specifier))
  }
  catch {
    return null
  }
}

export function xtermScriptFile(resolve: Resolve = resolveHere): string | null {
  return packageScriptFile(XTERM_PACKAGE, resolve)
}

export function fitScriptFile(resolve: Resolve = resolveHere): string | null {
  return packageScriptFile(FIT_PACKAGE, resolve)
}

export function terminalFontFolder(besideTheModule: string = path.join(import.meta.dirname, 'fonts')): string | null {
  const underTheBundle = path.join(path.dirname(besideTheModule), FONTS_FROM_THE_BUNDLE)
  return [besideTheModule, underTheBundle].find(folder => existsSync(folder)) ?? null
}

function fontRoutes(folder: string | null | undefined): Record<string, [string, string]> {
  if (folder === null || folder === undefined)
    return {}
  return Object.fromEntries([XTERM_ROUTES.fontLatin, XTERM_ROUTES.fontCyrillic].map(route => [route, [path.join(folder, path.posix.basename(route)), 'woff2']]))
}

function servedFrom(file: string, type: string): ServedFile | null {
  return existsSync(file) ? { type: SERVED_TYPES[type]!, body: readFileSync(file) } : null
}

export function busRoutes(home: string, current: string, xtermScript: string | null = xtermScriptFile(), fitScript: string | null = fitScriptFile(), fontFolder: string | null = terminalFontFolder()): BoardRoutes {
  return {
    current,
    refused: repo => busIdRefused(home, repo),
    pageOf: repo => boardPageFiles({ boardDirectory: boardDirectoryOf(busPathOfId(home, repo ?? current) ?? machineBusPath(home)), xtermScript, fitScript, fontFolder }),
  }
}

export function currentBusId(env: NodeJS.ProcessEnv, home: string, dir: string): string {
  try {
    recordBusFolder(env, home, dir)
  }
  catch {}
  return busIdOf(env, home, dir)
}

export function boardPageFiles(sources: PageSources): PageFiles {
  const fit = sources.fitScript === null || sources.fitScript === undefined ? {} : { [XTERM_ROUTES.fit]: [sources.fitScript, 'js'] }
  const xterm = sources.xtermScript === null ? {} : { [XTERM_ROUTES.script]: [sources.xtermScript, 'js'], [XTERM_ROUTES.style]: [path.resolve(path.dirname(sources.xtermScript), XTERM_STYLE_FROM_SCRIPT), 'css'], ...fit, ...fontRoutes(sources.fontFolder) }
  return (pathname) => {
    const asset = Object.hasOwn(xterm, pathname) ? xterm[pathname]! : null
    if (asset !== null)
      return servedFrom(asset[0], asset[1])
    const board = BOARD_PAGE_FILE.exec(pathname === '/' ? `/${BOARD_FILE}` : pathname)
    return board === null ? null : servedFrom(path.join(sources.boardDirectory, board[1]!), board[2]!)
  }
}
