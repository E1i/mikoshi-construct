import type { IncomingHttpHeaders } from 'node:http'
import type { TerminalServer } from '../../src/commands/board/server.js'
import { Buffer } from 'node:buffer'
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs'
import { request } from 'node:http'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { boardPageFiles, busRoutes, NO_SHELL, ownerTokenOf, PAGE_COOKIE, startTerminalServer, TERMINAL_STATUS, terminalFontFolder, TOKEN_PARAMETER, XTERM_ROUTES, xtermScriptFile } from '../../src/commands/board/server.js'
import { copyFactoryAssets, factoryAssets } from '../../tsup.config.js'

const FONT_SOURCES = 'src/commands/board/fonts'
const FONTS = path.resolve(import.meta.dirname, '../..', FONT_SOURCES)
const LICENCE = 'LICENSE'
const FONT_ROUTES = [XTERM_ROUTES.fontLatin, XTERM_ROUTES.fontCyrillic]
const SHIPPED: Record<string, string> = {
  'martian-mono-latin-400-normal.woff2': 'bb677c9c5cf5',
  'martian-mono-cyrillic-400-normal.woff2': 'b4099b8a80cc',
  [LICENCE]: 'bd7d799f6a67',
}
const roots: string[] = []
const servers: TerminalServer[] = []

afterEach(async () => {
  for (const server of servers.splice(0))
    await server.close()
  for (const root of roots.splice(0))
    rmSync(root, { recursive: true, force: true })
})

function freshRoot(): string {
  const root = mkdtempSync(path.join(tmpdir(), 'terminal-fonts-'))
  roots.push(root)
  return root
}

function shaPrefix(file: string): string {
  return createHash('sha256').update(readFileSync(file)).digest('hex').slice(0, 12)
}

function get(server: TerminalServer, route: string, headers: Record<string, string> = {}): Promise<{ status: number, headers: IncomingHttpHeaders, body: Buffer }> {
  const url = new URL(server.url)
  return new Promise((resolve, reject) => {
    const asked = request({ host: url.hostname, port: url.port, path: route, headers }, (response) => {
      const chunks: Buffer[] = []
      response.on('data', (chunk: Buffer) => chunks.push(chunk))
      response.on('end', () => resolve({ status: response.statusCode ?? 0, headers: response.headers, body: Buffer.concat(chunks) }))
      response.on('error', reject)
    })
    asked.on('error', reject)
    asked.end()
  })
}

describe('the board server serves the fonts of its terminal', () => {
  it('both fonts are served as font/woff2 to the owner and refused without the token', async () => {
    const owner = freshRoot()
    const page = boardPageFiles({ boardDirectory: owner, xtermScript: xtermScriptFile(), fontFolder: terminalFontFolder() })
    const server = await startTerminalServer({ ownerDirectory: owner, port: 0, shell: NO_SHELL, inSession: env => env.CONSTRUCT_CARD !== undefined, page })
    servers.push(server)
    const token = ownerTokenOf(owner)
    const cookie = { cookie: `${PAGE_COOKIE}=${token}` }
    const refusals: Record<string, string>[] = [{}, { cookie: `${PAGE_COOKIE}=x` }, { ...cookie, 'sec-fetch-site': 'cross-site' }, { ...cookie, host: 'rebound.example' }]
    expect(new Set(FONT_ROUTES).size).toBe(2)
    for (const route of FONT_ROUTES) {
      const served = await get(server, route, cookie)
      expect(served.status, route).toBe(TERMINAL_STATUS.admitted)
      expect(served.headers['content-type']).toBe('font/woff2')
      expect(served.body.equals(readFileSync(path.join(FONTS, path.basename(route))))).toBe(true)
      expect((await get(server, `${route}?${TOKEN_PARAMETER}=${token}`)).status).toBe(TERMINAL_STATUS.admitted)
      for (const refused of refusals)
        expect((await get(server, route, refused)).status, JSON.stringify(refused)).toBe(TERMINAL_STATUS.unauthorized)
      expect((await get(server, route, { ...cookie, 'construct-card': '1' })).status).toBe(TERMINAL_STATUS.forbidden)
    }
    for (const route of [`/xterm/${LICENCE}`, '/xterm/', '/xterm/other.woff2'])
      expect((await get(server, route, cookie)).status, route).toBe(TERMINAL_STATUS.unauthorized)
  })

  it('the routes of a bus carry the fonts by default, and a missing folder serves none', () => {
    const home = freshRoot()
    const current = 'own--repo'
    const served = busRoutes(home, current).pageOf(current)
    const none = busRoutes(home, current, xtermScriptFile(), null, null).pageOf(current)
    for (const route of FONT_ROUTES) {
      expect(served(route)?.type).toBe('font/woff2')
      expect(none(route)).toBeNull()
    }
    expect(none(XTERM_ROUTES.script)).not.toBeNull()
  })
})

describe('the font folder travels with the package', () => {
  it('the font folder is found from the module and from the bundled cli', () => {
    expect(terminalFontFolder()).toBe(FONTS)
    const dist = freshRoot()
    const besideTheBundle = path.join(dist, 'fonts')
    expect(terminalFontFolder(besideTheBundle)).toBeNull()
    const shipped = path.join(dist, FONT_SOURCES)
    mkdirSync(shipped, { recursive: true })
    expect(terminalFontFolder(besideTheBundle)).toBe(shipped)
    expect(terminalFontFolder(shipped)).toBe(shipped)
  })

  it('the build ships both fonts with their licence', () => {
    expect(factoryAssets()).toContain(FONT_SOURCES)
    const dist = freshRoot()
    copyFactoryAssets(dist)
    const shipped = terminalFontFolder(path.join(dist, 'fonts'))!
    expect(existsSync(shipped)).toBe(true)
    expect(Object.fromEntries(readdirSync(shipped).map(file => [file, shaPrefix(path.join(shipped, file))]))).toEqual(SHIPPED)
  })
})
