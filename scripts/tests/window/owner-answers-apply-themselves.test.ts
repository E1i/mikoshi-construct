import type { HoldReads } from '../../core/card/card-hold.js'
import type { QuestionOption } from '../../core/ports/question.js'
import type { WaitLiftParts } from '../../supervisor/wait-lifts.js'
import type { RequestKind, RequestTools } from '../../window/window-requests.js'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { pathToFileURL } from 'node:url'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { blocksJsonOfLine } from '../../../src/card/grammar.js'
import { runAdmit } from '../../../src/commands/intake/admit.js'
import { pathsOutsideTheBody } from '../../core/card/card-bodies.js'
import { registerCardFunctions } from '../../core/card/card-functions.js'
import { pathsStillOutsideOn } from '../../core/card/card-hold.js'
import { ownerMoveCommand } from '../../core/command-registry/owner-commands.js'
import { CARD_BLOCKS, ownerQuestionAnsweredOn } from '../../core/decisions/inbox.js'
import { CARD_ADMITTED, CARD_STARTED, CARD_STOPPED, OUTSIDE_TOUCHES, OWNER_WAIT_CLOSED, OWNER_WAIT_OPENED, QUESTION_OWNER, REQUEST_DONE, REQUEST_REFUSED, WINDOW_REQUEST } from '../../core/events/events.js'
import { Rejection } from '../../core/events/stored-event.js'
import { BUS_DB_VARIABLE } from '../../core/layout/bus-path.js'
import { mergedCards, ofCard as pullsOfCard } from '../../core/pr/pr-readings.js'
import * as intake from '../../intake/bus-intake.js'
import { launchGenerationOf } from '../../nodes/launch/card-lives.js'
import { sayToOwnerChannel, USED_WORD } from '../../owner/channel.js'
import { endingShardsText, renewalOf, renewedShardAnswer, SHARD_TERM_ACTOR, ShardTerm } from '../../supervisor/shard-term.js'
import { WaitLifts } from '../../supervisor/wait-lifts.js'
import { ownerWaits } from '../../window/handoff-write.js'
import { dispatchRequest, REQUEST_EXECUTORS, requestFileOf } from '../../window/requests/index.js'
import { REQUEST_KINDS, requestOf } from '../../window/window-requests.js'
import { busOnFakeStore, composeBusOnFakeStore, intakeOnFakeStore, openBusWaitOnFakeStore, waitLiftPartsOnFakeStore, windowRequestBusOnFakeStore } from '../bus/bus-fake.js'
import { BUS_CONTRACT, projectionsOnTheFake as busProjections, cardBusOnTheFake, LAUNCH_BUS } from '../bus/merge-bench.js'
import { ownerChooses } from '../bus/option-answer.js'
import { decisionsInForceAt } from '../bus/rules-on.js'
import { requestFromWindow, WindowRequests } from '../bus/window-requests-on.js'
import { questionRecord } from '../nodes/question-report.js'

const { appendEvent, openBus, reduce } = busOnFakeStore(DatabaseSync, Rejection)
const { busCardAdmissions, busCardEvents, cardStatesOfTheBus } = intakeOnFakeStore(Rejection, { intake, contract: BUS_CONTRACT, cardsOf: cardBusOnTheFake })
const WINDOW_REQUEST_BUS = windowRequestBusOnFakeStore(Rejection, { contract: BUS_CONTRACT, cardBusOf: cardBusOnTheFake, launch: LAUNCH_BUS })
const composeBus = composeBusOnFakeStore({
  cardFunctions: db => registerCardFunctions(db, CARD_BLOCKS, blocksJsonOfLine),
  questionAnswered: (db, stop) => ownerQuestionAnsweredOn(cardBusOnTheFake(db), stop, cardId => pullsOfCard(db, cardId).filter(row => row.state === 'merged').map(row => row.event_id)),
})

function waitLiftParts(db: DatabaseSync, clock: () => Date): WaitLiftParts {
  return waitLiftPartsOnFakeStore(Rejection, db, clock, { cardsOf: cardBusOnTheFake, holdsOf: cardBusOnTheFake, mergedCards, decisionsAt: decisionsInForceAt, pathsOutsideTheBody, launchGenerationOf: (bus, card) => launchGenerationOf(LAUNCH_BUS.launches(bus), card) })
}

const NOW = new Date('2026-12-08T09:00:00.000Z')
const CARD = 80
const TOUCH = 'src/board/run.ts'
const WIDENED = 'src/board/tail.ts'
const SCOPE = 'merge+decisions'
const roots: string[] = []
const REQUESTS_DIR = path.resolve(import.meta.dirname, '../../window/requests')
const WINDOW_REQUESTS = path.resolve(import.meta.dirname, '../../window/window-requests-root.ts')
const SHARED_REQUEST_FILES = ['asked-question.ts', 'chosen-action.ts', 'context.ts', 'general-decision.ts', 'index.ts', 'limit.ts', 'owner-move.ts', 'reach.ts', 'request.ts', 'round-limit-answer.ts', 'rules.ts', 'widened-touches.ts']
const ASKED = 7
const SEEDED = { kind: 'seeded' }
const NO_CLOSED_WAITS: readonly string[] = []

const WIDEN_OR_CUT: QuestionOption[] = [{ label: 'widen', effect: 'the touches grow by the paths', action: 'widen' }, { label: 'cut', effect: 'the edit moves to another card' }]

const openBusWait = openBusWaitOnFakeStore(Rejection)

function openOwnerWait(db: DatabaseSync, ts: string, actor: string, ask: Parameters<typeof openBusWait>[4]): string {
  return openBusWait(db, NO_CLOSED_WAITS, ts, actor, ask)
}

afterEach(() => {
  vi.unstubAllEnvs()
  for (const root of roots.splice(0))
    rmSync(root, { recursive: true, force: true })
})

interface World { db: DatabaseSync, repo: string, root: string, channel: string }

function body(id: number): string {
  return `card: #${id} owner-answers [implement/runner/S/cheap/owner] · depends — · blocks —\nbranch: feat/card-${id}\ntouches: ${TOUCH}\ncontinue: stop\nwho: shift\n\nDo the thing.\n`
}

function world(): World {
  const root = mkdtempSync(path.join(tmpdir(), 'owner-answers-'))
  roots.push(root)
  const repo = path.join(root, 'repo')
  mkdirSync(path.join(repo, 'src', 'board'), { recursive: true })
  writeFileSync(path.join(repo, TOUCH), '')
  writeFileSync(path.join(repo, WIDENED), '')
  mkdirSync(path.join(root, '.construct', 'parking'), { recursive: true })
  const bus = path.join(root, 'bus.db')
  vi.stubEnv(BUS_DB_VARIABLE, bus)
  vi.stubEnv('HOME', root)
  const made = { db: composeBus(openBus(bus)), repo, root, channel: path.join(root, 'channel') }
  const result = runAdmit({ file: path.join(root, `${CARD}.md`), body: body(CARD), dir: repo, dryRun: false, autoConfirm: true, events: busCardEvents(made.db), admissions: busCardAdmissions(made.db), cardStates: () => cardStatesOfTheBus(made.db) }, () => NOW)
  expect(result.status).toBe('admitted')
  reduce(made.db, 'pending', busProjections())
  return made
}

function at(seconds: number): string {
  return new Date(NOW.getTime() + seconds * 1000).toISOString()
}

function append(w: World, type: string, payload: Record<string, unknown>, key: string): void {
  appendEvent(w.db, { ts: at(1), type, actor: 'worker:answer:node-1', cardId: CARD, pr: null, head: null, dedupeKey: `${type}:${key}`, payload, legacy: false })
  reduce(w.db, 'pending', busProjections())
}

function stoppedOnTheOwner(w: World): void {
  append(w, CARD_STOPPED, { reason: QUESTION_OWNER, code: OUTSIDE_TOUCHES, paths: [WIDENED], detail: `may card #${CARD} edit ${WIDENED}?` }, 'owner-answers')
}

function widenAsked(w: World, file: string): string {
  const wait = openOwnerWait(w.db, at(1), 'worker:answer:node-1', { need: 'decision', question: questionRecord(`may card #${CARD} edit ${file}?`, { kind: 'owner-path', card: CARD, paths: [file], options: WIDEN_OR_CUT }), card: CARD, request: 1 })
  reduce(w.db, 'pending', busProjections())
  return wait
}

function asked(w: World, argv: string[]): { type: string, detail: string } {
  return requested(w, requestOf(argv)!)
}

function requested(w: World, request: Record<string, unknown>): { type: string, detail: string } {
  const id = requestFromWindow(WINDOW_REQUEST_BUS, w.db, at(2), 'window-1', request)
  const tools = { closeDropped: () => [] } as unknown as RequestTools
  new WindowRequests(w.db, () => new Date(at(3)), tools, WINDOW_REQUEST_BUS, w.channel, () => null, w.repo, {} as never).run()
  reduce(w.db, 'pending', busProjections())
  return w.db.prepare(`SELECT type, json_extract(payload, '$.detail') AS detail FROM events WHERE type IN (?, ?) AND json_extract(payload, '$.request') = ?`).get(REQUEST_DONE, REQUEST_REFUSED, id) as { type: string, detail: string }
}

function stateOf(w: World): string | null {
  return cardStatesOfTheBus(w.db).get(String(CARD)) ?? null
}

function latestBody(w: World): { text: string, source: string } {
  return w.db.prepare(`SELECT json_extract(payload, '$.text') AS text, json_extract(payload, '$.source') AS source FROM events WHERE type = ? AND card_id = ? ORDER BY id DESC LIMIT 1`).get(CARD_ADMITTED, CARD) as { text: string, source: string }
}

describe('a widen answer applies itself', () => {
  it('writes the amend with the owner\'s words, closes the wait and lifts the stop', () => {
    const w = world()
    stoppedOnTheOwner(w)
    const wait = widenAsked(w, WIDENED)
    expect(stateOf(w)).toBe('stopped')

    const outcome = requested(w, ownerChooses(w.db, w.channel, wait, 1, new Date(at(1)), 'it is the card\'s own tail'))

    expect(outcome).toMatchObject({ type: REQUEST_DONE, detail: expect.stringContaining(`widened the touches of card #${CARD} by ${WIDENED}`) })
    expect(latestBody(w)).toMatchObject({ source: 'amend', text: expect.stringContaining(WIDENED) })
    expect(cardBusOnTheFake(w.db).ownerWaitOf(wait)).toMatchObject({ state: 'closed' })
    expect(stateOf(w)).toBe('queued')
    w.db.close()
  })

  it('a widen the amend cannot write leaves the wait open and the owner word unused', () => {
    const w = world()
    const wait = widenAsked(w, '../outside.ts')

    expect(requested(w, ownerChooses(w.db, w.channel, wait, 1, new Date(at(1)), 'as you see fit'))).toMatchObject({ type: REQUEST_REFUSED, detail: expect.stringContaining(`${wait} stays open: the widen of ../outside.ts is not written`) })
    expect(cardBusOnTheFake(w.db).ownerWaitOf(wait)).toMatchObject({ state: 'open' })
    expect(readdirSync(w.channel)).toEqual([expect.not.stringContaining(USED_WORD)])
    w.db.close()
  })

  it.each([
    ['a chosen widen', 1, [WIDENED]],
    ['another option', 2, []],
    ['no recorded option', null, [WIDENED]],
  ] as const)('a wait closed with %s leaves outside the touches %#', (_, option, outside) => {
    const question = questionRecord('may it widen?', { id: 'asked', kind: 'owner-path', paths: [WIDENED], options: WIDEN_OR_CUT })
    const said = option === null ? { text: `widen ${WIDENED}` } : { answer: { contract: 1, question: 'asked', option, by: 'owner', comment: `widen ${WIDENED}, go on without it` } }
    const journal = [
      { id: 6, type: OWNER_WAIT_OPENED, dedupe_key: `${OWNER_WAIT_OPENED}:Q1`, data: { id: 'Q1', question } },
      { id: 8, type: WINDOW_REQUEST, dedupe_key: 'request', data: { kind: 'owner.answer', id: 'Q1', ...said } },
      { id: 9, type: OWNER_WAIT_CLOSED, dedupe_key: 'closed', data: { id: 'Q1', answer: `widen ${WIDENED}`, request: 8 } },
    ]
    const closed = {
      events: ({ types, ids, keys }: { types?: readonly string[], ids?: readonly number[], keys?: readonly string[] }) => journal.filter(event => (types?.includes(event.type) ?? true) && (ids?.includes(event.id) ?? true) && (keys?.includes(event.dedupe_key) ?? true)),
      closedWaitsOfCard: () => [{ id: 'Q1', event_id: 9, type: OWNER_WAIT_CLOSED }],
      pathsOutsideTheBody: () => [WIDENED],
    } as unknown as HoldReads

    expect(pathsStillOutsideOn(closed, CARD, 5, [WIDENED])).toEqual(outside)
  })
})

describe('an owner launch applies itself', () => {
  it('puts a card stopped on any stop back in the queue and queues its launch', () => {
    const w = world()
    stoppedOnTheOwner(w)
    sayToOwnerChannel(w.channel, ownerMoveCommand('launch', CARD), new Date(at(1)))

    const outcome = asked(w, ['owner.launch', '--card', String(CARD)])

    expect(outcome).toMatchObject({ type: REQUEST_DONE, detail: expect.stringContaining(`card #${CARD} is back in the queue from its stop`) })
    expect(stateOf(w)).toBe('queued')
    expect(w.db.prepare(`SELECT state FROM tasks WHERE queue = 'launch' AND card_id = ? ORDER BY id DESC LIMIT 1`).get(CARD)).toEqual({ state: 'queued' })
    w.db.close()
  })

  it('refuses at the request a move that does not fit the card state, names the move that fits and keeps the owner word', () => {
    const w = world()
    append(w, CARD_STARTED, { session: 's-80', worktree: `/trees/mc-${CARD}`, branch: `feat/card-${CARD}`, base: 'f'.repeat(40), pid: 1, pgid: 1, contour: 'cheap' }, 'owner-answers')
    expect(stateOf(w)).toBe('running')
    const said = sayToOwnerChannel(w.channel, ownerMoveCommand('launch', CARD), new Date(at(1)))

    expect(asked(w, ['owner.launch', '--card', String(CARD)])).toMatchObject({ type: REQUEST_REFUSED, detail: `owner.launch refused at the request: card #${CARD} is running, and owner.launch moves only a card that is queued or stopped; the move that fits: owner.stop, then owner.launch` })
    expect([existsSync(said), existsSync(`${said}${USED_WORD}`)]).toEqual([true, false])
    w.db.close()
  })
})

describe('a shard renewal applies itself', () => {
  const ending = { id: 'shard-a', scope: SCOPE, until: '2026-12-08T10:47:46.850Z' }
  const other = { id: 'shard-b', scope: 'merge', until: '2026-12-08T12:00:00.000Z' }
  const renewal = { id: 'shard-c', scope: SCOPE, until: '2026-12-09T08:50:00.000Z' }

  it('one renewal closes every renewal wait it covers', () => {
    const w = world()
    const texts = [endingShardsText([ending], NOW), endingShardsText([other], NOW)]
    const ids = texts.map((text, index) => {
      appendEvent(w.db, { ts: at(index), type: OWNER_WAIT_OPENED, actor: SHARD_TERM_ACTOR, cardId: null, pr: null, head: null, dedupeKey: `${OWNER_WAIT_OPENED}:Q90${index}`, payload: { id: `Q90${index}`, need: 'command', text, command: 'renew', lift: { on: ['owner-answer'] } }, legacy: false })
      return `Q90${index}`
    })
    reduce(w.db, 'pending', busProjections())
    const clock = (): Date => new Date(at(10))

    expect(new WaitLifts(clock, { ...waitLiftParts(w.db, clock), liveShards: () => [ending, other] }).step()).toEqual([])
    const lines = new WaitLifts(clock, { ...waitLiftParts(w.db, clock), liveShards: () => [ending, other, renewal] }).step()
    reduce(w.db, 'pending', busProjections())

    expect(lines).toEqual(ids.map(id => `${id} ${renewedShardAnswer(renewal)}`))
    expect(ids.map(id => cardBusOnTheFake(w.db).ownerWaitOf(id)?.state)).toEqual(['closed', 'closed'])
    w.db.close()
  })

  it('a renewal of a narrower scope or an earlier end renews nothing, and a covered shard opens no notice', () => {
    expect(renewalOf(endingShardsText([ending], NOW), [{ ...renewal, scope: 'merge' }])).toBeNull()
    expect(renewalOf(endingShardsText([ending], NOW), [{ ...renewal, until: '2026-12-08T10:00:00.000Z' }])).toBeNull()
    expect(renewalOf('no shard named here', [renewal])).toBeNull()
    const asks: string[] = []
    const term = (live: typeof ending[]): ShardTerm => new ShardTerm({ noticeHours: 2, renewal: 'renew', active: () => live, expired: () => [], noticed: () => false, ask: (wait) => {
      asks.push(wait.text)
      return `Q${asks.length}`
    }, retire: () => {} }, () => NOW)
    term([ending, renewal]).step()
    expect(asks).toEqual([])
    term([ending]).step()
    expect(asks).toEqual([endingShardsText([ending], NOW)])
  })
})

describe('the requests the bus does not know and the waits it does not hold', () => {
  it('an unknown request kind is refused with its name', () => {
    expect(dispatchRequest(null as never, 'merge.now' as never, 1, {})).toEqual({ done: false, why: expect.stringContaining('unknown request kind "merge.now"') })
  })

  it('every request kind has its own file and the dispatcher reaches it', async () => {
    for (const kind of REQUEST_KINDS) {
      const kindFile = path.join(REQUESTS_DIR, requestFileOf(kind))
      expect(existsSync(kindFile), kind).toBe(true)
      const file = await import(pathToFileURL(kindFile).href) as { execute: unknown }
      expect(REQUEST_EXECUTORS[kind], kind).toBe(file.execute)
    }
  })

  it('no two kinds share a file, and every file there is a kind or a named shared part', () => {
    const kindFiles = REQUEST_KINDS.map(requestFileOf)
    expect(new Set(kindFiles).size).toBe(REQUEST_KINDS.length)
    expect(readdirSync(REQUESTS_DIR).filter(file => file.endsWith('.ts') && !SHARED_REQUEST_FILES.includes(file)).sort()).toEqual([...kindFiles].sort())
  })

  it('the dispatcher names exactly the kinds of REQUEST_KINDS', () => {
    expect(Object.keys(REQUEST_EXECUTORS).sort()).toEqual([...REQUEST_KINDS].sort())
  })

  it('dispatchRequest answers with the executor of the kind it is given', () => {
    const refusals: Partial<Record<RequestKind, string>> = { 'mode': 'mode names null', 'tree.cut': 'tree.cut names no card', 'numbers.foreign': 'numbers.foreign needs --ids' }
    for (const [kind, why] of Object.entries(refusals) as [RequestKind, string][])
      expect(dispatchRequest(null as never, kind, ASKED, SEEDED), kind).toMatchObject({ done: false, why: expect.stringContaining(why) })
  })

  it('window-requests.ts holds no table of executors any more', () => {
    expect(readFileSync(WINDOW_REQUESTS, 'utf8')).not.toMatch(/\bexecutors\b/)
  })

  it('the handoff lists only the waits the bus holds open', () => {
    const draft = 'owner waits: Q1 open; Q2 open; Q3 answered'
    expect(ownerWaits(draft, () => 'OPEN', { kind: 'read', ids: ['Q2'] }).refusals).toEqual(['[handoff:write] owner waits: Q1 is not an open wait in the bus; the window lists waits from the bus only'])
    expect(ownerWaits(draft, () => 'OPEN', { kind: 'unread' }).refusals).toEqual([])
  })
})
