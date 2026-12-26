import { readFileSync } from 'node:fs'
import path from 'node:path'
import vm from 'node:vm'
import { describe, expect, it } from 'vitest'
import { TOKEN_PARAMETER, XTERM_ROUTES } from '../../../src/commands/board/server.js'
import { CYRILLIC_RANGE, TERMINAL_FONT, TERMINAL_NAMES, TERMINAL_SCRIPT, TERMINAL_THEME } from '../../cli/board-page/miko-panel.js'

const STYLE = readFileSync(path.resolve(import.meta.dirname, '../../cli/board-page/style.css'), 'utf8')
const ROOT_BLOCK = /:root \{\n([\s\S]*?)\n\}/.exec(STYLE)![1]!
const ORIGIN = 'http://127.0.0.1:4100'
const XTERM_MISSING = 'xterm is missing'
const NORMAL_COLOURS = ['black', 'red', 'green', 'yellow', 'blue', 'magenta', 'cyan', 'white']
const EXPECTED_TOKENS = {
  background: '--void',
  foreground: '--ok',
  cursor: '--amber',
  black: '--off',
  red: '--signal',
  green: '--ok-bright',
  yellow: '--amber',
  blue: '--terminal-blue',
  magenta: '--terminal-magenta',
  cyan: '--daemon-on',
  white: '--text',
  brightBlack: '--dim',
  brightRed: '--signal',
  brightGreen: '--ok-bright',
  brightYellow: '--amber',
  brightBlue: '--terminal-blue',
  brightMagenta: '--terminal-magenta',
  brightCyan: '--daemon-on',
  brightWhite: '--text',
}
const BRIGHTER = /^oklch\(from var\(--ok\) calc\(l \+ ([\d.]+)\) calc\(c \* ([\d.]+)\) h\)$/

function bright(name: string): string {
  return `bright${name[0]!.toUpperCase()}${name.slice(1)}`
}

function boardTokens(): Map<string, string> {
  return new Map([...ROOT_BLOCK.matchAll(/^ {2}(--[\w-]+): (.*);$/gm)].map(([, name, value]) => [name!, value!]))
}

interface TerminalOptions { cursorBlink: boolean, fontFamily: string, theme: Record<string, string> }
interface FakeNode { dataset: Record<string, string>, textContent: string, hidden: boolean, clientWidth: number, clientHeight: number, onload?: () => void, src?: string }

function node(): FakeNode & Record<string, unknown> {
  const attributes = new Set<string>()
  return {
    dataset: {},
    textContent: '',
    hidden: false,
    clientWidth: 640,
    clientHeight: 320,
    appendChild: () => {},
    before: () => {},
    remove: () => {},
    addEventListener: () => {},
    setAttribute: (name: string) => attributes.add(name),
    hasAttribute: (name: string) => attributes.has(name),
    toggleAttribute: () => {},
  }
}

class FakeFace {
  settle = (): void => {}
  fail = (): void => {}
  constructor(readonly family: string, readonly source: string, readonly descriptors: Record<string, string>) {}

  load(): Promise<FakeFace> {
    return new Promise((resolve, reject) => {
      this.settle = () => resolve(this)
      this.fail = () => reject(new Error(this.source))
    })
  }
}

async function settled(): Promise<void> {
  await new Promise(resolve => setImmediate(resolve))
}

function board(tokens: Map<string, string>, withFontFace = true) {
  const log: string[] = []
  const options: TerminalOptions[] = []
  const faces: FakeFace[] = []
  const added: FakeFace[] = []
  const root = node()
  const plate = node()
  const add = node()
  const parts: Record<string, unknown> = { '[data-terminal-why]': plate, '[data-terminal-add]': add, '[data-terminal-screens]': node() }
  const block = { ...node(), dataset: { xtermMissing: XTERM_MISSING, linkLive: '', linkReconnecting: '', linkLost: '' }, querySelector: (selector: string) => parts[selector] ?? null }
  add.closest = (selector: string) => selector === '[data-terminal]' ? block : selector === '[data-terminal-add]' ? add : null
  const clicks: ((event: unknown) => void)[] = []
  let opened = 0
  class Terminal {
    cols = 80
    rows = 24
    constructor(given: TerminalOptions) {
      options.push(given)
    }

    loadAddon(): void {}
    open(): void {
      log.push('open')
    }

    write(): void {}
    onData(): void {}
    onResize(): void {}
  }
  class FitAddon {
    fit(): void {
      log.push('fit')
    }
  }
  const context: Record<string, unknown> = {
    BOARD_NAMES: { xterm: XTERM_ROUTES, terminal: TERMINAL_NAMES },
    location: { protocol: 'http:', origin: ORIGIN, pathname: '/board.html', search: `?${TOKEN_PARAMETER}=t`, hash: '' },
    history: { state: null, replaceState: () => {} },
    URLSearchParams,
    setTimeout: () => 0,
    clearTimeout: () => {},
    fetch: async () => ({ status: 200, ok: true, json: async () => ({ id: `shell-${++opened}` }) }),
    WebSocket: class {},
    Terminal,
    FitAddon: { FitAddon },
    getComputedStyle: (element: unknown) => ({ getPropertyValue: (name: string) => element === root ? ` ${tokens.get(name) ?? ''} ` : 'not the root' }),
    ...(withFontFace
      ? { FontFace: class extends FakeFace {
          constructor(family: string, source: string, descriptors: Record<string, string>) {
            super(family, source, descriptors)
            faces.push(this)
          }
        } }
      : {}),
    document: {
      documentElement: root,
      fonts: { add: (face: FakeFace) => added.push(face) },
      head: { appendChild: (child: FakeNode) => queueMicrotask(() => child.onload?.()) },
      createElement: () => node(),
      querySelectorAll: () => [],
      addEventListener: (type: string, listener: (event: unknown) => void) => type === 'click' && clicks.push(listener),
    },
  }
  context.window = context
  vm.runInNewContext(TERMINAL_SCRIPT, context)
  const plus = async (): Promise<void> => {
    clicks.forEach(listener => listener({ target: add, stopPropagation: () => {} }))
    await settled()
  }
  return { plus, options, faces, added, log, plate }
}

async function openedWith(tokens: Map<string, string>) {
  const page = board(tokens)
  await page.plus()
  page.faces.forEach(face => face.settle())
  await settled()
  return page
}

function oklabOf(hex: string): [number, number, number] {
  const [r, g, b] = [1, 3, 5].map(at => Number.parseInt(hex.slice(at, at + 2), 16) / 255).map(value => value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4) as [number, number, number]
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b)
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b)
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b)
  return [0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s, 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s, 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s]
}

function linearOf([lightness, a, b]: [number, number, number]): number[] {
  const l = (lightness + 0.3963377774 * a + 0.2158037573 * b) ** 3
  const m = (lightness - 0.1055613458 * a - 0.0638541728 * b) ** 3
  const s = (lightness - 0.0894841775 * a - 1.291485548 * b) ** 3
  return [4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s, -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s, -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s]
}

describe('the terminal of the board wears the colours of the board', () => {
  it('the terminal theme is read from the tokens of the page and follows a changed token', async () => {
    const tokens = boardTokens()
    const page = await openedWith(tokens)
    expect(page.options[0]!.cursorBlink).toBe(true)
    expect({ ...page.options[0]!.theme }).toEqual(Object.fromEntries(Object.entries(EXPECTED_TOKENS).map(([slot, token]) => [slot, tokens.get(token)])))
    tokens.set('--signal', '#123456')
    await page.plus()
    expect(page.options[1]!.theme.red).toBe('#123456')
    expect(page.options[1]!.theme.brightRed).toBe('#123456')
    expect(page.options[0]!.theme.red).not.toBe('#123456')
    expect(TERMINAL_SCRIPT).not.toMatch(/#[0-9a-f]{3,8}\b|\b(?:rgb|hsl|oklch)a?\(/i)
    expect(STYLE).toContain('.tty-screens { position: relative; min-block-size: 12rem; background: var(--void); }')
  })

  it('every one of the 16 ANSI colours is set from a token of the board', async () => {
    const slots = [...NORMAL_COLOURS, ...NORMAL_COLOURS.map(bright)]
    expect(slots).toHaveLength(16)
    expect(TERMINAL_THEME).toEqual(EXPECTED_TOKENS)
    const tokens = boardTokens()
    const { theme } = (await openedWith(tokens)).options[0]!
    for (const slot of slots)
      expect(theme[slot], slot).toMatch(/^(?:#[0-9a-f]{6}|oklch\(.+\))$/)
    for (const name of NORMAL_COLOURS.filter(colour => colour !== 'black'))
      expect(theme[bright(name)], name).toBe(theme[name])
    expect(theme.brightBlack).toBe(tokens.get('--dim'))
    expect([theme.blue, theme.magenta]).toEqual(['#6ea8ff', '#c58cff'])
  })

  it('green is a lighter colour computed from --ok and differs from the normal text', () => {
    const tokens = boardTokens()
    expect(TERMINAL_THEME.green).not.toBe(TERMINAL_THEME.foreground)
    expect(STYLE).toContain('@property --ok-bright { syntax: "<color>"; inherits: true;')
    const [, lighter, chroma] = BRIGHTER.exec(tokens.get('--ok-bright')!)!
    expect(Number(lighter)).toBeGreaterThanOrEqual(0.1)
    expect(Number(chroma)).toBeLessThan(1)
    const [l, a, b] = oklabOf(tokens.get('--ok')!)
    const channels = linearOf([l + Number(lighter), a * Number(chroma), b * Number(chroma)])
    expect(channels.every(channel => channel >= 0 && channel <= 1), String(channels)).toBe(true)
  })
})

describe('the terminal of the board is drawn in Martian Mono', () => {
  it('the terminal is opened and fitted only after both fonts are loaded', async () => {
    const tokens = boardTokens()
    const page = board(tokens)
    await page.plus()
    expect(page.faces.map(face => [face.family, face.source, { ...face.descriptors }])).toEqual([
      [TERMINAL_FONT, `url(${XTERM_ROUTES.fontLatin})`, { weight: '400' }],
      [TERMINAL_FONT, `url(${XTERM_ROUTES.fontCyrillic})`, { weight: '400', unicodeRange: CYRILLIC_RANGE }],
    ])
    expect(CYRILLIC_RANGE).toBe('U+0301, U+0400-045F, U+0490-0491, U+04B0-04B1, U+2116')
    expect(page.log).toEqual([])
    page.faces[0]!.settle()
    await settled()
    expect(page.log).toEqual([])
    page.faces[1]!.settle()
    await settled()
    expect(page.added).toEqual(page.faces)
    expect(page.log).toEqual(['open', 'fit'])
    expect(page.options[0]!.fontFamily).toBe(`"Martian Mono", ${tokens.get('--font-mono')}`)
  })

  it('a font that does not load leaves a working terminal in the mono stack of the board', async () => {
    for (const failing of [0, 1]) {
      const page = board(boardTokens())
      await page.plus()
      page.faces[failing]!.fail()
      await settled()
      expect(page.log).toEqual([])
      page.faces[1 - failing]!.settle()
      await settled()
      expect(page.log).toEqual(['open', 'fit'])
      expect(page.added).toEqual([])
      expect(page.plate.textContent).toBe('')
      expect(page.options[0]!.fontFamily).toContain(boardTokens().get('--font-mono'))
    }
    const older = board(boardTokens(), false)
    await older.plus()
    expect(older.log).toEqual(['open', 'fit'])
    expect(older.plate.textContent).toBe('')
  })
})
