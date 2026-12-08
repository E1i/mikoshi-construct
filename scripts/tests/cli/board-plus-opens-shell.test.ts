import type { TerminalServer } from '../../../src/commands/board/server.js'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { request } from 'node:http'
import { homedir, tmpdir } from 'node:os'
import path from 'node:path'
import process from 'node:process'
import { chromium } from 'playwright-core'
import { afterAll, describe, expect, it } from 'vitest'
import { OwnerShells } from '../../../src/commands/board/pty.js'
import { BOARD_PAGE, boardPageFiles, NO_SHELL, openOwnerTerminal, ownerTokenOf, servesLiveBoard, startTerminalServer, TERMINAL_HOST, TERMINAL_STATUS, TOKEN_PARAMETER, XTERM_ROUTES, xtermScriptFile } from '../../../src/commands/board/server.js'
import { STALE_HOURS } from '../../../src/commands/board/view.js'
import { PLAIN_LORE } from '../../../src/ui/lore.js'
import { mikoTerminal, TERMINAL_NAMES, TERMINAL_SCRIPT, terminalBlock, XTERM_ASSETS } from '../../cli/board-page/miko-panel.js'
import { constructCommand } from '../../core/owner-commands.js'

const LAB_CACHE = path.join(homedir(), '.construct', 'browser-lab', 'npm-cache')
const LAB_RUNS = process.env.BROWSER_LAB === '1' || (existsSync(LAB_CACHE) && process.env.SANDBOX_RUNTIME === undefined)
const LAB_RUN_MS = 90_000
const ANSWER_MS = 20_000
const BOARD_SOURCE = readFileSync(path.resolve(import.meta.dirname, '../../cli/board-page.ts'), 'utf8')
const BARE = { json: false, every: undefined, prs: undefined, geek: false, all: false, stale: String(STALE_HOURS) }
const START = constructCommand('board')
const PROMPT = 'construct-ready$ '
const ASKED = 'echo $((6*7))'
const ANSWERED = '42'
const SECTION_DELAY_MS = 50
const PAGE_FILES = ['board.html', 'board-data.js', 'board-services.js']
const roots: string[] = []
const servers: TerminalServer[] = []

afterAll(async () => {
  for (const server of servers.splice(0))
    await server.close()
  for (const root of roots.splice(0))
    rmSync(root, { recursive: true, force: true })
})

function freshRoot(): { root: string, board: string, owner: string } {
  const root = mkdtempSync(path.join(tmpdir(), 'board-plus-'))
  roots.push(root)
  const board = path.join(root, 'bus')
  mkdirSync(board)
  return { root, board, owner: path.join(root, '.construct-owner') }
}

function block(folder: string): string {
  return terminalBlock(mikoTerminal(folder, PLAIN_LORE.boardTerminal, START))
}

function boardHtml(folder: string): string {
  const names = JSON.stringify({ xterm: XTERM_ASSETS, terminal: TERMINAL_NAMES })
  const section = `setTimeout(() => { document.getElementById('services').innerHTML = ${JSON.stringify(block(folder))} }, ${SECTION_DELAY_MS})`
  return `<!doctype html><html><head><meta charset="utf-8"><title>board</title></head><body data-written="" data-tick-ms=""><section id="services"></section><script>window.BOARD_NAMES = ${names};\n${TERMINAL_SCRIPT}\n${section}</script></body></html>\n`
}

function answer(server: TerminalServer, route: string, headers: Record<string, string> = {}): Promise<number> {
  const url = new URL(server.url)
  return new Promise((resolve, reject) => {
    const asked = request({ host: TERMINAL_HOST, port: url.port, path: route, method: 'GET', headers: { host: url.host, ...headers } }, (response) => {
      response.resume()
      resolve(response.statusCode ?? 0)
    })
    asked.on('error', reject)
    asked.end()
  })
}

describe('construct board with no flag serves the live board, and «+» on it opens a shell', () => {
  it('board.html carries no token and points to the live board', () => {
    const { root, owner } = freshRoot()
    const token = ownerTokenOf(owner)
    const html = block(root)
    expect(BOARD_SOURCE).toContain(`mikoTerminal(process.cwd(), PLAIN_LORE.boardTerminal, constructCommand('board'))`)
    expect(BOARD_SOURCE).not.toContain('--terminal')
    for (const written of [html, TERMINAL_SCRIPT, boardHtml(root)]) {
      expect(written).not.toContain(token)
      expect(written).not.toContain(`${TOKEN_PARAMETER}=`)
    }
    expect(html).toMatch(/data-terminal-add data-live-add="\+">open the live board<\/span>/)
    expect(html).not.toMatch(/data-terminal-add[^>]*>\+</)
    expect(html).toContain(`<span data-terminal-why>${PLAIN_LORE.boardTerminal.offline(START)}</span>`)
    expect(PLAIN_LORE.boardTerminal.openLive).toBe('open the live board')
    expect(PLAIN_LORE.boardTerminal.offline(START)).toBe('this copy of the board has no terminal · construct board serves the live board and prints its address')
  })

  it('the live server refuses a page or board script without token and Origin', async () => {
    const { board, owner } = freshRoot()
    for (const file of PAGE_FILES)
      writeFileSync(path.join(board, file), `${file}\n`)
    const server = await startTerminalServer({ ownerDirectory: owner, port: 0, shell: NO_SHELL, inSession: () => false, page: boardPageFiles({ boardDirectory: board, xtermScript: xtermScriptFile() }) })
    servers.push(server)
    const token = ownerTokenOf(owner)
    const withToken = (route: string): string => `${route}?${new URLSearchParams({ [TOKEN_PARAMETER]: token })}`
    for (const route of ['/', `/${BOARD_PAGE}`, '/board-data.js', '/board-services.js', XTERM_ROUTES.script, XTERM_ROUTES.style]) {
      expect(await answer(server, route), route).toBe(TERMINAL_STATUS.unauthorized)
      expect(await answer(server, withToken(route), { host: 'evil.example' }), route).toBe(TERMINAL_STATUS.unauthorized)
      expect(await answer(server, withToken(route), { host: `localhost:${new URL(server.url).port}` }), route).toBe(TERMINAL_STATUS.unauthorized)
      expect(await answer(server, withToken(route), { 'sec-fetch-site': 'cross-site', 'origin': 'http://evil.example' }), route).toBe(TERMINAL_STATUS.unauthorized)
    }
    for (const file of PAGE_FILES)
      expect(await answer(server, withToken(`/${file}`)), file).toBe(TERMINAL_STATUS.admitted)
  })

  describe.runIf(LAB_RUNS)('in a real Chrome of the browser lab', () => {
    it('a click on plus in the live board answers with a shell prompt', async () => {
      const { root, board, owner } = freshRoot()
      writeFileSync(path.join(board, BOARD_PAGE), boardHtml(root))
      expect(servesLiveBoard(BARE, false)).toBe(true)
      const shell = new OwnerShells({ folder: root, platform: process.platform, env: { PATH: process.env.PATH, HOME: root, SHELL: '/bin/sh', PS1: PROMPT, TERM: 'xterm-256color' } })
      const opening = await openOwnerTerminal({}, { ownerDirectory: owner, shell, inSession: () => false, page: boardPageFiles({ boardDirectory: board, xtermScript: xtermScriptFile() }) })
      if (opening.status !== 'started')
        throw new Error(`the live board did not start: ${opening.status}`)
      servers.push(opening.server)
      const browser = await chromium.launch({ headless: true })
      try {
        const page = await browser.newPage()
        const errors: string[] = []
        page.on('pageerror', error => errors.push(error.message))
        await page.goto(opening.server.pageUrl, { waitUntil: 'load' })
        const add = page.locator('[data-terminal-served] [data-terminal-add]')
        await expect.poll(() => add.textContent(), { timeout: ANSWER_MS }).toBe('+')
        expect(new URL(page.url()).searchParams.has(TOKEN_PARAMETER)).toBe(false)
        await add.click()
        const rows = (): Promise<string> => page.evaluate(() => document.querySelector('.xterm-rows')?.textContent ?? '')
        await expect.poll(rows, { timeout: ANSWER_MS }).toContain(PROMPT.trim())
        expect(await page.locator('[data-terminal-tabs] .tab').allTextContents()).toEqual([path.basename(root)])
        await page.locator('.xterm-helper-textarea').focus()
        await page.keyboard.type(ASKED)
        await page.keyboard.press('Enter')
        await expect.poll(async () => (await rows()).split(ASKED).at(-1) ?? '', { timeout: ANSWER_MS }).toContain(ANSWERED)
        expect(errors).toEqual([])
      }
      finally {
        await browser.close()
      }
    }, LAB_RUN_MS)
  })
})
