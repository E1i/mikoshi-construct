import type { ChildProcess } from 'node:child_process'
import type { CardDetail } from '../../scripts/cli/board-page.js'
import type { BusCard } from '../../src/commands/board/bus.js'
import type { CardDropBus, DropAnswer } from '../../src/commands/board/card-drop.js'
import type { CardDropPort, TerminalServer } from '../../src/commands/board/server.js'
import { Buffer } from 'node:buffer'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import process from 'node:process'
import { DatabaseSync } from 'node:sqlite'
import { Readable } from 'node:stream'
import vm from 'node:vm'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { TERMINAL_NAMES, TERMINAL_SCRIPT, XTERM_ASSETS } from '../../scripts/cli/board-page/miko-panel.js'
import { cardDialogHtml } from '../../scripts/cli/board-page/runs-html.js'
import { ownerMoveCommand } from '../../scripts/core/command-registry/owner-commands.js'
import { ANSWER_SOURCE } from '../../scripts/core/decisions/inbox.js'
import { REQUEST_REFUSED, WINDOW_REQUEST } from '../../scripts/core/events/events.js'
import { Rejection } from '../../scripts/core/events/stored-event.js'
import { ownerDropAsked } from '../../scripts/owner/answer-process.js'
import { invokerOf, OWNER_CHANNEL_HOME, ownerChannelOfBus } from '../../scripts/owner/channel.js'
import { busOnFakeStore, windowRequestBusOnFakeStore } from '../../scripts/tests/bus/bus-fake.js'
import { BUS_CONTRACT, cardBusOnTheFake, LAUNCH_BUS } from '../../scripts/tests/bus/merge-bench.js'
import { requestRepositoryOn } from '../../scripts/tests/bus/window-requests-on.js'
import { requestFromWindow } from '../../scripts/window/window-requests.js'
import { cardDropsOn } from '../../src/commands/board/card-drop.js'
import { KEPT_BOARD_VARIABLE } from '../../src/commands/board/opener.js'
import { BEARER, DROP_PATH, inAWindowOrCardSession, NO_SHELL, oneBoard, OWNER_PORT_FILE, OWNER_TOKEN_FILE, startTerminalServer, terminalHandler } from '../../src/commands/board/server.js'
import { importReach } from '../../src/detect/entry-points.js'
import { LORE, PLAIN_LORE } from '../../src/ui/lore/index.js'

const WINDOW_REQUEST_BUS = windowRequestBusOnFakeStore(Rejection, { contract: BUS_CONTRACT, cardBusOf: cardBusOnTheFake, launch: LAUNCH_BUS })
const { openBus, appendEvent } = busOnFakeStore(DatabaseSync, Rejection)
const PACKAGE = path.resolve(import.meta.dirname, '../..')
const BOARD_SERVER_ROOT = path.join(PACKAGE, 'scripts', 'cli', 'board-server-root.ts')
const REPO = 'owner--shown'
const OTHER = 'owner--other'
const CARD = 3036
const REASON = 'not needed <now>'
const NOW = new Date('2026-12-22T10:00:00.000Z')
const PATIENCE = { withinMs: 30, everyMs: 5 }
const TURNS = 20
const ROOT_STARTS_WITHIN_MS = 60_000

const servers: TerminalServer[] = []
const children: ChildProcess[] = []
const homes: string[] = []

afterEach(async () => {
  for (const server of servers.splice(0))
    await server.close()
  for (const child of children.splice(0)) {
    if (child.exitCode === null && child.signalCode === null && child.kill('SIGKILL'))
      await once(child, 'exit')
  }
  for (const home of homes.splice(0))
    rmSync(home, { recursive: true, force: true })
})

function busOf(at: string, repo: string): string {
  return path.join(at, '.construct', repo, 'bus.db')
}

function home(): string {
  const made = mkdtempSync(path.join(tmpdir(), 'card-drop-'))
  homes.push(made)
  for (const repo of [REPO, OTHER]) {
    mkdirSync(path.dirname(busOf(made, repo)), { recursive: true })
    openBus(busOf(made, repo)).close()
  }
  return made
}

function onBus<Result>(at: string, repo: string, read: (db: DatabaseSync) => Result): Result {
  const db = openBus(busOf(at, repo))
  try {
    return read(db)
  }
  finally {
    db.close()
  }
}

function dropBus(at: string, answers: () => DropAnswer | null): CardDropBus {
  return {
    ask: (busPath, card, reason) => {
      const db = openBus(busPath)
      try {
        const requests = requestRepositoryOn(db, WINDOW_REQUEST_BUS)
        return ownerDropAsked((ts, session, request) => requestFromWindow(requests, ts, session, request), ownerChannelOfBus(at, busPath), NOW, card, reason)
      }
      finally {
        db.close()
      }
    },
    answerTo: answers,
  }
}

function storedRequests(db: DatabaseSync): { id: number, payload: Record<string, unknown> }[] {
  return (db.prepare('SELECT id, payload FROM events WHERE type = ?').all(WINDOW_REQUEST) as { id: number, payload: string }[]).map(row => ({ id: row.id, payload: JSON.parse(row.payload) as Record<string, unknown> }))
}

function requestsIn(at: string, repo: string): Record<string, unknown>[] {
  return onBus(at, repo, db => storedRequests(db).map(({ payload }) => payload))
}

function wordsIn(at: string, repo: string): string[] {
  const channel = ownerChannelOfBus(at, busOf(at, repo))
  return existsSync(channel) ? readdirSync(channel).map(name => readFileSync(path.join(channel, name), 'utf8').split('\n')[1]!) : []
}

async function served(at: string, drops?: CardDropPort): Promise<{ url: string, owner: Record<string, string> }> {
  const server = await startTerminalServer({ ownerDirectory: path.join(at, OWNER_CHANNEL_HOME), port: 0, shell: NO_SHELL, inSession: inAWindowOrCardSession(env => invokerOf(env, null)), routes: { current: OTHER, refused: repo => repo !== REPO && repo !== OTHER, pageOf: () => () => null }, ...(drops === undefined ? {} : { drops }) })
  servers.push(server)
  return { url: `${server.url}${DROP_PATH}`, owner: { authorization: `${BEARER}${readFileSync(server.tokenFile, 'utf8').trim()}` } }
}

async function servedByTheRoot(at: string): Promise<{ url: string, owner: Record<string, string> }> {
  const child = spawn(process.execPath, ['--import', 'tsx', BOARD_SERVER_ROOT], { cwd: PACKAGE, env: { PATH: process.env.PATH, TMPDIR: process.env.TMPDIR, HOME: at, [KEPT_BOARD_VARIABLE]: '1' }, stdio: ['ignore', 'ignore', 'pipe'] })
  children.push(child)
  let said = ''
  child.stderr!.on('data', chunk => said += String(chunk))
  const read = (name: string): string => readFileSync(path.join(at, OWNER_CHANNEL_HOME, name), 'utf8').trim()
  const port = await vi.waitFor(() => {
    if (child.exitCode !== null)
      throw new Error(`the root exited ${child.exitCode}: ${said}`)
    const written = read(OWNER_PORT_FILE)
    expect(written).toMatch(/^\d+$/)
    return written
  }, { timeout: ROOT_STARTS_WITHIN_MS, interval: 50 })
  return { url: `http://127.0.0.1:${port}${DROP_PATH}`, owner: { authorization: `${BEARER}${read(OWNER_TOKEN_FILE)}` } }
}

async function posted(url: string, headers: Record<string, string>, body: string = JSON.stringify({ card: CARD, reason: REASON })): Promise<{ status: number, body: Record<string, unknown> }> {
  const answered = await fetch(url, { method: 'POST', headers, body })
  return { status: answered.status, body: await answered.json() as Record<string, unknown> }
}

function card(stage: BusCard['stage'], closed = false, id = CARD, depends = '—'): BusCard {
  return { id, state: null, stage, lane: null, line: `#${id} drop-me [implement/construct/S/cheap/owner] · depends ${depends} · blocks —`, since: NOW.toISOString(), body: true, closed, closedAt: null }
}

function dialogOf(shown: BusCard, others: readonly BusCard[] = []): string {
  const detail: CardDetail = { contract: null, chain: null, pr: null, witnessTable: null, runs: null }
  return cardDialogHtml(shown, detail, { details: new Map(), facts: { cards: [shown, ...others], matrices: [] }, repository: null } as unknown as Parameters<typeof cardDialogHtml>[2])
}

async function handled(drops: CardDropPort | undefined, headers: Record<string, string>, body: string): Promise<{ status: number, body: unknown }> {
  const handler = terminalHandler('secret', NO_SHELL, inAWindowOrCardSession(env => invokerOf(env, null)), { version: '1.0.0', stop: () => {} }, undefined, oneBoard(), drops)
  const request = Object.assign(Readable.from([Buffer.from(body)]), { method: 'POST', url: DROP_PATH, headers, socket: { localPort: 4242 } })
  const answered = { status: 0, body: '' }
  const response = { writeHead: (status: number) => answered.status = status, end: (text: string) => answered.body = text }
  await handler(request as unknown as Parameters<typeof handler>[0], response as unknown as Parameters<typeof handler>[1])
  return { status: answered.status, body: JSON.parse(answered.body) }
}

describe('the board drops a card on the word of the owner', () => {
  it('the drop route judges the caller and the body before the port, with no socket opened', async () => {
    const asked: unknown[] = []
    const drops: CardDropPort = { drop: async (...given) => {
      asked.push(given)
      return { status: 'refused', reason: 'owner.stop comes first' }
    } }
    const owner = { authorization: `${BEARER}secret` }
    const body = JSON.stringify({ card: CARD, reason: REASON })
    expect(await handled(drops, {}, body)).toEqual({ status: 401, body: { refused: 'token' } })
    expect(await handled(drops, { ...owner, 'construct-card': String(CARD) }, body)).toEqual({ status: 403, body: { refused: 'session' } })
    expect(await handled(drops, owner, JSON.stringify({ card: CARD }))).toMatchObject({ status: 400, body: { refused: 'body' } })
    expect(asked).toEqual([])
    expect(await handled(undefined, owner, body)).toEqual({ status: 501, body: { drop: 'absent' } })
    expect(await handled(drops, owner, body)).toEqual({ status: 409, body: { refused: 'drop', reason: 'owner.stop comes first' } })
    expect(asked).toEqual([[null, CARD, REASON]])
  })

  it('the command line of the package reaches the drop module by its imports', () => {
    expect(importReach(PACKAGE, ['src/cli.ts'])).toContain('src/commands/board/card-drop.ts')
  })

  it('the drop route writes the word of the owner and the owner.drop request with the owner token, and refuses an agent session and a missing token', async () => {
    const at = home()
    const { url, owner } = await served(at, cardDropsOn(at, dropBus(at, () => ({ done: true, detail: 'dropped' })), PATIENCE))
    const shown = `${url}?repo=${REPO}`
    expect(await posted(shown, {})).toEqual({ status: 401, body: { refused: 'token' } })
    expect(await posted(shown, { authorization: `${BEARER}wrong` })).toEqual({ status: 401, body: { refused: 'token' } })
    const sessions: Record<string, string>[] = [{ 'construct-card': String(CARD) }, { 'miko-window': '1' }]
    for (const marks of sessions)
      expect(await posted(shown, { ...owner, ...marks })).toEqual({ status: 403, body: { refused: 'session' } })
    expect(await posted(`${url}?repo=elsewhere`, owner)).toEqual({ status: 403, body: { refused: 'repo' } })
    for (const bad of ['', '{', 'null', JSON.stringify({ card: CARD }), JSON.stringify({ card: CARD, reason: ' ' }), JSON.stringify({ card: '1', reason: 'x' }), JSON.stringify({ card: 0, reason: 'x' }), JSON.stringify({ card: 1.5, reason: 'x' }), JSON.stringify({ card: CARD, reason: 'x'.repeat(20_000) })])
      expect((await posted(shown, owner, bad)).status, bad.slice(0, 40)).toBe(400)
    expect((await fetch(shown, { headers: owner })).status).toBe(405)
    expect([requestsIn(at, REPO), wordsIn(at, REPO)]).toEqual([[], []])

    expect(await posted(shown, owner)).toEqual({ status: 200, body: { drop: 'dropped', request: expect.any(Number) } })
    expect(requestsIn(at, REPO)).toEqual([expect.objectContaining({ kind: 'owner.drop', card: CARD, reason: REASON, from: ANSWER_SOURCE })])
    expect(wordsIn(at, REPO)).toEqual([ownerMoveCommand('drop', CARD)])
    expect([requestsIn(at, OTHER), wordsIn(at, OTHER)]).toEqual([[], []])
  })

  it('answers with the refusal of the bus, says when the bus has not answered yet, and writes nothing without a bus', async () => {
    const at = home()
    let turns = 0
    const refusing = await served(at, cardDropsOn(at, dropBus(at, () => {
      turns += 1
      if (turns === 1)
        throw new Error('database is locked')
      return turns < 3 ? null : { done: false, detail: 'owner.stop comes first' }
    }), { withinMs: 5_000, everyMs: 1 }))
    expect(await posted(refusing.url, refusing.owner)).toEqual({ status: 409, body: { refused: 'drop', reason: 'owner.stop comes first' } })
    expect(turns).toBe(3)
    const silent = cardDropsOn(at, dropBus(at, () => null), PATIENCE)
    expect(await silent.drop(REPO, CARD, REASON)).toEqual({ status: 'asked', request: expect.any(Number) })
    for (const repo of [null, 'owner--gone', '../x'])
      expect(await silent.drop(repo, CARD, REASON)).toMatchObject({ status: 'refused', reason: expect.stringContaining('nothing written') })
    const failing = await served(at, { drop: async () => Promise.reject(new Error('disk full')) })
    expect(await posted(failing.url, failing.owner)).toEqual({ status: 500, body: { drop: 'failed', reason: 'disk full' } })
  })

  it('a server with no drop port answers 501 and writes nothing, and the server of board-server-root binds the port', async () => {
    const at = home()
    const unbound = await served(at)
    expect(await posted(`${unbound.url}?repo=${REPO}`, unbound.owner)).toEqual({ status: 501, body: { drop: 'absent' } })
    expect([requestsIn(at, REPO), wordsIn(at, REPO)]).toEqual([[], []])

    const kept = home()
    const root = await servedByTheRoot(kept)
    expect(await posted(`${root.url}?repo=owner--gone`, root.owner)).toEqual({ status: 409, body: { refused: 'drop', reason: expect.stringContaining('nothing written') } })
    expect(await posted(`${root.url}?repo=${REPO}`, { ...root.owner, 'construct-card': String(CARD) })).toEqual({ status: 403, body: { refused: 'session' } })
    expect([requestsIn(kept, REPO), wordsIn(kept, REPO)]).toEqual([[], []])

    const answered = posted(`${root.url}?repo=${REPO}`, root.owner)
    const [request] = await vi.waitFor(() => {
      const stored = onBus(kept, REPO, storedRequests)
      expect(stored).toHaveLength(1)
      return stored
    }, { timeout: 10_000, interval: 50 })
    expect(request!.payload).toMatchObject({ kind: 'owner.drop', card: CARD, reason: REASON, from: ANSWER_SOURCE })
    expect(wordsIn(kept, REPO)).toEqual([ownerMoveCommand('drop', CARD)])
    onBus(kept, REPO, db => appendEvent(db, { ts: new Date().toISOString(), type: REQUEST_REFUSED, actor: 'policy', cardId: CARD, pr: null, head: null, dedupeKey: `${WINDOW_REQUEST}:${request!.id}:answered`, payload: { request: request!.id, kind: 'owner.drop', detail: 'the card has ended' }, legacy: false }))
    expect(await answered).toEqual({ status: 409, body: { refused: 'drop', reason: 'the card has ended' } })
  }, ROOT_STARTS_WITHIN_MS * 2)

  it('the card dialog offers drop only for a card that has not ended', () => {
    for (const stage of ['planned', 'queue', 'in work', 'review', 'answer/changes', 'ready', 'stopped'] as const) {
      const html = dialogOf(card(stage))
      expect(html, stage).toMatch(new RegExp(`<form class="card-drop" data-card-drop="${CARD}" [^>]* hidden>`))
      expect(html, stage).toMatch(/<textarea [^>]*name="reason"[^>]* required>/)
    }
    for (const ended of [card('merged'), card('dropped'), card('stopped', true)])
      expect(dialogOf(ended)).not.toContain('card-drop')
    expect(LORE.boardCardDrop).toEqual(PLAIN_LORE.boardCardDrop)
  })

  it('a card with two dependents shows both numbers beside the reason and an ended dependent is not shown', () => {
    const shown = card('planned')
    const html = dialogOf(shown, [
      card('queue', false, 3101, `#${CARD}`),
      card('stopped', false, 3102, `#2000, #${CARD}`),
      card('merged', false, 3103, `#${CARD}`),
      card('dropped', false, 3104, `#${CARD}`),
      card('review', true, 3105, `#${CARD}`),
      card('queue', false, 3106, '#2000'),
      card('queue', false, 3107, `#${CARD}0`),
    ])
    const line = PLAIN_LORE.boardCardDrop.dependents(['#3101', '#3102'])
    expect(/<\/textarea><p data-drop-dependents>([^<]*)<\/p><button type="submit"/.exec(html)?.[1]).toBe(line)
    expect(dialogOf(shown, [card('merged', false, 3103, `#${CARD}`)])).not.toContain('data-drop-dependents')
    expect(dialogOf(shown)).not.toContain('data-drop-dependents')
  })
})

interface FakeEvent { key?: string, target?: unknown, preventDefault: () => void, stopPropagation: () => void }

interface FakeForm {
  form: Record<string, unknown>
  line: { textContent: string, refused: boolean }
  fire: (name: string, event?: Partial<FakeEvent>) => void
  reason: { value: string, selectionStart: number, selectionEnd: number, focused: number, focus: () => void, setSelectionRange: (start: number, end: number) => void }
  send: { disabled: boolean }
}

function formOf(): FakeForm {
  const words = PLAIN_LORE.boardCardDrop
  const listeners = new Map<string, (event: FakeEvent) => void>()
  const line = { textContent: '', refused: false, toggleAttribute: (_: string, on: boolean) => {
    line.refused = on
  } }
  const reason = { value: '', selectionStart: 0, selectionEnd: 0, focused: 0, focus: () => {
    reason.focused += 1
  }, setSelectionRange: (start: number, end: number) => {
    reason.selectionStart = start
    reason.selectionEnd = end
  } }
  const send = { disabled: false }
  const form = {
    isConnected: true,
    hidden: true,
    dataset: { cardDrop: String(CARD), dropSending: words.sending, dropDone: words.dropped, dropAsked: words.asked, dropRefused: words.refused('{reason}'), dropUnreachable: words.unreachable, dropAbsent: words.absent },
    elements: { reason, send },
    setAttribute: () => {},
    querySelector: () => line,
    addEventListener: (name: string, listener: (event: FakeEvent) => void) => listeners.set(name, listener),
  }
  return { form, line, reason, send, fire: (name, event = {}) => listeners.get(name)?.({ preventDefault: () => {}, stopPropagation: () => {}, ...event }) }
}

interface Sent { url: string, init: { headers: Record<string, string>, body: string } }

function pageWith(forms: () => unknown[], token: string | null, answer: () => Promise<unknown>, observers: (() => void)[] = []): Sent[] {
  const sent: Sent[] = []
  const document = { body: {}, addEventListener: () => {}, querySelectorAll: (selector: string) => selector.includes('data-card-drop') ? forms() : [] }
  const MutationObserver = class {
    constructor(changed: () => void) {
      observers.push(changed)
    }

    observe(): void {}
  }
  const window = { BOARD_NAMES: { terminal: TERMINAL_NAMES, xterm: XTERM_ASSETS } }
  const location = { protocol: 'http:', origin: 'http://127.0.0.1:4242', pathname: '/board.html', hash: '', search: `?repo=${REPO}${token === null ? '' : `&token=${token}`}` }
  const context = { window, document, location, MutationObserver, history: { state: null, replaceState: () => {} }, URLSearchParams, fetch: (url: string, init: Sent['init']) => {
    sent.push({ url, init })
    return answer()
  } }
  vm.runInNewContext(TERMINAL_SCRIPT, context)
  return sent
}

async function settled(): Promise<void> {
  for (let turn = 0; turn < TURNS; turn += 1)
    await Promise.resolve()
}

describe('the drop control on the page', () => {
  it('offers the control in a dialog opened after the page loaded, once the page sees it appear', () => {
    const late = formOf()
    const shown: unknown[] = []
    const observers: (() => void)[] = []
    pageWith(() => shown, 'secret', async () => ({}), observers)
    shown.push(late.form)
    expect(late.form.hidden).toBe(true)
    observers.forEach(changed => changed())
    expect(late.form.hidden).toBe(false)
  })

  it('stays hidden without the owner token and is offered with it', () => {
    const [without, held] = [formOf(), formOf()]
    pageWith(() => [without.form], null, async () => ({}))
    pageWith(() => [held.form], 'secret', async () => ({}))
    expect([without.form.hidden, held.form.hidden]).toEqual([true, false])
  })

  it('sends the reason once with the token to the bus the page shows, and nothing for an empty reason', async () => {
    const { form, fire, line, reason, send } = formOf()
    const sent = pageWith(() => [form], 'secret', async () => ({ ok: true, status: 200, json: async () => ({ drop: 'dropped', request: 7 }) }))
    fire('submit')
    reason.value = '  '
    fire('input')
    fire('submit')
    expect(sent).toEqual([])
    reason.value = ` ${REASON} `
    fire('input')
    fire('submit')
    fire('submit')
    expect(line.textContent).toBe(PLAIN_LORE.boardCardDrop.sending)
    await settled()
    expect(sent).toHaveLength(1)
    expect(sent[0]!.url).toBe(`http://127.0.0.1:4242${DROP_PATH}?repo=${REPO}`)
    expect(sent[0]!.init.headers.authorization).toBe(`${BEARER}secret`)
    expect(JSON.parse(sent[0]!.init.body)).toEqual({ card: CARD, reason: REASON })
    expect([line.textContent, line.refused, send.disabled]).toEqual([PLAIN_LORE.boardCardDrop.dropped, false, true])
  })

  it('shows the refusal in the dialog and lets the owner send again', async () => {
    const { form, fire, line, reason, send } = formOf()
    const answers = [
      async () => ({ ok: false, status: 409, json: async () => ({ refused: 'drop', reason: 'owner.stop comes $& first' }) }),
      async () => ({ ok: false, status: 501, json: async () => ({ drop: 'absent' }) }),
      async () => Promise.reject(new Error('offline')),
      async () => ({ ok: true, status: 200, json: async () => ({ drop: 'asked', request: 8 }) }),
    ]
    const words = PLAIN_LORE.boardCardDrop
    const sent = pageWith(() => [form], 'secret', () => answers.shift()!())
    reason.value = REASON
    fire('input')
    for (const told of [words.refused('owner.stop comes $& first'), words.refused(words.absent), words.unreachable]) {
      fire('submit')
      await settled()
      expect([line.textContent, line.refused, send.disabled, reason.value]).toEqual([told, true, false, REASON])
    }
    fire('submit')
    await settled()
    expect([line.textContent, line.refused, sent.length]).toEqual([words.asked, false, 4])
  })

  it('gives a dialog rebuilt under the typing owner the text, the focus and the caret back, and takes no focus the owner moved away', async () => {
    const [first, second, third] = [formOf(), formOf(), formOf()]
    const shown: FakeForm[] = [first]
    const observers: (() => void)[] = []
    pageWith(() => shown.map(({ form }) => form), 'secret', async () => ({}), observers)
    const swapFor = (next: FakeForm): void => {
      shown[0]!.form.isConnected = false
      shown[0] = next
      observers.forEach(changed => changed())
    }
    first.fire('focusin', { target: first.reason })
    first.reason.value = 'half a sent'
    first.fire('input')
    first.reason.setSelectionRange(4, 6)
    first.fire('focusout')
    swapFor(second)
    await settled()
    expect([second.reason.value, second.reason.focused, second.reason.selectionStart, second.reason.selectionEnd]).toEqual(['half a sent', 1, 4, 6])

    second.fire('focusin', { target: second.reason })
    second.fire('focusout')
    await settled()
    swapFor(third)
    expect([third.reason.value, third.reason.focused]).toEqual(['half a sent', 0])
  })

  it('keeps typed keys away from the shortcuts of the board and lets Escape close the dialog', () => {
    const { form, fire } = formOf()
    pageWith(() => [form], 'secret', async () => ({}))
    const stopped: string[] = []
    for (const key of ['h', 'd', 'Escape'])
      fire('keydown', { key, stopPropagation: () => stopped.push(key) })
    expect(stopped).toEqual(['h', 'd'])
  })
})

describe('the bus of the page', () => {
  it('a file that is not there is never created', async () => {
    const at = home()
    rmSync(busOf(at, REPO))
    writeFileSync(path.join(path.dirname(busOf(at, REPO)), 'note'), 'kept')
    expect(await cardDropsOn(at, dropBus(at, () => null), PATIENCE).drop(REPO, CARD, REASON)).toMatchObject({ status: 'refused' })
    expect(readdirSync(path.dirname(busOf(at, REPO)))).toEqual(['note'])
  })
})
