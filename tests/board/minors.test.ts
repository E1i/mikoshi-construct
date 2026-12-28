import type { BusDb, ReadOnlyBus } from '../../src/commands/cost/bus.js'
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import process from 'node:process'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, describe, expect, it } from 'vitest'
import { OWNER_WAIT_CLOSED } from '../../scripts/core/events/events.js'
import { CLOSED_WAIT, OPEN_WAIT, Rejection } from '../../scripts/core/events/stored-event.js'
import { roleStartQuestion } from '../../scripts/core/ports/bus-questions.js'
import { BOARD_PAGE_BUS } from '../../scripts/tests/bus/board-on-fake.js'
import { busOnFakeStore, OWNER_WAITS_TABLE } from '../../scripts/tests/bus/bus-fake.js'
import { BUS_CONTRACT, cardBusOnTheFake } from '../../scripts/tests/bus/merge-bench.js'
import { boardJson, glanceBus, printBoard, printLiveBoard, readBoard, runLiveBoard, showLiveBoard } from '../../src/commands/board/index.js'
import { BROWSER_OPENERS, browserFor, KEPT_BOARD_VARIABLE, openBrowser } from '../../src/commands/board/opener.js'
import { createUi } from '../../src/ui/console.js'
import { resolveTheme } from '../../src/ui/theme.js'

const { board: BOARD_BUS } = BOARD_PAGE_BUS
const { appendEvent, openBus } = busOnFakeStore(DatabaseSync, Rejection)

const NOW = new Date('2026-10-02T12:00:00.000Z')
const HOUR = 3_600_000
const NO_STDIN = (): string => ''
const LONG_TITLE = 'a pull request title that runs well past forty characters'

function at(offset: number): string {
  return new Date(NOW.getTime() + offset).toISOString()
}

function pr(number: number, title: string, state: string, statusCheckRollup: unknown, times: Record<string, string | null> = {}): unknown {
  return { number, title, state, createdAt: at(-3 * HOUR), closedAt: null, mergedAt: null, statusCheckRollup, ...times }
}

function withPrs(prs: unknown[]): { dir: string, file: string } {
  const dir = mkdtempSync(path.join(tmpdir(), 'construct-board-minors-'))
  const file = path.join(dir, 'prs.json')
  writeFileSync(file, JSON.stringify(prs))
  return { dir, file }
}

function read(prs: unknown[]): ReturnType<typeof readBoard> {
  const { dir, file } = withPrs(prs)
  return readBoard(dir, BOARD_BUS, { all: false, staleHours: 4, prs: file, readStdin: NO_STDIN, now: NOW })
}

function render(prs: unknown[]): { lines: string[], exit: number } {
  const lines: string[] = []
  const ui = createUi(resolveTheme({ plain: true }), text => lines.push(text.replace(/\n$/, '')))
  const exit = printBoard(ui, read(prs))
  return { lines, exit }
}

function tasks(lines: string[]): string[] {
  return lines.filter(line => line.startsWith('│')).slice(1).map(line => line.split('│')[1]!.trim())
}

describe('board minors of #444', () => {
  it('keeps a pull request title whole in the table, the merged line and --json', () => {
    const prs = [pr(1, LONG_TITLE, 'OPEN', []), pr(2, LONG_TITLE, 'MERGED', [], { mergedAt: at(-HOUR) })]
    const { lines } = render(prs)
    expect(tasks(lines)).toEqual([`#1 ${LONG_TITLE}`])
    expect(lines).toContain(`merged: #2 ${LONG_TITLE}`)
    expect((boardJson(read(prs)).rows as Array<{ task: string }>).map(row => row.task)).toEqual([`#1 ${LONG_TITLE}`, `#2 ${LONG_TITLE}`])
  })

  it('reads a null inside statusCheckRollup as an unreadable --prs and still shows the board', () => {
    const { lines, exit } = render([pr(1, 'one', 'OPEN', [null])])
    expect(exit).toBe(0)
    expect(lines.join('\n')).toMatch(/prs .*prs\.json: unreadable \(entry 1 has a statusCheckRollup .*\)/)
  })

  it('sorts a time ahead of now as the newest in its bucket, not the oldest', () => {
    const prs = [pr(1, 'ahead', 'OPEN', [], { createdAt: at(2 * HOUR) }), pr(2, 'behind', 'OPEN', [], { createdAt: at(-HOUR) })]
    expect(tasks(render(prs).lines)).toEqual(['#2 behind', '#1 ahead'])
  })

  it('carries no reading or item field that nothing reads', () => {
    const reading = read([pr(1, 'one', 'OPEN', [])])
    expect(Object.keys(reading).sort()).toEqual(['all', 'bus', 'filler', 'gateRuns', 'geek', 'header', 'heal', 'implement', 'ledger', 'ledgerPresent', 'mutations', 'prs', 'view'])
    expect(Object.keys(reading.view.rows[0]!)).not.toContain('number')
  })

  it('exports from items and table only what another module imports', async () => {
    expect(Object.keys(await import('../../src/commands/board/items.js')).sort()).toEqual(['NO_NEXT', 'ladderItems', 'prItems'])
    expect(Object.keys(await import('../../src/commands/board/table.js')).sort()).toEqual(['formatAge', 'tableLines'])
  })
})

const PROGRAM_SOURCE = readFileSync(path.resolve(import.meta.dirname, '../../src/command-tree.ts'), 'utf8')

describe('construct board with no flag opens the live board in the browser', () => {
  const PAGE = 'http://127.0.0.1:4100/board.html?token=t'
  const server = { url: 'http://127.0.0.1:4100', pageUrl: PAGE, tokenFile: '/owner/board-terminal.token' }

  function printed(status: 'started' | 'running', browser: 'opened' | 'no-opener' | 'not-loopback' | 'kept'): string[] {
    const lines: string[] = []
    const ui = createUi(resolveTheme({ plain: true }), text => lines.push(text.replace(/\n$/, '')))
    const opening = status === 'started' ? { status, server: { ...server, close: async () => {} } } : { status, server }
    printLiveBoard(ui, opening as Parameters<typeof printLiveBoard>[1], browser, '/repo')
    return lines
  }

  it('a started server prints where it listens, that the browser opens, the address and where a shell opens', () => {
    const words = createUi(resolveTheme({ plain: true }), () => {}).lore.boardTerminal
    expect(printed('started', 'opened')).toEqual([words.listening(server.url, server.tokenFile), words.opened, words.openPage(PAGE), words.shellIn('/repo', words.ptyInstall)])
  })

  it('a server that already runs says so and prints no shell line', () => {
    const words = createUi(resolveTheme({ plain: true }), () => {}).lore.boardTerminal
    expect(printed('running', 'opened')).toEqual([words.running(server.url), words.opened, words.openPage(PAGE)])
    expect(printed('running', 'no-opener')).toEqual([words.running(server.url), words.noOpener(process.platform), words.openPage(PAGE)])
  })

  it('opens only the 127.0.0.1 address, through the named opener of the platform, with no shell and nothing else', () => {
    const calls: Array<{ program: string, args: string[], shell: boolean }> = []
    const spawner = (program: string, args: string[], options: { shell: false }) => {
      calls.push({ program, args, shell: options.shell })
      return { unref: () => {}, once: () => {} }
    }
    expect(BROWSER_OPENERS).toEqual({ darwin: 'open', linux: 'xdg-open' })
    expect(openBrowser(PAGE, 'darwin', spawner)).toBe('opened')
    expect(openBrowser(PAGE, 'linux', spawner)).toBe('opened')
    expect(openBrowser(PAGE, 'win32', spawner)).toBe('no-opener')
    expect(openBrowser('http://evil.example/board.html?token=t', 'darwin', spawner)).toBe('not-loopback')
    expect(openBrowser('http://127.0.0.1.evil.example:80/', 'darwin', spawner)).toBe('not-loopback')
    expect(openBrowser('http://127.0.0.1:80@evil.example/', 'darwin', spawner)).toBe('not-loopback')
    expect(calls).toEqual([{ program: 'open', args: [PAGE], shell: false }, { program: 'xdg-open', args: [PAGE], shell: false }])
  })

  it('keeps an error listener on the opener, so a missing opener program does not kill the board server', () => {
    const listeners: Array<{ event: string, listener: () => void }> = []
    const spawner = () => ({ unref: () => {}, once: (event: 'error', listener: () => void) => listeners.push({ event, listener }) })
    expect(openBrowser(PAGE, 'linux', spawner)).toBe('opened')
    expect(listeners.map(entry => entry.event)).toEqual(['error'])
    expect(() => listeners[0]!.listener()).not.toThrow()
  })

  it('a bare construct board opens its tokened page, and a board the factory keeps opens none', () => {
    const opened: string[] = []
    const open = (pageUrl: string) => {
      opened.push(pageUrl)
      return 'opened' as const
    }
    const lines: string[] = []
    const ui = createUi(resolveTheme({ plain: true }), text => lines.push(text.replace(/\n$/, '')))
    const words = ui.lore.boardTerminal
    showLiveBoard(ui, { status: 'running', server }, {}, open)
    expect(opened).toEqual([PAGE])
    expect(lines).toContain(words.opened)
    lines.length = 0
    showLiveBoard(ui, { status: 'running', server }, { [KEPT_BOARD_VARIABLE]: '1' }, open)
    expect(opened).toEqual([PAGE])
    expect(lines).toEqual([words.running(server.url), words.openPage(PAGE)])
    expect(browserFor({ [KEPT_BOARD_VARIABLE]: '1' }, PAGE, open)).toBe('kept')
  })

  it('the bare construct board serves and opens with the one real environment it was handed', async () => {
    const served: NodeJS.ProcessEnv[] = []
    const opened: string[] = []
    const ui = createUi(resolveTheme({ plain: true }), () => {})
    const serve = async (env: NodeJS.ProcessEnv) => {
      served.push(env)
      return { status: 'running' as const, server }
    }
    const open = (pageUrl: string) => {
      opened.push(pageUrl)
      return 'opened' as const
    }
    const owner = { HOME: '/home/owner' }
    const outside = () => false
    await runLiveBoard(ui, owner, '/owner', outside, serve, open)
    expect(served).toEqual([owner])
    expect(opened).toEqual([PAGE])
    await runLiveBoard(ui, { [KEPT_BOARD_VARIABLE]: '1' }, '/owner', outside, serve, open)
    expect(opened).toEqual([PAGE])
    const refusing = async () => ({ status: 'refused' }) as Awaited<ReturnType<typeof runLiveBoard>>
    const refused = await runLiveBoard(ui, owner, '/owner', outside, refusing, open)
    expect(refused.status).toBe('refused')
    expect(opened).toEqual([PAGE])
    expect(PROGRAM_SOURCE).toMatch(/runLiveBoard\(screen, process\.env, /)
    expect(PROGRAM_SOURCE).not.toMatch(/showLiveBoard\(/)
  })
})

describe('a glance at another bus reads its newest event and its open owner waits in one counting read', () => {
  const DB = {} as BusDb
  const opened: ReadOnlyBus = (_busPath, read) => read(DB)
  const buses: BusDb[] = []

  afterEach(() => {
    buses.splice(0).forEach(db => db.close())
  })

  it('makes one read of the bus and takes the newest event time and the open owner-wait count from it', () => {
    const asked: unknown[] = []
    expect(glanceBus('/bus.db', (db: BusDb) => {
      asked.push(db)
      return { newest: at(0), waits: 2 }
    }, opened)).toEqual({ lastAtMs: NOW.getTime(), waits: 2 })
    expect(asked).toEqual([DB])
  })

  it('reads an empty or unreadable bus as not live, with no waits', () => {
    expect(glanceBus('/bus.db', () => ({ newest: null, waits: 3 }), opened)).toEqual({ lastAtMs: null, waits: 0 })
    expect(glanceBus('/bus.db', () => ({ newest: at(0), waits: 2 }), () => {
      throw new Error('no such table: owner_waits')
    })).toEqual({ lastAtMs: null, waits: 0 })
  })

  it('counts open the waits the full board read lists: stored open, less the ones an event closed', () => {
    const db = openBus(':memory:')
    buses.push(db)
    const ask = (text: string): string => BUS_CONTRACT.openOwnerWait(db, [], at(0), 'policy', { need: 'command', question: roleStartQuestion(text), command: `pnpm ${text}` })
    const waits = [ask('first'), ask('second'), ask('third')]
    const [, closedByEvent, closedInTable] = waits
    const close = (ts: string, id: string, request: number): boolean => appendEvent(db, { ts, type: OWNER_WAIT_CLOSED, actor: 'owner', cardId: null, pr: null, head: null, dedupeKey: `${OWNER_WAIT_CLOSED}:${id}:${request}`, payload: { id, answer: 'done', request }, legacy: false })
    expect([close(at(1), closedByEvent!, 1), close(at(2), closedInTable!, 2)]).toEqual([true, true])
    const stored = db.prepare(`INSERT INTO ${OWNER_WAITS_TABLE} (id, need, text, state, opened_at, event_id) VALUES (?, 'command', ?, ?, ?, 1)`)
    waits.forEach(id => stored.run(id!, id!, id === closedInTable ? CLOSED_WAIT : OPEN_WAIT, at(0)))
    const glanced = BOARD_BUS.glance(db)
    expect(glanced.waits).toBe(cardBusOnTheFake(db).openOwnerWaits().length)
    expect(glanced).toEqual({ newest: at(2), waits: 1 })
  })
})
