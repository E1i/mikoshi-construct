/* eslint-disable test/prefer-lowercase-title -- card #3589 asks each title to be the id of its mutation */
import type { BusCard, BusFacts } from '../../../src/commands/board/bus.js'
import type { CardDropBus } from '../../../src/commands/board/card-drop.js'
import type { BoardFiller, FillerReads } from '../../../src/commands/board/filler.js'
import type { BoardBusCore, BusDb, EventRow } from '../../../src/commands/board/index.js'
import type { CardDropPort } from '../../../src/commands/board/server.js'
import { Buffer } from 'node:buffer'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import path from 'node:path'
import { Readable } from 'node:stream'
import { expect, it, vi } from 'vitest'
import { FILLER_CARD_SOURCE, fillerOf } from '../../../src/commands/board/filler.js'
import { boardBusOf, serveLiveBoard } from '../../../src/commands/board/index.js'
import { laneTree } from '../../../src/commands/board/lane-chains.js'
import { boardScreens, screenLines } from '../../../src/commands/board/screens.js'
import { BEARER, DROP_PATH, NO_PAGE, NO_SHELL, SHELL_PATH, terminalHandler } from '../../../src/commands/board/server.js'
import { PLAIN_LORE } from '../../../src/ui/lore/index.js'
import { CARD_ADMITTED, MUTATION_KILLED, MUTATION_SURVIVED } from '../../core/events/events.js'

const NOW = new Date('2026-12-30T12:00:00.000Z')
const A_MINUTE_AGO = '2026-12-30T11:59:00.000Z'
const LONG_AGO = '2026-12-01T12:00:00.000Z'
const CARD = 7
const PACK = 8
const LATER_CARD = 9
const TOKEN = 'secret'
const LARGEST_DROP_BODY = 16_384
const A_DROP_BUS: CardDropBus = { ask: () => 1, answerTo: () => null }

function eventRow(type: string, overrides: Partial<EventRow>): EventRow {
  return { id: 1, ts: A_MINUTE_AGO, type, card_id: null, pr: null, head: null, dedupe_key: `${type}:head:a1`, payload: '{}', actor: null, legacy: false, data: null, ...overrides }
}

function fillerOn(...events: EventRow[]): BoardFiller | null {
  const reads = {
    busReads: () => ({ events: ({ types }: { types: readonly string[] }) => events.filter(event => types.includes(event.type)) }),
    cardsWithTheirLines: () => [],
  } as unknown as FillerReads
  return fillerOf({} as BusDb, NOW, reads)
}

function cardOf(id: number, overrides: Partial<BusCard> = {}): BusCard {
  return { id, state: 'queued', stage: 'planned', lane: null, line: `#${id}`, since: LONG_AGO, body: true, closed: false, closedAt: null, ...overrides }
}

function factsWith(...cards: BusCard[]): BusFacts {
  return { at: NOW.toISOString(), goal: null, waits: [], pulse: null, slots: [], cards, services: [], matrices: [], failure: null, reviewQueue: 0 }
}

function factsWithACardEndedLongAgo(): BusFacts {
  return factsWith(cardOf(CARD, { stage: 'merged', closed: true, closedAt: LONG_AGO }))
}

function expectOnlyTheLaneWithARestAmongTheTails(): void {
  const cards = [cardOf(CARD, { lane: 'A' }), cardOf(PACK, { lane: 'B' }), cardOf(LATER_CARD, { lane: 'B' })]
  const goal = { backlog: 0, plans: [{ title: 'the release', remainder: 2, cards: [{ card: CARD }, { card: PACK }] }] } as unknown as BusFacts['goal']
  const { tails } = laneTree({ ...factsWith(...cards), goal }, { priorityOf: () => null, cardOfPr: () => null })
  expect(tails.map(({ lane, rows }) => [lane, rows.map(({ card }) => card.id)])).toEqual([['B', [LATER_CARD]]])
}

function dropBody(bytes = 0): string {
  return JSON.stringify({ card: CARD, reason: 'not needed' }).padEnd(bytes, ' ')
}

async function dropStatusOfTheLiveBoard(dropBus?: CardDropBus): Promise<number> {
  const home = mkdtempSync(path.join(tmpdir(), 'board-3589-'))
  vi.stubEnv('HOME', home)
  try {
    expect(homedir()).toBe(home)
    const opening = await serveLiveBoard({}, path.join(home, 'owner'), () => false, NO_SHELL, NO_PAGE, undefined, dropBus)
    if (opening.status !== 'started')
      throw new Error(`the live board is ${opening.status}`)
    try {
      const token = readFileSync(opening.server.tokenFile, 'utf8').trim()
      const answered = await fetch(`${opening.server.url}${DROP_PATH}`, { method: 'POST', headers: { authorization: `${BEARER}${token}` }, body: dropBody() })
      return answered.status
    }
    finally {
      await opening.server.close()
    }
  }
  finally {
    vi.unstubAllEnvs()
    rmSync(home, { recursive: true, force: true })
  }
}

async function statusOf(url: string, body: string, drops?: CardDropPort): Promise<number> {
  const handler = terminalHandler(TOKEN, NO_SHELL, () => false, { version: '1.0.0', stop: () => {} }, undefined, undefined, drops)
  const request = Object.assign(Readable.from([Buffer.from(body)]), { method: 'POST', url, headers: { authorization: `${BEARER}${TOKEN}` }, socket: { localPort: 4242 } })
  const writeHead = vi.fn()
  await handler(request as unknown as Parameters<typeof handler>[0], { writeHead, end: () => {} } as unknown as Parameters<typeof handler>[1])
  return writeHead.mock.calls[0]![0] as number
}

async function dropStatusOfABodyOf(bytes: number): Promise<number> {
  const body = dropBody(bytes)
  expect(Buffer.byteLength(body)).toBe(bytes)
  return statusOf(DROP_PATH, body, { drop: async () => ({ status: 'dropped', request: 1 }) })
}

it('M57228e4838864a1af569928817931e5b1c0bd4ad70bf256a5098e25191645346', () => {
  const survivedTwice = [1, 2].map(run => eventRow(MUTATION_SURVIVED, { data: { run } }))
  expect(fillerOn(...survivedTwice)).toMatchObject({ open: 1, closed: 0 })
  expect(fillerOn(...survivedTwice, eventRow(MUTATION_KILLED, { data: { id: 'a1', run: 3 } }))).toMatchObject({ open: 0, closed: 1 })
})

it('Me079b5b35d521b286d611f6d1a84da439495c9ca623832f9405202b187c53610', () => {
  const pack = eventRow(CARD_ADMITTED, { card_id: PACK, data: { source: FILLER_CARD_SOURCE } })
  const later = eventRow(CARD_ADMITTED, { id: 2, card_id: LATER_CARD, data: { source: 'window' } })
  expect(fillerOn(pack, later)?.pack).toEqual({ card: PACK, module: null })
})

it('Mabb9d35bdb61dc4d02426bde8bf9cbb95bc36c86fe72b04e79219f658b90c20a', () => {
  const events = vi.fn(() => [])
  const core = {
    busReads: () => ({ events, waitIdsClosedByAnEvent: () => new Set(), decisionsOfWaitOpenings: () => new Map() }),
    lastReducedOwnerWaits: (_: BusDb, read: () => unknown) => read(),
  } as unknown as BoardBusCore
  const noRows = { prepare: () => ({ all: () => [] }) } as unknown as BusDb
  expect(boardBusOf(core).lastReducedOwnerWaits(noRows)).toEqual([])
  expect(events).not.toHaveBeenCalled()
})

it('M4674d8ea198cbcdd3a9633d262f9b6975e94c4e7c2ac244b1871073d721f1a7b', async () => {
  expect(await dropStatusOfTheLiveBoard(A_DROP_BUS)).toBe(409)
})

it('M6f4f73839ea60540a8d4bb2cb57763c2bf1b5f561fb9b8e9239d41a06ce049dc', async () => {
  expect(await dropStatusOfTheLiveBoard(A_DROP_BUS)).toBe(409)
})

it('Meb5271a6883e68285a0bf615cf8242bc4c3288143d560535348ce9e46cefe899', async () => {
  expect(await dropStatusOfTheLiveBoard()).toBe(501)
})

it('M6b048e7601e31285960478fa6f7a712686ac2a277f07b5746a1431a3bf03d5c4', () => {
  expectOnlyTheLaneWithARestAmongTheTails()
})

it('Md231b933741d9ec1fc6cfe53e84de0ebdd02fd4164fcee1c9953590f3ff65d68', () => {
  expectOnlyTheLaneWithARestAmongTheTails()
})

it('M20681981d72e28b520c2a7e912015ab17af201ae7b2a672d1e408ddd96f84c5d', () => {
  const backlog = (all?: boolean): string[] => boardScreens(factsWithACardEndedLongAgo(), PLAIN_LORE, all).screens[1]!.lines
  expect(backlog()).toEqual([])
  expect(backlog(true)).toHaveLength(1)
})

it('Mb6d499095c482ea8eba2181e48d986b5e43738aeef41a2cd9e2af235c01b0d17', () => {
  const linesNamingTheCard = (all?: boolean): string[] => screenLines(factsWithACardEndedLongAgo(), PLAIN_LORE, all).filter(line => line.includes(`#${CARD}`))
  expect(linesNamingTheCard()).toEqual([])
  expect(linesNamingTheCard(true)).toHaveLength(1)
})

it('M24d15d119318bca7141656004db9286ee8af87a734db02637249ed3c635cc825', async () => {
  expect(await dropStatusOfABodyOf(LARGEST_DROP_BODY + 1)).toBe(400)
})

it('M00b435bea6a77efb09aa5fa47f039ce92dfcb32c908c2801ad5c4250288e0f2d', async () => {
  expect(await statusOf(SHELL_PATH, '')).toBe(501)
})

it('Md629772b8b718523b3ad81f21acf27de7d64752fafd94e8b7479f9c240c43f75', async () => {
  expect(await statusOf('/nowhere', '')).toBe(404)
})

it('M0f9653b62520acb005da190ef0929e95370034e0fe116356167f7b0c3192084e', async () => {
  expect(await dropStatusOfABodyOf(LARGEST_DROP_BODY)).toBe(200)
})

it('M2101bac43f5752e4afe4fff462d2677681c653ae81c1ae733b2eb8453dc2c234', async () => {
  expect(await dropStatusOfABodyOf(LARGEST_DROP_BODY)).toBe(200)
})
