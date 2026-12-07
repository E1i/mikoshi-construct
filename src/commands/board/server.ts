import type { IncomingHttpHeaders, IncomingMessage, Server, ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'
import { Buffer } from 'node:buffer'
import { randomBytes, timingSafeEqual } from 'node:crypto'
import { chmodSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import path from 'node:path'

export const TERMINAL_HOST = '127.0.0.1'
export const OWNER_TOKEN_FILE = 'board-terminal.token'
export const SHELL_PATH = '/shell'
export const BEARER = 'Bearer '

const TOKEN_BYTES = 32
const OWNER_ONLY_FILE = 0o600
const OWNER_ONLY_DIRECTORY = 0o700
const HIGHEST_PORT = 65535

export const TERMINAL_STATUS = { admitted: 200, unauthorized: 401, forbidden: 403, notFound: 404, methodNotAllowed: 405, noShell: 501 }

export type ShellOpening = { status: 'absent' } | { status: 'opened', id: string }

export interface ShellPort {
  open: () => ShellOpening
}

export const NO_SHELL: ShellPort = { open: () => ({ status: 'absent' }) }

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

export interface TerminalServerOptions {
  ownerDirectory: string
  port: number
  shell: ShellPort
  inSession: SessionMarks
}

export interface TerminalServer {
  url: string
  tokenFile: string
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

function answer(response: ServerResponse, status: number, body: Record<string, unknown>): void {
  response.writeHead(status, { 'content-type': 'application/json', 'cache-control': 'no-store' })
  response.end(`${JSON.stringify(body)}\n`)
}

function shellAnswer(response: ServerResponse, opening: ShellOpening): void {
  if (opening.status === 'absent')
    return answer(response, TERMINAL_STATUS.noShell, { shell: 'absent' })
  answer(response, TERMINAL_STATUS.admitted, { shell: 'opened', id: opening.id })
}

export function terminalHandler(token: string, shell: ShellPort, inSession: SessionMarks): (request: IncomingMessage, response: ServerResponse) => void {
  return (request, response) => {
    request.resume()
    if (inSession(environmentOfHeaders(request.headers)))
      return answer(response, TERMINAL_STATUS.forbidden, { refused: 'session' })
    if (!admitsOwner(request.headers, token))
      return answer(response, TERMINAL_STATUS.unauthorized, { refused: 'token' })
    if (request.url !== SHELL_PATH)
      return answer(response, TERMINAL_STATUS.notFound, { refused: 'path' })
    if (request.method !== 'POST')
      return answer(response, TERMINAL_STATUS.methodNotAllowed, { refused: 'method' })
    shellAnswer(response, shell.open())
  }
}

function listening(server: Server, port: number): Promise<AddressInfo> {
  return new Promise((resolve, reject) => {
    server.once('error', reject)
    server.listen(port, TERMINAL_HOST, () => resolve(server.address() as AddressInfo))
  })
}

export async function startTerminalServer(options: TerminalServerOptions): Promise<TerminalServer> {
  const token = ownerTokenOf(options.ownerDirectory)
  const server = createServer(terminalHandler(token, options.shell, options.inSession))
  const address = await listening(server, options.port)
  return {
    url: `http://${TERMINAL_HOST}:${address.port}`,
    tokenFile: path.join(options.ownerDirectory, OWNER_TOKEN_FILE),
    close: () => new Promise<void>((resolve, reject) => server.close(error => error === undefined ? resolve() : reject(error))),
  }
}

export interface TerminalAsk {
  json: boolean
  every: string | undefined
  prs: string | undefined
  port: string
}

export type TerminalRefusal = 'alone' | 'port' | 'session'

export type TerminalOpening = { status: 'refused', refusal: TerminalRefusal } | { status: 'started', server: TerminalServer }

export function terminalRefusal(ask: TerminalAsk, env: NodeJS.ProcessEnv, inSession: SessionMarks): TerminalRefusal | null {
  if (ask.json || ask.every !== undefined || ask.prs !== undefined)
    return 'alone'
  const port = Number(ask.port)
  if (!(Number.isInteger(port) && port >= 0 && port <= HIGHEST_PORT))
    return 'port'
  return inSession(env) ? 'session' : null
}

export async function openOwnerTerminal(ask: TerminalAsk, env: NodeJS.ProcessEnv, options: Omit<TerminalServerOptions, 'port'>): Promise<TerminalOpening> {
  const refusal = terminalRefusal(ask, env, options.inSession)
  if (refusal !== null)
    return { status: 'refused', refusal }
  return { status: 'started', server: await startTerminalServer({ ...options, port: Number(ask.port) }) }
}
