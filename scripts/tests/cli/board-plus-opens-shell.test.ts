import type { PtyModule, ShellSocket } from '../../../src/commands/board/pty.js'
import type { ShellPort, TerminalServer } from '../../../src/commands/board/server.js'
import { spawnSync } from 'node:child_process'
import { chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { request } from 'node:http'
import { createRequire } from 'node:module'
import { homedir, tmpdir } from 'node:os'
import path from 'node:path'
import process from 'node:process'
import { pathToFileURL } from 'node:url'
import vm from 'node:vm'
import { afterAll, describe, expect, it } from 'vitest'
import { executableSpawnHelpers, nodePtyLoader, OwnerShells, SPAWN_HELPER } from '../../../src/commands/board/pty.js'
import { BEARER, BOARD_FILE, boardDirectoryOf, boardPageFiles, fitScriptFile, NO_SHELL, openOwnerTerminal, ownerTokenOf, servesLiveBoard, SHELL_PATH, startTerminalServer, TERMINAL_HOST, TERMINAL_STATUS, terminalFontFolder, TOKEN_PARAMETER, XTERM_ROUTES, xtermScriptFile } from '../../../src/commands/board/server.js'
import { PLAIN_LORE } from '../../../src/ui/lore/index.js'
import { mikoTerminal, TERMINAL_CLOSE, TERMINAL_NAMES, TERMINAL_SCRIPT, terminalBlock, XTERM_ASSETS } from '../../cli/board-page/miko-panel.js'
import { constructCommand } from '../../core/command-registry/owner-commands.js'

const LAB_CACHE = path.join(homedir(), '.construct', 'browser-lab', 'npm-cache')
const LAB_RUNS = process.env.BROWSER_LAB === '1' || (existsSync(LAB_CACHE) && process.env.SANDBOX_RUNTIME === undefined)
const LAB_RUN_MS = 90_000
const ANSWER_MS = 20_000
const BOARD_SOURCE = readFileSync(path.resolve(import.meta.dirname, '../../cli/board-page.ts'), 'utf8')
const READER_SOURCE = readFileSync(path.resolve(import.meta.dirname, '../../../src/commands/board/index.ts'), 'utf8')
const SERVER_SOURCE = readFileSync(path.resolve(import.meta.dirname, '../../../src/commands/board/server.ts'), 'utf8')
const LAB_SCRIPT = path.resolve(import.meta.dirname, '../../construct/browser-lab.mjs')
const PTY_BINARY = 'pty.node'
const NATIVE_PARTS = [path.join('build', 'Release'), path.join('build', 'Debug'), path.join('prebuilds', `${process.platform}-${process.arch}`)]
const PTY_RUNS = process.env.SANDBOX_RUNTIME === undefined && resolvesNodePty()
const EXECUTABLE = 0o111
const SPAWN_HELPER_FILE = 'spawn-helper'
const NOT_EXECUTABLE = 0o644
const SHELL_ANSWER_MS = 10_000
const LONG_RUNNING = process.platform === 'darwin' ? 'caffeinate -d' : 'sleep 30'
const SERVER_REASON = 'posix_spawnp failed.'
const BUS_FILE = 'bus.db'
const ESCAPES: Record<string, string> = { '&amp;': '&', '&lt;': '<', '&gt;': '>', '&quot;': '"', '&#39;': '\'' }
const STALE_HOURS = 4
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

interface LabLocator { textContent: () => Promise<string | null>, click: () => Promise<void>, focus: () => Promise<void>, allTextContents: () => Promise<string[]> }
interface LabPage {
  on: (event: 'pageerror', listener: (error: Error) => void) => void
  goto: (url: string, options: { waitUntil: 'load' }) => Promise<unknown>
  locator: (selector: string) => LabLocator
  url: () => string
  evaluate: <T>(run: () => T) => Promise<T>
  keyboard: { type: (text: string) => Promise<void>, press: (key: string) => Promise<void> }
}
interface LabBrowser { newPage: () => Promise<LabPage>, close: () => Promise<void> }
interface LabChromium { launch: (options: { headless: boolean }) => Promise<LabBrowser> }
interface BrowserLab { PLAYWRIGHT_CORE: string, npxEnvironment: () => NodeJS.ProcessEnv }

function installedNodePty(): string | null {
  try {
    return path.dirname(path.dirname(createRequire(import.meta.url).resolve('node-pty')))
  }
  catch {
    return null
  }
}

function resolvesNodePty(): boolean {
  const installed = installedNodePty()
  return installed !== null && NATIVE_PARTS.some(part => existsSync(path.join(installed, part, PTY_BINARY)))
}

async function labChromium(): Promise<LabChromium> {
  const lab = await import(pathToFileURL(LAB_SCRIPT).href) as BrowserLab
  const found = spawnSync('npx', ['--yes', '--package', lab.PLAYWRIGHT_CORE, '-c', 'command -v playwright-core'], { encoding: 'utf8', env: lab.npxEnvironment() })
  const binary = (found.stdout ?? '').trim().split('\n').at(-1) ?? ''
  if (found.status !== 0 || binary === '')
    throw new Error(`npx could not provide ${lab.PLAYWRIGHT_CORE}: ${found.stderr ?? ''}`)
  const library = await import(pathToFileURL(path.join(path.dirname(realpathSync(binary)), 'index.mjs')).href) as { chromium: LabChromium }
  return library.chromium
}

function copiedNodePty(): string {
  const installed = installedNodePty()!
  const copy = path.join(freshRoot().root, 'node-pty')
  for (const part of ['package.json', 'lib', 'build', ...NATIVE_PARTS.filter(part => part.startsWith('prebuilds'))]) {
    if (existsSync(path.join(installed, part)))
      cpSync(path.join(installed, part), path.join(copy, part), { recursive: true, dereference: true })
  }
  return copy
}

function helpersOf(copy: string): string[] {
  return readdirSync(copy, { recursive: true, encoding: 'utf8' }).filter(file => path.basename(file) === SPAWN_HELPER_FILE).map(file => path.join(copy, file))
}

function ptyOf(copy: string): PtyModule {
  return createRequire(import.meta.url)(path.join(copy, 'lib', 'index.js')) as PtyModule
}

class Screen implements ShellSocket {
  text = ''
  private readonly listeners = new Map<string, (data?: unknown) => void>()
  send(data: string): void {
    this.text += data
  }

  close(): void {}
  on(event: 'message' | 'close', listener: (data?: unknown) => void): void {
    this.listeners.set(event, listener)
  }

  type(data: string): void {
    this.listeners.get('message')?.(data)
  }
}

async function liveShell(shells: OwnerShells): Promise<Screen> {
  const opening = await shells.open()
  if (opening.status !== 'opened')
    throw new Error(`no shell: ${opening.status}`)
  const screen = new Screen()
  shells.attach(opening.id, screen)
  await expect.poll(() => screen.text, { timeout: SHELL_ANSWER_MS }).toContain(PROMPT.trim())
  return screen
}

function promptFromTheProfile(home: string): void {
  writeFileSync(path.join(home, '.profile'), `PS1='${PROMPT}'\n`)
}

function shellsOver(root: string, loader: () => Promise<PtyModule | null>): OwnerShells {
  promptFromTheProfile(root)
  return new OwnerShells({ folder: root, platform: process.platform, env: { PATH: process.env.PATH, HOME: root, SHELL: '/bin/sh', TERM: 'xterm-256color' } }, loader)
}

function datasetOf(html: string): Record<string, string> {
  const opening = /<div [^>]*data-terminal [^>]*>/.exec(html)![0]
  const pairs = [...opening.matchAll(/data-([\w-]+)="([^"]*)"/g)]
  return Object.fromEntries(pairs.map(([, name, value]) => [name!.replace(/-(\w)/g, (_, letter: string) => letter.toUpperCase()), value!.replace(/&\w+;|&#\d+;/g, entity => ESCAPES[entity] ?? entity)]))
}

type Listener = (event: Click) => void
interface Click { target: Node, stopped: boolean, stopPropagation: () => void }

class Node {
  readonly dataset: Record<string, string> = {}
  readonly children: Node[] = []
  readonly attributes = new Map<string, string>()
  readonly listeners: Listener[] = []
  parent: Node | null = null
  textContent = ''
  title = ''
  hidden = false
  className = ''
  onload: (() => void) | null = null
  onerror: ((error: unknown) => void) | null = null

  constructor(readonly tag: string, readonly marks: readonly string[] = []) {}

  matches(selector: string): boolean {
    return this.marks.includes(selector) || (selector === '.tab' && this.className === 'tab')
  }

  closest(selector: string): Node | null {
    return this.matches(selector) ? this : this.parent?.closest(selector) ?? null
  }

  querySelector(selector: string): Node | null {
    for (const child of this.children) {
      const found = child.matches(selector) ? child : child.querySelector(selector)
      if (found !== null)
        return found
    }
    return null
  }

  appendChild(child: Node): Node {
    child.parent = this
    this.children.push(child)
    return child
  }

  before(node: Node): void {
    node.parent = this.parent
    this.parent!.children.splice(this.parent!.children.indexOf(this), 0, node)
  }

  remove(): void {
    this.parent?.children.splice(this.parent.children.indexOf(this), 1)
  }

  setAttribute(name: string, value: string): void {
    this.attributes.set(name, String(value))
  }

  getAttribute(name: string): string | null {
    return this.attributes.get(name) ?? null
  }

  hasAttribute(name: string): boolean {
    return this.attributes.has(name)
  }

  toggleAttribute(name: string, force: boolean): void {
    if (force)
      this.attributes.set(name, '')
    else
      this.attributes.delete(name)
  }

  addEventListener(type: string, listener: Listener): void {
    if (type === 'click')
      this.listeners.push(listener)
  }
}

interface PlateWorld { block: Node, plate: Node, add: Node, tabs: Node, screens: Node, sockets: string[], click: (target: Node) => void }

function plateWorld(fetchShell: () => Promise<unknown>, xtermLoads: boolean): PlateWorld {
  const words = datasetOf(block(path.join(tmpdir(), 'repo')))
  const root = new Node('div', ['[data-terminal]'])
  Object.assign(root.dataset, words)
  const tabs = root.appendChild(new Node('div', ['[data-terminal-tabs]']))
  const add = tabs.appendChild(new Node('span', ['[data-terminal-add]']))
  add.dataset.liveAdd = '+'
  const plate = root.appendChild(new Node('span', ['[data-terminal-why]']))
  const screens = root.appendChild(new Node('div', ['[data-terminal-screens]']))
  const captured: Listener[] = []
  const sockets: string[] = []
  const head = new Node('head')
  class Terminal {
    cols = 80
    rows = 24
    loadAddon(): void {}
    open(): void {}
    write(): void {}
    onData(): void {}
    onResize(): void {}
  }
  class FitAddon {
    fit(): void {}
  }
  class WebSocket {
    readyState = 1
    onmessage: unknown = null
    onclose: unknown = null
    constructor(url: string) {
      sockets.push(url)
    }

    send(): void {}
  }
  const context: Record<string, unknown> = {
    BOARD_NAMES: { xterm: XTERM_ASSETS, terminal: TERMINAL_NAMES },
    location: { protocol: 'http:', search: `?${TOKEN_PARAMETER}=t0k`, pathname: `/${BOARD_FILE}`, hash: '', origin: `http://${TERMINAL_HOST}:5000` },
    history: { state: null, replaceState: () => {} },
    URLSearchParams,
    fetch: fetchShell,
    getComputedStyle: () => ({ getPropertyValue: () => '' }),
    FontFace: class {
      async load(): Promise<void> {}
    },
    WebSocket,
    document: {
      documentElement: new Node('html'),
      fonts: { add: () => {} },
      head: Object.assign(head, {
        appendChild: (child: Node) => {
          Node.prototype.appendChild.call(head, child)
          if (child.tag === 'script') {
            if (xtermLoads)
              Object.assign(context, { Terminal, FitAddon: { FitAddon } })
            void Promise.resolve().then(() => xtermLoads ? child.onload?.() : child.onerror?.(new Error(XTERM_ASSETS.script)))
          }
          return child
        },
      }),
      createElement: (tag: string) => new Node(tag),
      querySelectorAll: () => root.hasAttribute('data-terminal-served') ? [] : [root],
      addEventListener: (type: string, listener: Listener) => type === 'click' && captured.push(listener),
    },
  }
  context.window = context
  vm.runInNewContext(TERMINAL_SCRIPT, context)
  const click = (target: Node): void => {
    const event: Click = { target, stopped: false, stopPropagation: () => {
      event.stopped = true
    } }
    for (const listener of captured)
      listener(event)
    for (let at: Node | null = target; at !== null && !event.stopped; at = at.parent)
      at.listeners.forEach(listener => listener(event))
  }
  return { block: root, plate, add, tabs, screens, sockets, click }
}

function shellAnswer(status: number, body: unknown): () => Promise<unknown> {
  return async () => ({ status, ok: status === TERMINAL_STATUS.admitted, json: async () => body })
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
    for (const route of ['/', `/${BOARD_FILE}`, '/board-data.js', '/board-services.js', XTERM_ROUTES.script, XTERM_ROUTES.style]) {
      expect(await answer(server, route), route).toBe(TERMINAL_STATUS.unauthorized)
      expect(await answer(server, withToken(route), { host: 'evil.example' }), route).toBe(TERMINAL_STATUS.unauthorized)
      expect(await answer(server, withToken(route), { host: `localhost:${new URL(server.url).port}` }), route).toBe(TERMINAL_STATUS.unauthorized)
      expect(await answer(server, withToken(route), { 'sec-fetch-site': 'cross-site', 'origin': 'http://evil.example' }), route).toBe(TERMINAL_STATUS.unauthorized)
    }
    for (const file of PAGE_FILES)
      expect(await answer(server, withToken(`/${file}`)), file).toBe(TERMINAL_STATUS.admitted)
  })

  describe.runIf(LAB_RUNS)('in a real Chrome of the browser lab', () => {
    async function inTheLiveBoard(drive: (page: LabPage, rows: () => Promise<string>, root: string) => Promise<void>): Promise<void> {
      const { root, board, owner } = freshRoot()
      writeFileSync(path.join(board, BOARD_FILE), boardHtml(root))
      expect(servesLiveBoard(BARE, false, STALE_HOURS)).toBe(true)
      promptFromTheProfile(root)
      const shell = new OwnerShells({ folder: root, platform: process.platform, env: { PATH: process.env.PATH, HOME: root, SHELL: '/bin/sh', TERM: 'xterm-256color' } })
      const opening = await openOwnerTerminal({}, { ownerDirectory: owner, shell, inSession: () => false, page: boardPageFiles({ boardDirectory: board, xtermScript: xtermScriptFile(), fitScript: fitScriptFile(), fontFolder: terminalFontFolder() }) })
      if (opening.status !== 'started')
        throw new Error(`the live board did not start: ${opening.status}`)
      servers.push(opening.server)
      const browser = await (await labChromium()).launch({ headless: true })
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
        await page.locator('.xterm-helper-textarea').focus()
        await drive(page, rows, root)
        expect(errors).toEqual([])
      }
      finally {
        await browser.close()
      }
    }

    it('a click on plus in the live board answers with a shell prompt', async () => {
      await inTheLiveBoard(async (page, rows, root) => {
        expect(await page.locator('[data-terminal-tabs] .tab').allTextContents()).toEqual([`${path.basename(root)}${TERMINAL_CLOSE}`])
        await page.keyboard.type(ASKED)
        await page.keyboard.press('Enter')
        await expect.poll(async () => (await rows()).split(ASKED).at(-1) ?? '', { timeout: ANSWER_MS }).toContain(ANSWERED)
      })
    }, LAB_RUN_MS)

    it('ctrl-c typed into a running command reaches the shell', async () => {
      await inTheLiveBoard(async (page, rows) => {
        await page.keyboard.type(LONG_RUNNING)
        await page.keyboard.press('Enter')
        await expect.poll(rows, { timeout: ANSWER_MS }).toContain(LONG_RUNNING)
        await page.keyboard.press('Control+C')
        await page.keyboard.type(ASKED)
        await page.keyboard.press('Enter')
        await expect.poll(async () => (await rows()).split(ASKED).at(-1) ?? '', { timeout: ANSWER_MS }).toContain(ANSWERED)
      })
    }, LAB_RUN_MS)
  })

  it('the server started against a bus home serves the tokened board page the bus wrote', async () => {
    const { root, owner } = freshRoot()
    const busPath = path.join(root, BUS_FILE)
    expect(BOARD_SOURCE).toContain(`import { BOARD_FILE, boardDirectoryOf, REPO_PARAMETER } from '../../src/commands/board/server.js'`)
    expect(BOARD_SOURCE).toContain('path.join(directory, BOARD_FILE)')
    expect(READER_SOURCE).not.toMatch(/busDirOf|'board\.html'/)
    expect(SERVER_SOURCE).toContain('boardDirectory: boardDirectoryOf(busPathOfId(')
    expect(READER_SOURCE).toContain('busRoutes(homedir(), currentBusId(')
    writeFileSync(path.join(path.dirname(busPath), BOARD_FILE), '<html>the board the bus wrote</html>')
    const server = await startTerminalServer({ ownerDirectory: owner, port: 0, shell: NO_SHELL, inSession: () => false, page: boardPageFiles({ boardDirectory: boardDirectoryOf(busPath), xtermScript: xtermScriptFile() }) })
    servers.push(server)
    expect(await answer(server, new URL(server.pageUrl).pathname + new URL(server.pageUrl).search)).toBe(TERMINAL_STATUS.admitted)
  })

  it('each failure of plus gets its own line on the plate', async () => {
    const words = PLAIN_LORE.boardTerminal
    const failed = plateWorld(shellAnswer(TERMINAL_STATUS.failed, { shell: 'failed', reason: SERVER_REASON }), true)
    failed.click(failed.add)
    await expect.poll(() => failed.plate.textContent).toBe(words.shellFailed(SERVER_REASON))
    const assetless = plateWorld(shellAnswer(TERMINAL_STATUS.admitted, { shell: 'opened', id: 'one' }), false)
    assetless.click(assetless.add)
    await expect.poll(() => assetless.plate.textContent).toBe(words.xtermMissing)
    const unreachable = plateWorld(async () => {
      throw new TypeError('Failed to fetch')
    }, true)
    unreachable.click(unreachable.add)
    await expect.poll(() => unreachable.plate.textContent).toBe(words.unreachable(START))
    expect(new Set([words.shellFailed(SERVER_REASON), words.xtermMissing, words.unreachable(START)]).size).toBe(3)
  })

  it('a click on the first tab label of two shells shows its screen', async () => {
    const ids = ['first', 'second']
    const world = plateWorld(async () => shellAnswer(TERMINAL_STATUS.admitted, { shell: 'opened', id: ids.shift() })(), true)
    world.click(world.add)
    await expect.poll(() => world.screens.children.length).toBe(1)
    world.click(world.add)
    await expect.poll(() => world.screens.children.length).toBe(2)
    const [first, second] = world.tabs.children.filter(child => child.className === 'tab')
    const [firstScreen, secondScreen] = world.screens.children
    expect(second!.getAttribute('aria-selected')).toBe('true')
    world.click(first!)
    expect(first!.getAttribute('aria-selected')).toBe('true')
    expect(second!.getAttribute('aria-selected')).toBe('false')
    expect([firstScreen!.hidden, secondScreen!.hidden]).toEqual([false, true])
    expect(world.sockets.map(url => url.split('/').at(-1))).toEqual(['first', 'second'])
  })

  describe.runIf(PTY_RUNS)('a real node-pty copied as a fresh install', () => {
    it('a spawn-helper installed without the exec bit is made executable and a live shell opens', async () => {
      const copy = copiedNodePty()
      for (const helper of helpersOf(copy))
        chmodSync(helper, NOT_EXECUTABLE)
      expect(helpersOf(copy).length).toBeGreaterThan(0)
      expect(SPAWN_HELPER).toBe(SPAWN_HELPER_FILE)
      const { root } = freshRoot()
      const screen = await liveShell(shellsOver(root, nodePtyLoader(async () => ptyOf(copy), () => executableSpawnHelpers(copy, process.platform, process.arch))))
      for (const helper of helpersOf(copy))
        expect(statSync(helper).mode & EXECUTABLE, helper).toBe(EXECUTABLE)
      screen.type(`${ASKED}\r`)
      await expect.poll(() => screen.text.split(ASKED).at(-1) ?? '', { timeout: SHELL_ANSWER_MS }).toContain(ANSWERED)
      const cause = `EACCES: permission denied, chmod '${helpersOf(copy)[0]}'`
      const refusing: ShellPort = shellsOver(root, nodePtyLoader(async () => ptyOf(copy), () => ({ status: 'failed', reason: cause })))
      const server = await startTerminalServer({ ownerDirectory: freshRoot().owner, port: 0, shell: refusing, inSession: () => false })
      servers.push(server)
      const refused = await fetch(`${server.url}${SHELL_PATH}`, { method: 'POST', headers: { authorization: `${BEARER}${ownerTokenOf(path.dirname(server.tokenFile))}` } })
      expect(refused.status).toBe(TERMINAL_STATUS.failed)
      expect(await refused.json()).toEqual({ shell: 'failed', reason: cause })
    }, SHELL_ANSWER_MS * 3)
  })
})
