import type { Invoker } from '../../owner/channel.js'
import type { RequestOutcome } from '../../window/window-requests.js'
import type { MergeBench } from '../bus/merge-bench.js'
import { existsSync, mkdtempSync, readdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, describe, expect, it } from 'vitest'
import { textSha } from '../../../src/card/text-sha.js'
import { CARD_ADMITTED, COMMAND_EXECUTED, EVENT_PAYLOADS, REQUEST_DONE, REQUEST_REFUSED, TASK_SUPERSEDED } from '../../core/events.js'
import { ANSWER_SOURCE, OWNER } from '../../core/inbox.js'
import { ownerMoveCommand } from '../../core/owner-commands.js'
import { Rejection } from '../../core/stored-event.js'
import { consumeOwnerWord, consumeOwnerWordClosing, OWNER_ITSELF, OWNER_WORD_NOT_FOUND, OWNER_WORD_TERM_MS, sayToOwnerChannel, USED_WORD } from '../../owner/channel.js'
import { requestFromWindow, runRequest, WindowRequests } from '../../window/window-requests.js'
import { generationFieldOnFake, openOwnerWaitOnFakeStore, sessionBusOnFakeStore, windowRequestBusOnFakeStore } from '../bus/bus-fake.js'
import { BUS_CONTRACT, projectionsOnTheFake as busProjections, cardBusOnTheFake, LAUNCH_BUS, mergeBench } from '../bus/merge-bench.js'

const WINDOW_REQUEST_BUS = windowRequestBusOnFakeStore(Rejection, { contract: BUS_CONTRACT, cardBusOf: cardBusOnTheFake, launch: LAUNCH_BUS })
const { ownerWaits: { closeOwnerWait } } = WINDOW_REQUEST_BUS
const openOwnerWait = openOwnerWaitOnFakeStore(Rejection)
const { appendEvent, reduce, storedByKey, TASK_FOLDS } = sessionBusOnFakeStore(DatabaseSync, Rejection, EVENT_PAYLOADS)
const { generationOfKey } = LAUNCH_BUS
const CARD = 2936
const BODY = `card: #${CARD} owner-move-writes-the-owner-word [implement/construct/S/cheap/auto] · depends — · blocks —\n\nThe owner moves it.\n`
const AGENT_SESSION: Invoker = { card: null, window: null, session: 's-agent' }
const WAIT_CARD = 1876
const ANOTHER_CARD = WAIT_CARD + 1
const ANSWER = 'the second path'
const HOUR_MS = 3_600_000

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

function emptyRoom(): Room {
  const made: Room = { bench: mergeBench(), root: mkdtempSync(path.join(tmpdir(), 'owner-move-word-')) }
  rooms.push(made)
  return made
}

function now(made: Room): string {
  return made.bench.clock.now().toISOString()
}

function channel(made: Room): string {
  return path.join(made.root, 'owner-answers')
}

function room(): Room {
  const made = emptyRoom()
  appendEvent(made.bench.db, { ts: now(made), type: CARD_ADMITTED, actor: 'policy', cardId: CARD, pr: null, head: null, dedupeKey: `${CARD_ADMITTED}:owner-move-word`, payload: { lane: 'lane-a', decision: 'auto', contour: 'cheap', depends: [], admission: 'owner-move-word', text: BODY, textSha: textSha(BODY) }, legacy: false })
  made.bench.tick()
  return made
}

function supersededLaunchTask(made: Room): string {
  const { task_key: taskKey } = made.bench.db.prepare(`SELECT task_key FROM tasks WHERE queue = 'launch' AND card_id = ? ORDER BY id DESC LIMIT 1`).get(CARD) as { task_key: string }
  const superseded = { ts: now(made), type: TASK_SUPERSEDED, actor: 'worker:launch:node-1', cardId: CARD, pr: null, head: null, dedupeKey: `${TASK_SUPERSEDED}:${taskKey}:owner-move-word`, payload: { task_key: taskKey, queue: 'launch', ...generationFieldOnFake(generationOfKey(taskKey, { queue: 'launch', cardId: CARD })) }, legacy: false }
  appendEvent(made.bench.db, superseded)
  TASK_FOLDS[TASK_SUPERSEDED]!(made.bench.db, storedByKey(made.bench.db, superseded.dedupeKey))
  return taskKey
}

function requeuedBy(made: Room, invoker: Invoker, taskKey: string): { code: number, lines: string[], outcome: RequestOutcome } {
  const lines: string[] = []
  const code = runRequest(WINDOW_REQUEST_BUS, ['owner.requeue', '--task', taskKey], made.bench.db, made.bench.clock.now(), 'by-hand', line => lines.push(line), { invoker, ownerChannel: channel(made) })
  const refuse = (): never => {
    throw new Error('an owner requeue calls no other tool')
  }
  const [outcome] = new WindowRequests(made.bench.db, made.bench.clock.now, { treeOf: refuse, exists: existsSync, cutTree: refuse, dryRunOf: refuse, addDecision: refuse, causeHolds: () => null, closePr: refuse, closeDropped: () => [] }, WINDOW_REQUEST_BUS, channel(made), () => null, made.root, made.bench.gitHub.client).run()
  reduce(made.bench.db, 'pending', busProjections())
  return { code, lines, outcome: outcome! }
}

function answersOf(made: Room): { type: string, actor: string, payload: Record<string, unknown> }[] {
  return (made.bench.db.prepare('SELECT type, actor, payload FROM events WHERE type IN (?, ?, ?) ORDER BY id').all(REQUEST_DONE, REQUEST_REFUSED, COMMAND_EXECUTED) as { type: string, actor: string, payload: string }[])
    .map(row => ({ ...row, payload: JSON.parse(row.payload) as Record<string, unknown> }))
}

function waitFor(made: Room, text = 'which path?', card = WAIT_CARD): string {
  const wait = openOwnerWait(made.bench.db, now(made), 'policy', { need: 'decision', text, card, request: 7, lift: { on: ['owner-answer'] } })
  reduce(made.bench.db, 'pending', busProjections())
  return wait
}

function close(made: Room, wait: string, answer?: string): { kind: string, detail: string } {
  const refuse = (): never => {
    throw new Error('closing a wait uses no tool')
  }
  expect(runRequest(WINDOW_REQUEST_BUS, ['owner.wait.close', '--id', wait, ...(answer === undefined ? [] : ['--answer', answer]), '--from', ANSWER_SOURCE], made.bench.db, made.bench.clock.now(), 'test', () => {})).toBe(0)
  const [outcome] = new WindowRequests(made.bench.db, made.bench.clock.now, { treeOf: refuse, exists: refuse, cutTree: refuse, dryRunOf: refuse, addDecision: refuse, causeHolds: refuse, closePr: refuse, closeDropped: () => [] }, WINDOW_REQUEST_BUS, channel(made)).run()
  return outcome!
}

function stateOf(made: Room, wait: string): string {
  reduce(made.bench.db, 'pending', busProjections())
  return (made.bench.db.prepare('SELECT state FROM owner_waits WHERE id = ?').get(wait) as { state: string }).state
}

describe('an owner move writes its own owner word', () => {
  it('an owner move from the owner shell writes its own owner word and the bus executes it', () => {
    const made = room()
    const taskKey = supersededLaunchTask(made)
    const command = ownerMoveCommand('requeue', taskKey)

    const asked = requeuedBy(made, OWNER_ITSELF, taskKey)

    expect(asked.code).toBe(0)
    expect(asked.lines[0]).toContain(command)
    expect(asked.outcome).toMatchObject({ kind: 'done', detail: expect.stringContaining('used') })
    expect(answersOf(made)).toEqual([
      expect.objectContaining({ type: COMMAND_EXECUTED, actor: OWNER, payload: expect.objectContaining({ command, task_key: taskKey, ok: true }) }),
      expect.objectContaining({ type: REQUEST_DONE, payload: expect.objectContaining({ kind: 'owner.requeue' }) }),
    ])
    expect(readdirSync(channel(made)).every(name => name.endsWith(USED_WORD))).toBe(true)
  })

  it('an owner move from an agent session writes no owner word and stays refused', () => {
    const made = room()
    const taskKey = supersededLaunchTask(made)

    const asked = requeuedBy(made, AGENT_SESSION, taskKey)

    expect(asked.code).toBe(0)
    expect(asked.lines[0]).toContain('carries no owner identity')
    expect(existsSync(channel(made))).toBe(false)
    expect(asked.outcome).toMatchObject({ kind: 'refused', detail: expect.stringContaining(OWNER_WORD_NOT_FOUND) })
    expect(answersOf(made)).toEqual([expect.objectContaining({ type: REQUEST_REFUSED, payload: expect.objectContaining({ kind: 'owner.requeue' }) })])
  })
})

describe('a word of the owner is bound to one wait, used once, within its term', () => {
  it('an old word does not close a new wait with the same text', () => {
    const open = emptyRoom()
    const earlier = waitFor(open)
    const forTheEarlier = sayToOwnerChannel(channel(open), `${earlier}: ${ANSWER}`, open.bench.clock.now())
    const bare = sayToOwnerChannel(channel(open), ANSWER, open.bench.clock.now())
    open.bench.clock.advance(OWNER_WORD_TERM_MS + 1)
    const later = waitFor(open, 'which path?', ANOTHER_CARD)
    const stale = sayToOwnerChannel(channel(open), `${later}: ${ANSWER}`, new Date(open.bench.clock.now().getTime() - OWNER_WORD_TERM_MS - 1))

    expect(close(open, later, ANSWER).kind).toBe('refused')
    expect(stateOf(open, later)).toBe('open')
    expect(close(open, earlier).kind).toBe('refused')
    expect(stateOf(open, earlier)).toBe('open')
    expect([forTheEarlier, bare, stale].every(existsSync)).toBe(true)

    const fresh = sayToOwnerChannel(channel(open), `${later}: ${ANSWER}`, open.bench.clock.now())
    expect(close(open, later).kind).toBe('done')
    expect(stateOf(open, later)).toBe('closed')
    expect(existsSync(`${fresh}${USED_WORD}`)).toBe(true)
  })

  it('a word naming another wait does not close this one', () => {
    const open = emptyRoom()
    const one = waitFor(open)
    const other = waitFor(open, 'which other path?')
    const word = sayToOwnerChannel(channel(open), `${other}: ${ANSWER}`, open.bench.clock.now())

    expect(close(open, one, `${other}: ${ANSWER}`).kind).toBe('refused')
    expect(stateOf(open, one)).toBe('open')
    expect(existsSync(word)).toBe(true)
    expect(consumeOwnerWordClosing(channel(open), `${one}0`, open.bench.clock.now())).toBeNull()
  })

  it('an answer by id leaves a wait the bus holds closed untouched, and keeps the word', () => {
    const open = emptyRoom()
    const wait = waitFor(open)
    closeOwnerWait(open.bench.db, now(open), 'policy', wait, 'decided elsewhere', 8)
    expect(stateOf(open, wait)).toBe('closed')
    const word = sayToOwnerChannel(channel(open), `answer ${wait}: ${ANSWER}`, open.bench.clock.now())
    requestFromWindow(WINDOW_REQUEST_BUS, open.bench.db, now(open), 'test', { kind: 'owner.answer', id: wait, text: ANSWER, from: ANSWER_SOURCE })
    const [outcome] = new WindowRequests(open.bench.db, open.bench.clock.now, { closeDropped: () => [] } as never, WINDOW_REQUEST_BUS, channel(open)).run()

    expect(outcome).toMatchObject({ kind: 'refused', detail: `${wait} is no open owner wait; nothing moves` })
    expect(existsSync(word)).toBe(true)
  })

  it('a used word does not fire twice', () => {
    const open = emptyRoom()
    const wait = waitFor(open)
    sayToOwnerChannel(channel(open), `${wait}: ${ANSWER}`, open.bench.clock.now())
    expect(close(open, wait).kind).toBe('done')
    expect(consumeOwnerWordClosing(channel(open), wait, open.bench.clock.now())).toBeNull()

    const move = 'requeue launch:1876'
    sayToOwnerChannel(channel(open), move, open.bench.clock.now())
    expect(consumeOwnerWord(channel(open), move, open.bench.clock.now())).not.toBeNull()
    expect(consumeOwnerWord(channel(open), move, open.bench.clock.now())).toBeNull()
  })

  it('a move word past its term moves nothing', () => {
    const open = emptyRoom()
    const move = 'requeue launch:1876'
    sayToOwnerChannel(channel(open), move, open.bench.clock.now())
    const later = new Date(open.bench.clock.now().getTime() + OWNER_WORD_TERM_MS + HOUR_MS)
    expect(consumeOwnerWord(channel(open), move, later)).toBeNull()
    expect(consumeOwnerWord(channel(open), move, open.bench.clock.now())).not.toBeNull()
  })
})
