/* eslint-disable test/prefer-lowercase-title -- card #3588 asks each title to be the id of its mutation */
import type { BoardEvents, BusService, EventRow as SessionRow } from '../../../src/commands/board/bus.js'
import type { CardDropBus, DropPatience } from '../../../src/commands/board/card-drop.js'
import type { BoardFiller, FillerReads } from '../../../src/commands/board/filler.js'
import type { EventRow } from '../../../src/commands/board/index.js'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, expect, it, vi } from 'vitest'
import { sessionServices } from '../../../src/commands/board/bus-sessions.js'
import { cardDropsOn } from '../../../src/commands/board/card-drop.js'
import { fillerOf } from '../../../src/commands/board/filler.js'
import { CARD_PULSE, MUTATION_KILLED, MUTATION_SURVIVED, SESSION_HEARTBEAT } from '../../core/events/events.js'
import { busPathOfId } from '../../core/layout/bus-path.js'

const clock = vi.hoisted(() => ({ now: 0, pauses: [] as number[] }))

vi.mock('node:timers/promises', async (importOriginal) => {
  const real = await importOriginal<typeof import('node:timers/promises')>()
  const pause = async (ms: number): Promise<void> => {
    clock.pauses.push(ms)
    clock.now += ms
  }
  return { ...real, setTimeout: pause }
})

const NOW = new Date('2026-12-30T12:00:00.000Z')
const A_MINUTE_AGO = '2026-12-30T11:59:00.000Z'
const CARD = 7
const SESSION = 's-7'
const REPO = 'owner--shown'
const REQUEST = 41
const TURNS_BEFORE_THE_BUS_GIVES_UP = 100
const MUTATION = 'a1'
const OTHER_KEY_TAIL = 'b2'
const NUMBER_FOR_AN_ID = 9

const homes: string[] = []

afterEach(() => {
  vi.restoreAllMocks()
  for (const home of homes.splice(0))
    rmSync(home, { recursive: true, force: true })
})

function serviceOf(type: string, payload: Record<string, unknown>): BusService {
  const row: SessionRow = { id: 1, ts: A_MINUTE_AGO, type, card_id: CARD, pr: null, dedupe_key: null, legacy: 0, payload: JSON.stringify({ session: SESSION, ...payload }) }
  const events: BoardEvents = { of: asked => asked === type ? [row] : [] }
  const services = sessionServices(events, [], NOW, () => null)
  expect(services).toHaveLength(1)
  return services[0]!
}

function expectSubagentsOfTheBeat(...names: string[]): void {
  const service = serviceOf(SESSION_HEARTBEAT, { step: 'review', subagents: names.map(name => ({ name })) })
  expect(service.subagents?.map(subagent => subagent.name)).toEqual(names)
}

function homeWithABus(): string {
  const home = mkdtempSync(path.join(tmpdir(), 'board-3588-'))
  homes.push(home)
  const file = busPathOfId(home, REPO)!
  mkdirSync(path.dirname(file), { recursive: true })
  writeFileSync(file, '')
  return home
}

async function pausesOfADrop(answeredOnTurn: number, patience?: DropPatience): Promise<number[]> {
  clock.now = 0
  clock.pauses = []
  vi.spyOn(Date, 'now').mockImplementation(() => clock.now)
  let turns = 0
  const bus: CardDropBus = {
    ask: () => REQUEST,
    answerTo: () => {
      turns += 1
      return turns < answeredOnTurn ? null : { done: true, detail: 'dropped' }
    },
  }
  await cardDropsOn(homeWithABus(), bus, patience).drop(REPO, CARD, 'not needed')
  return clock.pauses
}

async function expectTheDefaultPatience(): Promise<void> {
  expect(await pausesOfADrop(TURNS_BEFORE_THE_BUS_GIVES_UP)).toEqual(Array.from({ length: 60 }).fill(250))
}

function mutationEvent(type: string, data: Record<string, unknown> | null, keyTail = MUTATION): EventRow {
  return { id: 1, ts: A_MINUTE_AGO, type, card_id: null, pr: null, head: null, dedupe_key: `${type}:head:${keyTail}`, payload: '{}', actor: null, legacy: false, data }
}

function fillerOn(...events: EventRow[]): BoardFiller | null {
  const reads = {
    busReads: () => ({ events: ({ types }: { types: readonly string[] }) => events.filter(event => types.includes(event.type)) }),
    cardsWithTheirLines: () => [],
  } as unknown as FillerReads
  return fillerOf({} as Parameters<typeof fillerOf>[0], NOW, reads)
}

function standingsLookedUpFor(event: EventRow): unknown[] {
  const get = vi.spyOn(Map.prototype, 'get')
  fillerOn(event)
  const keys = get.mock.calls.map(([key]) => key as unknown)
  get.mockRestore()
  return keys
}

it('M100b21a078cc208e9c378f776ae9294eb341fb35a15dfee9cb7961e347ca5a29', () => {
  expect(serviceOf(SESSION_HEARTBEAT, { step: 'review' })).not.toHaveProperty('subagents')
})

it('M445b77fe2af4452beb43142d20be9f1fc3b2fc73cb9a73bae0363e75b6e65afd', () => {
  expectSubagentsOfTheBeat('brief', 'scan')
})

it('M89a587bb55f1275658ca66fabf236f44b31f7bf2266ca1161dfe99e79d3d7a76', () => {
  expect(serviceOf(CARD_PULSE, {})).not.toHaveProperty('gauges')
})

it('M89c22c24cc2890a0d8c72904b700fb4479272f088e36d0807a2c7992828a8408', () => {
  expectSubagentsOfTheBeat('brief', 'scan')
})

it('Mbd2f4e45e54fe105660633a49e2aba68fd2bda6cafe1ea0f067bc166ae431cf4', () => {
  expectSubagentsOfTheBeat('brief')
})

it('Mbfcacc4d252d105b6144fc96d32342a947312692e5a4960d40cc607654c2c8bd', async () => {
  await expectTheDefaultPatience()
})

it('M28e4b473c026a9438b74d7c86c4bdd8f1a4263ff8e2a8f8dd916c034adb4edb5', async () => {
  await expectTheDefaultPatience()
})

it('M9c8e5812335320f1e0f1b1c045b61ba3891fc166cacb30f2287c20beac29632c', async () => {
  expect(await pausesOfADrop(TURNS_BEFORE_THE_BUS_GIVES_UP, { withinMs: 10, everyMs: 5 })).toEqual([5, 5])
})

it('M12e7e2890b395856fe232b831937b4caeb523ed9e4fe2e2f1cb8c9b1ea9683c6', async () => {
  expect(await pausesOfADrop(2, { withinMs: 10, everyMs: 5 })).toEqual([5])
})

it('M161abfa0a760f89971305c1333252685075c10c5c2b09354b36f0c41a324516e', async () => {
  const drops = cardDropsOn(homeWithABus(), { ask: () => REQUEST, answerTo: () => null })
  expect(await drops.drop(null, CARD, 'not needed')).toEqual({ status: 'refused', reason: 'no bus of this page is on this machine; nothing written' })
  expect(await drops.drop('owner--gone', CARD, 'not needed')).toEqual({ status: 'refused', reason: 'no bus of owner--gone is on this machine; nothing written' })
})

it('M650d49f5ac2fa2a03b934fb616aeb67bf7695d01cf41add3bd56cf3cec51165e', () => {
  const killed = mutationEvent(MUTATION_KILLED, { id: MUTATION, run: 2 }, OTHER_KEY_TAIL)
  expect(fillerOn(mutationEvent(MUTATION_SURVIVED, { run: 1 }), killed)).toMatchObject({ open: 0, opened: 1, closed: 1 })
})

it('Mfb5b985c871e7e3d78db8b55e4d360a5e7ffa43c72ae4d01dda79175b053e2d3', () => {
  expect(standingsLookedUpFor(mutationEvent(MUTATION_KILLED, { id: MUTATION }))).toContain(MUTATION)
  expect(standingsLookedUpFor(mutationEvent(MUTATION_KILLED, { id: NUMBER_FOR_AN_ID }))).not.toContain(NUMBER_FOR_AN_ID)
})

it('M7f0810337fd0411e982e1d2469c70519076d030bbb7d3691996345641e3e816e', () => {
  expect(standingsLookedUpFor(mutationEvent(MUTATION_KILLED, { id: MUTATION }))).toContain(MUTATION)
  expect(standingsLookedUpFor(mutationEvent(MUTATION_KILLED, null))).not.toContain(null)
})

it('M330c5b83040f5c56fb4ab0e5243a99b3473360b68fbbe19c37eb933c5fd5f23c', () => {
  const run = vi.fn(() => 1)
  const withRun = (data: Record<string, unknown>): Record<string, unknown> => Object.defineProperty(data, 'run', { get: run })
  fillerOn(mutationEvent(MUTATION_KILLED, withRun({})))
  expect(run).not.toHaveBeenCalled()
  fillerOn(mutationEvent(MUTATION_KILLED, withRun({ id: MUTATION })))
  expect(run).toHaveBeenCalled()
})

it('Md7ed4ea1feebf37c28ec3d00d26092f81fbd4cf7d4fad78bb5b5eff66d139320', () => {
  const survivedTwice = [mutationEvent(MUTATION_SURVIVED, { run: 1 }), mutationEvent(MUTATION_SURVIVED, { run: 2 })]
  expect(fillerOn(...survivedTwice)).toMatchObject({ open: 1, opened: 1, closed: 0 })
})
