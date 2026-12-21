import type { CardDetail } from '../../scripts/cli/board-page.js'
import type { BusCard } from '../../src/commands/board/bus.js'
import type { CardDropBus, DropAnswer } from '../../src/commands/board/card-drop.js'
import type { CardDropPort, TerminalServer } from '../../src/commands/board/server.js'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import vm from 'node:vm'
import { afterEach, describe, expect, it } from 'vitest'
import { TERMINAL_NAMES, TERMINAL_SCRIPT, XTERM_ASSETS } from '../../scripts/cli/board-page/miko-panel.js'
import { cardDialogHtml } from '../../scripts/cli/board-page/runs-html.js'
import { WINDOW_REQUEST } from '../../scripts/core/events.js'
import { ANSWER_SOURCE } from '../../scripts/core/inbox.js'
import { ownerMoveCommand } from '../../scripts/core/owner-commands.js'
import { Rejection } from '../../scripts/core/stored-event.js'
import { ownerDropAsked } from '../../scripts/owner/answer-process.js'
import { invokerOf, ownerChannelOfBus } from '../../scripts/owner/channel.js'
import { busOnFakeStore, windowRequestBusOnFakeStore } from '../../scripts/tests/bus/bus-fake.js'
import { BUS_CONTRACT, cardBusOnTheFake, LAUNCH_BUS } from '../../scripts/tests/bus/merge-bench.js'
import { requestFromWindow } from '../../scripts/window/window-requests.js'
import { cardDropsOn } from '../../src/commands/board/card-drop.js'
import { BEARER, DROP_PATH, inAWindowOrCardSession, NO_SHELL, startTerminalServer } from '../../src/commands/board/server.js'
import { LORE, PLAIN_LORE } from '../../src/ui/lore/index.js'

const WINDOW_REQUEST_BUS = windowRequestBusOnFakeStore(Rejection, { contract: BUS_CONTRACT, cardBusOf: cardBusOnTheFake, launch: LAUNCH_BUS })
const { openBus } = busOnFakeStore(DatabaseSync, Rejection)
const REPO = 'owner--shown'
const OTHER = 'owner--other'
const CARD = 3036
const REASON = 'not needed <now>'
const NOW = new Date('2026-12-22T10:00:00.000Z')
const PATIENCE = { withinMs: 30, everyMs: 5 }
const TURNS = 20

const servers: TerminalServer[] = []
const homes: string[] = []

afterEach(async () => {
  for (const server of servers.splice(0))
    await server.close()
  for (const home of homes.splice(0))
    rmSync(home, { recursive: true, force: true })
})

function home(): string {
  const made = mkdtempSync(path.join(tmpdir(), 'card-drop-'))
  homes.push(made)
  for (const repo of [REPO, OTHER]) {
    mkdirSync(path.dirname(busOf(made, repo)), { recursive: true })
    openBus(busOf(made, repo)).close()
  }
  return made
}

function busOf(at: string, repo: string): string {
  return path.join(at, '.construct', repo, 'bus.db')
}

function dropBus(at: string, answers: () => DropAnswer | null): CardDropBus {
  return {
    ask: (busPath, card, reason) => {
      const db = openBus(busPath)
      try {
        return ownerDropAsked(db, ownerChannelOfBus(at, busPath), NOW, card, reason, requestFromWindow.bind(null, WINDOW_REQUEST_BUS))
      }
      finally {
        db.close()
      }
    },
    answerTo: answers,
  }
}

function requestsIn(at: string, repo: string): Record<string, unknown>[] {
  const db = openBus(busOf(at, repo))
  try {
    return (db.prepare('SELECT payload FROM events WHERE type = ?').all(WINDOW_REQUEST) as { payload: string }[]).map(row => JSON.parse(row.payload) as Record<string, unknown>)
  }
  finally {
    db.close()
  }
}

function wordsIn(at: string, repo: string): string[] {
  const channel = ownerChannelOfBus(at, busOf(at, repo))
  return existsSync(channel) ? readdirSync(channel).map(name => readFileSync(path.join(channel, name), 'utf8').split('\n')[1]!) : []
}

async function served(at: string, drops?: CardDropPort): Promise<{ url: string, owner: Record<string, string> }> {
  const server = await startTerminalServer({ ownerDirectory: path.join(at, '.construct-owner'), port: 0, shell: NO_SHELL, inSession: inAWindowOrCardSession(env => invokerOf(env, null)), routes: { current: OTHER, refused: repo => repo !== REPO && repo !== OTHER, pageOf: () => () => null }, ...(drops === undefined ? {} : { drops }) })
  servers.push(server)
  return { url: `${server.url}${DROP_PATH}`, owner: { authorization: `${BEARER}${readFileSync(server.tokenFile, 'utf8').trim()}` } }
}

async function posted(url: string, headers: Record<string, string>, body: string = JSON.stringify({ card: CARD, reason: REASON })): Promise<{ status: number, body: Record<string, unknown> }> {
  const answered = await fetch(url, { method: 'POST', headers, body })
  return { status: answered.status, body: await answered.json() as Record<string, unknown> }
}

function card(stage: BusCard['stage'], closed = false): BusCard {
  return { id: CARD, state: null, stage, lane: null, line: `#${CARD} drop-me [implement/construct/S/cheap/owner] · depends — · blocks —`, since: NOW.toISOString(), body: true, closed, closedAt: null }
}

function dialogOf(shown: BusCard): string {
  const detail: CardDetail = { contract: null, chain: null, pr: null, witnessTable: null, runs: null }
  return cardDialogHtml(shown, detail, { details: new Map(), facts: { matrices: [] }, repository: null } as unknown as Parameters<typeof cardDialogHtml>[2])
}

describe('the board drops a card on the word of the owner', () => {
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
    const refusing = await served(at, cardDropsOn(at, dropBus(at, () => ++turns < 3 ? null : { done: false, detail: 'owner.stop comes first' }), { withinMs: 5_000, everyMs: 1 }))
    expect(await posted(refusing.url, refusing.owner)).toEqual({ status: 409, body: { refused: 'drop', reason: 'owner.stop comes first' } })
    expect(turns).toBe(3)
    const silent = cardDropsOn(at, dropBus(at, () => null), PATIENCE)
    expect(await silent.drop(REPO, CARD, REASON)).toEqual({ status: 'asked', request: expect.any(Number) })
    for (const repo of [null, 'owner--gone', '../x'])
      expect(await silent.drop(repo, CARD, REASON)).toMatchObject({ status: 'refused', reason: expect.stringContaining('nothing written') })
    const unbound = await served(at)
    expect(await posted(unbound.url, unbound.owner)).toEqual({ status: 501, body: { drop: 'absent' } })
    const failing = await served(at, { drop: async () => Promise.reject(new Error('disk full')) })
    expect(await posted(failing.url, failing.owner)).toEqual({ status: 500, body: { drop: 'failed', reason: 'disk full' } })
  })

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
})

interface FakeEvent { key?: string, preventDefault: () => void, stopPropagation: () => void }

function formOf(): { form: Record<string, unknown>, line: { textContent: string, refused: boolean }, fire: (name: string, event?: Partial<FakeEvent>) => void, reason: { value: string }, send: { disabled: boolean } } {
  const words = PLAIN_LORE.boardCardDrop
  const listeners = new Map<string, (event: FakeEvent) => void>()
  const line = { textContent: '', refused: false, toggleAttribute: (_: string, on: boolean) => {
    line.refused = on
  } }
  const [reason, send] = [{ value: '' }, { disabled: false }]
  const form = {
    hidden: true,
    dataset: { cardDrop: String(CARD), dropSending: words.sending, dropDone: words.dropped, dropAsked: words.asked, dropRefused: words.refused('{reason}'), dropUnreachable: words.unreachable, dropAbsent: words.absent },
    elements: { reason, send },
    setAttribute: () => {},
    querySelector: () => line,
    addEventListener: (name: string, listener: (event: FakeEvent) => void) => listeners.set(name, listener),
  }
  return { form, line, reason, send, fire: (name, event = {}) => listeners.get(name)?.({ preventDefault: () => {}, stopPropagation: () => {}, ...event }) }
}

function pageWith(form: unknown, token: string | null, answer: () => Promise<unknown>): { url: string, init: { headers: Record<string, string>, body: string } }[] {
  const sent: { url: string, init: { headers: Record<string, string>, body: string } }[] = []
  const document = { body: {}, addEventListener: () => {}, querySelectorAll: (selector: string) => selector.includes('data-card-drop') ? [form] : [] }
  const window = { BOARD_NAMES: { terminal: TERMINAL_NAMES, xterm: XTERM_ASSETS } }
  const location = { protocol: 'http:', origin: 'http://127.0.0.1:4242', pathname: '/board.html', hash: '', search: `?repo=${REPO}${token === null ? '' : `&token=${token}`}` }
  const context = { window, document, location, history: { state: null, replaceState: () => {} }, URLSearchParams, fetch: (url: string, init: { headers: Record<string, string>, body: string }) => {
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
  it('stays hidden without the owner token and is offered with it', () => {
    const [without, held] = [formOf(), formOf()]
    pageWith(without.form, null, async () => ({}))
    pageWith(held.form, 'secret', async () => ({}))
    expect([without.form.hidden, held.form.hidden]).toEqual([true, false])
  })

  it('sends the reason once with the token to the bus the page shows, and nothing for an empty reason', async () => {
    const { form, fire, line, reason, send } = formOf()
    const sent = pageWith(form, 'secret', async () => ({ ok: true, status: 200, json: async () => ({ drop: 'dropped', request: 7 }) }))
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
    const sent = pageWith(form, 'secret', () => answers.shift()!())
    reason.value = REASON
    fire('input')
    for (const told of [words.refused('owner.stop comes $& first'), words.refused(words.absent), words.refused(words.unreachable)]) {
      fire('submit')
      await settled()
      expect([line.textContent, line.refused, send.disabled, reason.value]).toEqual([told, true, false, REASON])
    }
    fire('submit')
    await settled()
    expect([line.textContent, line.refused, sent.length]).toEqual([words.asked, false, 4])
  })

  it('keeps typed keys away from the shortcuts of the board and lets Escape close the dialog', () => {
    const { form, fire } = formOf()
    pageWith(form, 'secret', async () => ({}))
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
