import type { RequestOutcome } from '../../window/window-requests.js'
import type { MergeBench } from '../bus/merge-bench.js'
import { existsSync, mkdtempSync, readdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, describe, expect, it } from 'vitest'
import { textSha } from '../../../src/card/text-sha.js'
import { boardFacts } from '../../../src/commands/board/bus.js'
import { laneTree } from '../../../src/commands/board/lane-chains.js'
import { backlogCards } from '../../../src/commands/board/screens.js'
import { nextCardNumbers } from '../../../src/commands/intake/numbers.js'
import { liveCardsOf } from '../../cli/board-page/live-cards.js'
import { CARD_ADMITTED, CARD_DROPPED, CARD_STARTED, COMMAND_EXECUTED, LANE_ASSIGNED, WINDOW_REQUEST } from '../../core/events.js'
import { OWNER } from '../../core/inbox.js'
import { ownerMoveAnswerLine, ownerMoveCommand } from '../../core/owner-commands.js'
import { Rejection } from '../../core/stored-event.js'
import { runOwnerAnswer } from '../../owner/answer-process.js'
import { OWNER_WORD_NOT_FOUND, sayToOwnerChannel, USED_WORD } from '../../owner/channel.js'
import { ownerAnswerReads, requestFromWindow, requestOf, WindowRequests } from '../../window/window-requests.js'
import { BOARD_BUS } from '../bus/board-on-fake.js'
import { busOnFakeStore, windowRequestBusOnFakeStore } from '../bus/bus-fake.js'
import { BUS_CONTRACT, cardBusOnTheFake, LAUNCH_BUS, mergeBench, projectionsOnTheFake } from '../bus/merge-bench.js'

const WINDOW_REQUEST_BUS = windowRequestBusOnFakeStore(Rejection, { contract: BUS_CONTRACT, cardBusOf: cardBusOnTheFake, launch: LAUNCH_BUS })
const { appendEvent, leaseWhileFree, recordChildEnded, recordChildStarted, reduce } = busOnFakeStore(DatabaseSync, Rejection)

const CARD = 3036
const BODYLESS_CARD = 3037
const STAYS = 3035
const UNKNOWN_CARD = 9999
const REASON = 'the owner no longer needs it'
const PGID = 31907
const ANSWER_ACTOR = 'worker:answer:node-1'
const INSTANCE = 'i-1'

interface Room {
  bench: MergeBench
  root: string
}

const rooms: Room[] = []

afterEach(() => {
  for (const made of rooms.splice(0)) {
    made.bench.close()
    rmSync(made.root, { recursive: true, force: true })
  }
})

function now(made: Room): string {
  return made.bench.clock.now().toISOString()
}

function channel(made: Room): string {
  return path.join(made.root, 'owner-answers')
}

function fold(made: Room): void {
  reduce(made.bench.db, 'pending', projectionsOnTheFake())
}

function admitted(made: Room, card: number, text: string | null): void {
  const body = text === null ? {} : { text, textSha: textSha(text) }
  appendEvent(made.bench.db, { ts: now(made), type: CARD_ADMITTED, actor: 'policy', cardId: card, pr: null, head: null, dedupeKey: `${CARD_ADMITTED}:${card}`, payload: { lane: 'lane-a', decision: 'auto', contour: 'cheap', depends: [], admission: `drop-${card}`, ...body }, legacy: false })
}

function bodyOf(card: number): string {
  return `card: #${card} drop-me-${card} [implement/construct/S/cheap/owner] · depends — · blocks —\n\nThe owner drops it.\n`
}

function room(): Room {
  const made: Room = { bench: mergeBench(), root: mkdtempSync(path.join(tmpdir(), 'owner-drops-')) }
  rooms.push(made)
  for (const card of [STAYS, CARD])
    admitted(made, card, bodyOf(card))
  admitted(made, BODYLESS_CARD, null)
  made.bench.tick()
  return made
}

function answered(made: Room): RequestOutcome {
  const refuse = (): never => {
    throw new Error('the owner drop calls no other tool')
  }
  const [outcome] = new WindowRequests(made.bench.db, made.bench.clock.now, { treeOf: refuse, exists: existsSync, cutTree: refuse, dryRunOf: refuse, addDecision: refuse, causeHolds: () => null, closePr: refuse, closeDropped: () => [] }, WINDOW_REQUEST_BUS, channel(made), () => null, made.root, made.bench.gitHub.client).run()
  fold(made)
  return outcome!
}

function ownerSays(made: Room, card: number, ...words: string[]): { code: number, lines: string } {
  const said: string[] = []
  const code = runOwnerAnswer([`#${card}`, ...words], made.bench.db, channel(made), made.bench.clock.now(), line => said.push(line), requestFromWindow.bind(null, WINDOW_REQUEST_BUS), ownerAnswerReads.bind(null, WINDOW_REQUEST_BUS))
  return { code, lines: said.join('\n') }
}

function ownerDrops(made: Room, card: number): RequestOutcome {
  expect(ownerSays(made, card, 'drop', REASON).code).toBe(0)
  return answered(made)
}

function asked(made: Room, argv: string[]): RequestOutcome {
  requestFromWindow(WINDOW_REQUEST_BUS, made.bench.db, now(made), 'window-1', requestOf(argv)!)
  return answered(made)
}

function eventsOf(made: Room, type: string): { actor: string, card_id: number, payload: Record<string, unknown> }[] {
  return (made.bench.db.prepare('SELECT actor, card_id, payload FROM events WHERE type = ? ORDER BY id').all(type) as { actor: string, card_id: number, payload: string }[]).map(row => ({ ...row, payload: JSON.parse(row.payload) as Record<string, unknown> }))
}

function stateOf(made: Room, card: number): unknown {
  return cardBusOnTheFake(made.bench.db).cardsAmong([card]).get(card)?.state
}

function unusedWords(made: Room): string[] {
  return existsSync(channel(made)) ? readdirSync(channel(made)).filter(name => !name.endsWith(USED_WORD)) : []
}

function answerSession(made: Room): string {
  const lease = leaseWhileFree(made.bench.db, now(made), { queue: 'answer', cardId: CARD, pr: 2509, head: 'a'.repeat(40) }, ANSWER_ACTOR, 3)
  recordChildStarted(made.bench.db, now(made), ANSWER_ACTOR, { mode: 'child', instance: INSTANCE, generation: 'g-1', pid: PGID, pgid: PGID, lstart: now(made), kind: 'answer', taskKey: lease!.taskKey, tree: `/trees/${CARD}` })
  return lease!.taskKey
}

describe('the owner drops a card', () => {
  it('owner.drop with the word of the owner writes one card.dropped for a card with a body and for a card without one', () => {
    const made = room()
    expect(ownerSays(made, CARD, 'drop', ...REASON.split(' '))).toEqual({ code: 0, lines: expect.stringContaining(`(owner.drop #${CARD})`) })
    expect(answered(made)).toMatchObject({ kind: 'done', detail: expect.stringContaining(`${CARD_DROPPED} #${CARD}: ${REASON}`) })
    expect(ownerDrops(made, BODYLESS_CARD)).toMatchObject({ kind: 'done' })

    expect(eventsOf(made, CARD_DROPPED)).toEqual([CARD, BODYLESS_CARD].map(card => ({ actor: OWNER, card_id: card, payload: { request: expect.any(Number), reason: REASON } })))
    expect(eventsOf(made, COMMAND_EXECUTED).map(event => event.payload.command)).toEqual([CARD, BODYLESS_CARD].map(card => ownerMoveCommand('drop', card)))
    expect([stateOf(made, CARD), stateOf(made, BODYLESS_CARD)]).toEqual(['dropped', 'dropped'])
    expect(unusedWords(made)).toEqual([])
  })

  it('owner.drop without the word of the owner, on an ended card or on a card with a live session is refused and writes no card.dropped', () => {
    const made = room()
    const argv = ['owner.drop', '--card', String(CARD), '--reason', REASON]
    expect(asked(made, argv)).toMatchObject({ kind: 'refused', detail: expect.stringContaining(OWNER_WORD_NOT_FOUND) })

    sayToOwnerChannel(channel(made), ownerMoveCommand('drop', CARD), made.bench.clock.now())
    expect(asked(made, argv.slice(0, 3))).toMatchObject({ kind: 'refused', detail: expect.stringContaining('names no reason') })
    expect(unusedWords(made)).toHaveLength(1)
    expect(ownerDrops(made, UNKNOWN_CARD)).toMatchObject({ kind: 'refused', detail: expect.stringContaining(`the bus holds no card #${UNKNOWN_CARD}`) })

    expect(asked(made, ['owner.drop', '--card', String(UNKNOWN_CARD)])).toMatchObject({ kind: 'refused' })
    const taskKey = answerSession(made)
    const stopFirst = expect.stringContaining(`; the move that comes first is owner.stop: ${ownerMoveAnswerLine('stop', CARD)}`)
    expect(ownerDrops(made, CARD)).toMatchObject({ kind: 'refused', detail: stopFirst })
    expect(eventsOf(made, CARD_DROPPED)).toEqual([])
    recordChildEnded(made.bench.db, now(made), ANSWER_ACTOR, { instance: INSTANCE, pid: PGID, taskKey, exit: 0, signal: null })

    appendEvent(made.bench.db, { ts: now(made), type: CARD_STARTED, actor: 'worker:launch:node-1', cardId: STAYS, pr: null, head: null, dedupeKey: `${CARD_STARTED}:drop`, payload: { session: 's-1', worktree: '/trees/1', branch: 'feat/1', base: 'f'.repeat(40), pid: PGID, pgid: PGID, contour: 'cheap' }, legacy: false })
    fold(made)
    expect(ownerDrops(made, STAYS)).toMatchObject({ kind: 'refused', detail: expect.stringContaining('the move that comes first is owner.stop') })
    expect(eventsOf(made, CARD_DROPPED)).toEqual([])

    expect(ownerDrops(made, CARD)).toMatchObject({ kind: 'done' })
    expect(ownerDrops(made, CARD)).toMatchObject({ kind: 'refused', detail: expect.stringContaining(`card #${CARD} is dropped; there is nothing to drop`) })
    expect(eventsOf(made, CARD_DROPPED)).toHaveLength(1)
  })

  it('a dropped card leaves the lanes, the backlog and the live board, and its number is not issued again', () => {
    const made = room()
    const shown = (): Record<string, number[]> => {
      const facts = boardFacts(BOARD_BUS, made.bench.db, made.bench.clock.now())
      const live = liveCardsOf(facts.cards, facts.at)
      const ids = (cards: { id: number }[]): number[] => cards.map(card => card.id).filter(id => id === CARD || id === STAYS).sort()
      return {
        lanes: ids(laneTree(facts, { priorityOf: () => null, cardOfPr: () => null }).chains.flatMap(chain => chain.rows).map(row => row.card)),
        backlog: ids(backlogCards(live, facts.at, true)),
        live: ids(live),
        history: ids(facts.cards),
      }
    }
    const next = (): number[] => nextCardNumbers(new Map([...cardBusOnTheFake(made.bench.db).cardsWithAState()].map(([card, state]) => [String(card), state])), [], 1)
    const both = [STAYS, CARD]
    for (const card of both)
      appendEvent(made.bench.db, { ts: now(made), type: LANE_ASSIGNED, actor: 'policy', cardId: card, pr: null, head: null, dedupeKey: `${LANE_ASSIGNED}:${card}:drop`, payload: { lane: 'lane-1', reason: 'chain', after: [], lanes: 3 }, legacy: false })
    expect(shown()).toEqual({ lanes: both, backlog: both, live: both, history: both })

    expect(ownerDrops(made, BODYLESS_CARD)).toMatchObject({ kind: 'done' })
    expect(ownerDrops(made, CARD)).toMatchObject({ kind: 'done' })
    expect(shown()).toEqual({ lanes: [STAYS], backlog: [STAYS], live: [STAYS], history: both })
    expect(next()).toEqual([BODYLESS_CARD + 1])
  })

  it('the window drop of a card with a body names the command of the owner and writes nothing', () => {
    const made = room()
    expect(asked(made, ['drop', '--card', String(CARD), '--reason', REASON])).toMatchObject({ kind: 'refused', detail: expect.stringContaining(ownerMoveAnswerLine('drop', CARD)) })
    expect(eventsOf(made, CARD_DROPPED)).toEqual([])
  })

  it.each([
    [['drop'], 'a drop needs its reason'],
    [['drop', '  '], 'a drop needs its reason'],
    [[`drop: ${REASON}`], 'one of launch, takeover, stop, drop'],
    [['please', 'drop', 'it'], 'one of launch, takeover, stop, drop'],
  ])('%j drops nothing and says why', (words, why) => {
    const made = room()

    expect(ownerSays(made, CARD, ...words)).toEqual({ code: 2, lines: expect.stringContaining(why) })

    expect(existsSync(channel(made))).toBe(false)
    expect(eventsOf(made, WINDOW_REQUEST)).toEqual([])
  })
})
