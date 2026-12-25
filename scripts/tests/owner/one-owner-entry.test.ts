import type { RequestOutcome, RequestTools } from '../../window/window-requests.js'
import type { MergeBench } from '../bus/merge-bench.js'
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import process from 'node:process'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, describe, expect, it } from 'vitest'
import { OWNER_ANSWER_START } from '../../core/consumer-commands.js'
import { WINDOW_REQUEST } from '../../core/events.js'
import { ANSWER_SOURCE } from '../../core/inbox.js'
import { CARD_ACTIONS, ownerMergeLine, ownerMoveCommand, ownerOptionForm, ownerWaitCommand } from '../../core/owner-commands.js'
import { OWNER_WAIT_NEEDS, Rejection } from '../../core/stored-event.js'
import { runOwnerAnswer } from '../../owner/answer-process.js'
import { decisionsFileOf } from '../../policy/decisions/decisions.js'
import { decisionsAdderOfBus, decisionsSettlerOfBus } from '../../policy/decisions/projection.js'
import { allowLiveCommand, liveDecisionOf } from '../../policy/live-decision.js'
import { decisionsInForceAt } from '../../policy/shards.js'
import { ownerAnswerReads, requestFromWindow, WindowRequests } from '../../window/window-requests.js'
import { busOnFakeStore, decisionEventReadsOnFakeStore, openOwnerWaitOnFakeStore, windowRequestBusOnFakeStore } from '../bus/bus-fake.js'
import { sha } from '../bus/github-fake.js'
import { BUS_CONTRACT, cardBusOnTheFake, eventsOf, LAUNCH_BUS, liveBench, projectionsOnTheFake } from '../bus/merge-bench.js'

const DECISION_EVENT_READS = decisionEventReadsOnFakeStore(DatabaseSync, Rejection)
const WINDOW_REQUEST_BUS = windowRequestBusOnFakeStore(Rejection, { contract: BUS_CONTRACT, cardBusOf: cardBusOnTheFake, launch: LAUNCH_BUS })
const openOwnerWait = openOwnerWaitOnFakeStore(Rejection)
const { reduce } = busOnFakeStore(DatabaseSync, Rejection)

interface Room {
  bench: MergeBench
  channel: string
}

const CARD = 2143
const PR = 2200
const TASK_KEY = 'answer:2143:2200'
const SHELL_COMMAND = 'rm /tmp/bus.lock'
const PLACEHOLDER = '"…"'
const THEN = ' && '
const MOVE_REASON = 'the owner moves it'
const rooms: { bench: MergeBench, root: string }[] = []

afterEach(() => {
  for (const { bench, root } of rooms.splice(0)) {
    bench.close()
    rmSync(root, { recursive: true, force: true })
  }
})

function room(): Room {
  const bench = liveBench()
  const root = mkdtempSync(path.join(tmpdir(), 'one-owner-entry-'))
  rooms.push({ bench, root })
  writeFileSync(decisionsFileOf(bench.busPath), '')
  bench.gitHub.open({ number: PR, head: sha('a'), body: `#${CARD} a-card [implement/netwatch/M/cheap/auto] · depends — · blocks —` })
  bench.tick()
  return { bench, channel: path.join(root, 'owner-answers') }
}

function refuse(): never {
  throw new Error('an answer uses no other tool')
}

function tools(at: Room): RequestTools {
  return { treeOf: refuse, exists: refuse, cutTree: refuse, dryRunOf: refuse, addDecision: decisionsAdderOfBus(at.bench.db, at.bench.busPath, at.bench.clock.now, DECISION_EVENT_READS), settleDecisions: decisionsSettlerOfBus(at.bench.db, at.bench.busPath, at.bench.clock.now, projectionsOnTheFake(), DECISION_EVENT_READS), causeHolds: refuse, closePr: refuse, closeDropped: () => [] }
}

function busRun(at: Room): RequestOutcome[] {
  reduce(at.bench.db, 'pending', projectionsOnTheFake())
  const outcomes = new WindowRequests(at.bench.db, at.bench.clock.now, tools(at), WINDOW_REQUEST_BUS, at.channel, () => null, process.cwd(), at.bench.gitHub.client).run()
  reduce(at.bench.db, 'pending', projectionsOnTheFake())
  return outcomes
}

function waitAsking(at: Room, need: string, command: string | null): string {
  const wait = openOwnerWait(at.bench.db, at.bench.clock.now().toISOString(), 'policy', { need: need as typeof OWNER_WAIT_NEEDS[number], text: `card #${CARD} waits on ${need} ${command ?? ''}`, card: CARD, pr: PR, ...(command === null ? {} : { command }) })
  reduce(at.bench.db, 'pending', projectionsOnTheFake())
  return wait
}

function printedFor(at: Room, wait: string, asked: string | null = null): string {
  const row = cardBusOnTheFake(at.bench.db).openOwnerWaits().find(open => open.id === wait)!
  const printed = ownerWaitCommand({ id: row.id, need: row.need, card: row.card, pr: row.pr }, asked)
  expect(row.command).toBe(printed)
  return printed
}

function ownerRuns(at: Room, printed: string): number {
  expect(printed.startsWith(`${OWNER_ANSWER_START} `)).toBe(true)
  const filled = printed.slice(OWNER_ANSWER_START.length + 1).replace('<option> [comment]', '1').replace(PLACEHOLDER, MOVE_REASON)
  return answers(at, ...filled.split(' '))
}

function answers(at: Room, ...args: string[]): number {
  return runOwnerAnswer(args, at.bench.db, at.channel, at.bench.clock.now(), () => {}, requestFromWindow.bind(null, WINDOW_REQUEST_BUS), ownerAnswerReads.bind(null, WINDOW_REQUEST_BUS))
}

function requestsOf(at: Room): Record<string, unknown>[] {
  return eventsOf(at.bench.db, WINDOW_REQUEST) as Record<string, unknown>[]
}

function stateOf(at: Room, wait: string): string {
  return (at.bench.db.prepare('SELECT state FROM owner_waits WHERE id = ?').get(wait) as { state: string }).state
}

function channelWords(at: Room): string {
  return readdirSync(at.channel).map(file => readFileSync(path.join(at.channel, file), 'utf8')).join('\n')
}

const ASKED_BY_NEED: Readonly<Record<typeof OWNER_WAIT_NEEDS[number], string | null>> = {
  decision: null,
  merge: null,
  command: SHELL_COMMAND,
}

describe('one owner entry: the board prints owner:answer and owner:answer does the rest', () => {
  it('the allow-live line the owner is handed, run as printed with no wait open, records the general decision that switches the queue live', () => {
    const at = room()
    const printed = allowLiveCommand('merge')
    expect(printed.startsWith(`${OWNER_ANSWER_START} `)).toBe(true)
    const [named, ...said] = printed.slice(OWNER_ANSWER_START.length + 1).split(' ')
    expect(liveDecisionOf(decisionsInForceAt(at.bench.db, at.bench.clock.now()), 'merge')).toBeNull()

    const shellArgument = said.join(' ').replace(/^"|"$/g, '')
    expect(answers(at, named!, shellArgument)).toBe(0)
    const outcomes = busRun(at)

    expect(outcomes, JSON.stringify(outcomes)).toMatchObject([{ kind: 'done' }])
    expect(liveDecisionOf(decisionsInForceAt(at.bench.db, at.bench.clock.now()), 'merge')).not.toBeNull()
    expect(cardBusOnTheFake(at.bench.db).openOwnerWaits()).toEqual([])
  })

  it.each(OWNER_WAIT_NEEDS)('every owner wait need prints one line that closes it: %s', (need) => {
    const at = room()
    const wait = waitAsking(at, need, ASKED_BY_NEED[need])

    const printed = printedFor(at, wait, ASKED_BY_NEED[need])

    if (need === 'merge') {
      expect(printed).toBe(ownerMergeLine(PR))
      at.bench.gitHub.close(PR, true)
      at.bench.tick()
      reduce(at.bench.db, 'pending', projectionsOnTheFake())
      expect(stateOf(at, wait)).toBe('closed')
      return
    }
    expect(printed).toBe(`${OWNER_ANSWER_START} ${wait} <option> [comment]`)
    expect(ownerRuns(at, printed)).toBe(0)
    const outcomes = busRun(at)
    expect(outcomes, JSON.stringify(outcomes)).toMatchObject([{ kind: 'done' }])
    expect(stateOf(at, wait)).toBe('closed')
  })

  it.each(CARD_ACTIONS)('a wait that asks a move prints the action and then the answer, and each does its own part: %s', (action) => {
    const at = room()
    const asked = ownerMoveCommand(action, CARD)
    const wait = waitAsking(at, 'command', asked)

    const printed = printedFor(at, wait, asked)

    const [move, answer] = printed.split(THEN)
    expect(move).toBe(`${OWNER_ANSWER_START} #${CARD} ${action}${action === 'drop' ? ` ${PLACEHOLDER}` : ''}`)
    expect(answer).toBe(ownerOptionForm(wait))
    expect(ownerRuns(at, move!)).toBe(0)
    expect(requestsOf(at)).toEqual([{ kind: `owner.${action}`, card: CARD, ...(action === 'drop' ? { reason: MOVE_REASON } : {}), from: ANSWER_SOURCE }])
    expect(channelWords(at)).toContain(asked)
    expect(ownerRuns(at, answer!)).toBe(0)
    expect(requestsOf(at).map(request => request.kind)).toEqual([`owner.${action}`, 'owner.answer'])
    busRun(at)
    expect(stateOf(at, wait)).toBe('closed')
  })

  it('a refused move leaves its wait open', () => {
    const at = room()
    const wait = waitAsking(at, 'command', ownerMoveCommand('stop', CARD))

    expect(answers(at, `#${CARD}`, 'stop')).toBe(0)

    expect(busRun(at)).toMatchObject([{ kind: 'refused' }])
    expect(stateOf(at, wait)).toBe('open')
  })

  it('a wait that asks a requeue prints only the answer, for a requeue names a task and no card', () => {
    const at = room()
    const asked = ownerMoveCommand('requeue', TASK_KEY)
    const wait = waitAsking(at, 'command', asked)

    expect(printedFor(at, wait, asked)).toBe(ownerOptionForm(wait))
  })

  it.each(CARD_ACTIONS)('the action %s takes a comment as the reason of the move', (action) => {
    const at = room()

    expect(answers(at, `#${CARD}`, action, ...MOVE_REASON.split(' '))).toBe(0)

    expect(requestsOf(at)).toEqual([{ kind: `owner.${action}`, card: CARD, reason: MOVE_REASON, from: ANSWER_SOURCE }])
  })

  it('a drop with no reason, a requeue and an action with a colon write nothing', () => {
    const at = room()
    for (const said of [['drop'], ['requeue', MOVE_REASON], ['launch:', MOVE_REASON], ['Launch'], [`launch ${MOVE_REASON}`]])
      expect(answers(at, `#${CARD}`, ...said), said.join(' ')).toBe(2)
    expect(requestsOf(at)).toEqual([])
  })

  it('an action by card with several open move waits writes the move and answers none of them', () => {
    const at = room()
    waitAsking(at, 'command', ownerMoveCommand('launch', CARD))
    waitAsking(at, 'command', ownerMoveCommand('takeover', CARD))

    expect(answers(at, `#${CARD}`, 'launch')).toBe(0)

    expect(requestsOf(at).map(request => request.kind)).toEqual(['owner.launch'])
    expect(cardBusOnTheFake(at.bench.db).openOwnerWaits()).toHaveLength(2)
  })

  it('a window command and a shell command stay as they were', () => {
    const at = room()
    const amend = `pnpm bus:request amend --card ${CARD}`
    expect(printedFor(at, waitAsking(at, 'command', amend), amend)).toBe(amend)
    expect(ownerWaitCommand({ id: 'Q9', need: 'command', card: null, pr: null }, SHELL_COMMAND)).toBe(ownerOptionForm('Q9'))
  })

  it('a wait asking an owner move whose arguments do not parse prints it as it is', () => {
    const at = room()
    const unparsed = 'pnpm bus:request owner.stop'

    expect(printedFor(at, waitAsking(at, 'command', unparsed), unparsed)).toBe(unparsed)
  })
})
