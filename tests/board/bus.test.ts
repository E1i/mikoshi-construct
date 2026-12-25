import type { Lease, NodeStep } from '../../scripts/tests/bus/bus-fake.js'
import type { BoardBus, BusFacts, BusReading } from '../../src/commands/board/bus.js'
import type { BusSeed, SeedBeat, SeedCard, SeedEvent } from './bus-fixture.js'
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { describe, expect, it } from 'vitest'
import { windowQuestion } from '../../scripts/core/bus-questions.js'
import { registerCardFunctions } from '../../scripts/core/card-functions.js'
import { CARD_WAITING, PROCESS_HEARTBEAT, WITNESS_DOWNGRADE } from '../../scripts/core/events.js'
import { CARD_BLOCKS, ownerQuestionAnsweredOn } from '../../scripts/core/inbox.js'
import { ofCard as pullsOfCard } from '../../scripts/core/pr-readings.js'
import { Rejection } from '../../scripts/core/stored-event.js'
import * as intake from '../../scripts/intake/bus-intake.js'
import { SILENT_MS } from '../../scripts/supervisor/liveness-sites.js'
import { slotsVariable } from '../../scripts/supervisor/scheduler.js'
import { BOARD_PAGE_BUS } from '../../scripts/tests/bus/board-on-fake.js'
import { busOnFakeStore, composeBusOnFakeStore, intakeOnFakeStore, NodeOnFakeStore, nodeSupplyOnFakeStore, windowRequestBusOnFakeStore } from '../../scripts/tests/bus/bus-fake.js'
import { BUS_CONTRACT, cardBusOnTheFake, cardTransitionsOnTheFake, LAUNCH_BUS, projectionsOnTheFake } from '../../scripts/tests/bus/merge-bench.js'
import { ownerChooses } from '../../scripts/tests/bus/option-answer.js'
import { requestFromWindow, WindowRequests } from '../../scripts/window/window-requests.js'
import { blocksJsonOfLine } from '../../src/card/grammar.js'
import { latestCardEvents } from '../../src/commands/board/bus-lanes.js'
import { SESSION_SHOWN_MINUTES, SUBAGENT_SHOWN_HOURS } from '../../src/commands/board/bus-sessions.js'
import { busReaderAt, openTasks } from '../../src/commands/board/bus.js'
import { flowLines } from '../../src/commands/board/screens.js'
import { openReadOnlyBus } from '../../src/commands/cost/bus.js'
import { runAdmit } from '../../src/commands/intake/admit.js'
import { downgradeQuestion } from '../../src/commands/intake/downgrade-answer.js'
import { runMove } from '../../src/commands/intake/move.js'
import { PLAIN_LORE } from '../../src/ui/lore/index.js'
import { checkMatrix, subagent, writeBus } from './bus-fixture.js'

const { board: BOARD_BUS } = BOARD_PAGE_BUS
const { busCardEvents } = intakeOnFakeStore(Rejection, { intake, contract: BUS_CONTRACT, cardsOf: cardBusOnTheFake })
const composeBus = composeBusOnFakeStore({
  cardFunctions: db => registerCardFunctions(db, CARD_BLOCKS, blocksJsonOfLine),
  questionAnswered: (db, stop) => ownerQuestionAnsweredOn(cardBusOnTheFake(db), stop, cardId => pullsOfCard(db, cardId).filter(row => row.state === 'merged').map(row => row.event_id)),
})
const NODE_SUPPLY = nodeSupplyOnFakeStore(cardTransitionsOnTheFake())
const WINDOW_REQUEST_BUS = windowRequestBusOnFakeStore(Rejection, { contract: BUS_CONTRACT, cardBusOf: cardBusOnTheFake, launch: LAUNCH_BUS })
const { appendEvent, openBus, reduce } = busOnFakeStore(DatabaseSync, Rejection)

const NOW = new Date('2026-10-02T12:00:00.000Z')
const HOUR = 3_600_000

class IdleMergeNode extends NodeOnFakeStore {
  constructor(db: DatabaseSync, clock: () => Date, slots: string) {
    super('merge', { rejection: Rejection, silentMs: SILENT_MS, db, clock, session: 'board', mode: 'shadow', env: { [slotsVariable('merge')]: slots }, supply: NODE_SUPPLY })
    this.subscribe(['probe.seen'])
  }

  protected candidates(): [] {
    return []
  }

  protected handle(lease: Lease): NodeStep {
    return { kind: 'done', taskKey: lease.taskKey }
  }
}

function ago(milliseconds: number): string {
  return new Date(NOW.getTime() - milliseconds).toISOString()
}

function scratch(): string {
  return mkdtempSync(path.join(tmpdir(), 'construct-board-bus-'))
}

function read(seed: BusSeed): BusReading {
  return busReaderAt(writeBus(path.join(scratch(), 'bus.db'), seed), () => NOW)(BOARD_BUS)
}

function facts(seed: BusSeed): BusFacts {
  const reading = read(seed)
  if (reading.status !== 'read')
    throw new Error(`the bus was ${reading.status}`)
  return reading.facts
}

describe('the board bus reader', () => {
  it('no decision and no Path line makes a goal: a bus without an open plan has none', () => {
    const cards = [{ id: 10, state: 'merged', lane: null, line: null, text: 'do it\n\nPath (D-76): cheap — 0.44\n' }]
    expect(facts({ cards, decisions: [[193, '[owner] 0.44 scope is the list']] }).goal).toBeNull()
  })

  it('reads every card with its state, lane and card line, in card order', () => {
    expect(facts({ cards: [{ id: 2, state: 'changes', lane: null, line: null }, { id: 1, state: 'queued', lane: 'a', line: 'card: #1 alpha' }] }).cards).toEqual([
      { id: 1, state: 'queued', stage: 'queue', lane: 'a', line: 'card: #1 alpha', since: null, body: true, closed: false, closedAt: null },
      { id: 2, state: 'changes', stage: 'answer/changes', lane: null, line: null, since: null, body: true, closed: false, closedAt: null },
    ])
  })

  it('the stage of every live card matches its task in the bus queue', () => {
    const card = (id: number, state: string): SeedCard => ({ id, state, lane: null, line: null })
    const read = facts({
      cards: [card(1, 'running'), card(2, 'running'), card(3, 'in_review'), card(4, 'running'), card(5, 'queued'), card(6, 'merged'), card(7, 'stopped'), card(8, 'dropped'), card(9, 'closed'), card(10, 'running')],
      tasks: [
        { queue: 'review', card: 1, pr: null, head: null, state: 'queued' },
        { queue: 'answer', card: 3, pr: null, head: null, state: 'leased' },
        { queue: 'merge', card: 4, pr: null, head: null, state: 'leased' },
        { queue: 'review', card: 4, pr: null, head: null, state: 'completed' },
        { queue: 'launch', card: 5, pr: null, head: null, state: 'queued' },
        { queue: 'answer', card: 7, pr: null, head: null, state: 'queued' },
      ],
      events: [{ ts: ago(HOUR), type: 'card.verified', card: 10, payload: '{}' }],
    })
    expect(read.cards.map(each => [each.id, each.stage])).toEqual([
      [1, 'review'],
      [2, 'in work'],
      [3, 'answer/changes'],
      [4, 'ready'],
      [5, 'queue'],
      [6, 'merged'],
      [7, 'stopped'],
      [8, 'dropped'],
      [9, 'dropped'],
      [10, 'merged'],
    ])
  })

  it('the board infers no wait from a stopped question, an authority denial or a version PR: it reads only owner_waits', () => {
    expect(facts({}).waits).toEqual([])
    const read = facts({
      cards: [{ id: 1, state: 'stopped', lane: null, line: null }, { id: 2, state: 'in_review', lane: null, line: null }],
      prs: [{ pr: 20, card: 2, state: 'open' }, { pr: 669, card: null, state: 'open' }],
      events: [
        { ts: ago(3 * HOUR), type: 'card.stopped', card: 1, payload: JSON.stringify({ reason: 'question.owner', detail: 'which path?' }) },
        { ts: ago(HOUR), type: 'policy.denied', card: 2, pr: 20, payload: JSON.stringify({ kind: 'authority', detail: 'changes architecture/security-invariants.md' }) },
      ],
    })
    expect(read.waits).toEqual([])
  })

  it('a wait on a weakened witness shows the question of that witness, and one opened before the questions shows none', () => {
    const file = path.join(scratch(), 'bus.db')
    const db = composeBus(openBus(file))
    const questions = ['W1', 'W2'].map(id => downgradeQuestion(1213, { id, old: `old ${id}`, weaker: `new ${id}`, unfit: false }))
    const asks = (card: number, actions: readonly string[], asked: object): void => {
      appendEvent(db, { ts: NOW.toISOString(), type: CARD_WAITING, actor: 'worker:intake:s1', cardId: card, pr: null, head: null, dedupeKey: `${CARD_WAITING}:${card}`, payload: { reason: WITNESS_DOWNGRADE, actions, ...asked }, legacy: false })
    }
    try {
      asks(1213, ['lower W1', 'lower W2'], { questions })
      asks(1214, ['lower W1'], {})
      reduce(db, 'pending', projectionsOnTheFake())
      const reading = busReaderAt(file, () => NOW)(BOARD_BUS)
      const waits = reading.status === 'read' ? reading.facts.waits : []
      expect(waits.filter(({ card }) => card === 1213).map(({ question }) => question)).toEqual(questions)
      expect(waits.filter(({ card }) => card === 1214)).toEqual([expect.not.objectContaining({ question: expect.anything() })])
    }
    finally {
      db.close()
    }
  })

  it('a wait the window opened shows on the board until it is closed', () => {
    const file = path.join(scratch(), 'bus.db')
    const db = composeBus(openBus(file))
    const clock = (): Date => NOW
    const refusing = (): never => {
      throw new Error('not used by an owner wait')
    }
    const channel = path.join(scratch(), 'owner-answers')
    const requests = new WindowRequests(db, clock, { treeOf: refusing, exists: refusing, cutTree: refusing, dryRunOf: refusing, addDecision: refusing, causeHolds: refusing, closePr: refusing, closeDropped: () => [] }, WINDOW_REQUEST_BUS, channel)
    const board = busReaderAt(file, clock)
    const waitsOnTheBoard = (): BusFacts['waits'] => {
      const reading = board(BOARD_BUS)
      return reading.status === 'read' ? reading.facts.waits : []
    }
    try {
      requestFromWindow(WINDOW_REQUEST_BUS, db, ago(HOUR), 'window-1', { kind: 'owner.wait', need: 'decision', text: 'which path for #1213?', card: 1213 })
      expect(requests.run().map(outcome => outcome.detail)).toEqual(['opened Q1'])
      reduce(db, 'pending', projectionsOnTheFake())
      expect(waitsOnTheBoard()).toEqual([{ id: 'Q1', need: 'decision', text: 'which path for #1213?', command: 'construct-answer Q1 "…"', card: 1213, pr: null, since: NOW.toISOString(), lifter: 'owner', decision: null, question: windowQuestion({ need: 'decision', text: 'which path for #1213?', card: 1213, pr: null }) }])
      requestFromWindow(WINDOW_REQUEST_BUS, db, NOW.toISOString(), 'window-1', ownerChooses(db, channel, 'Q1', 1, NOW))
      expect(requests.run().map(outcome => outcome.kind)).toEqual(['done'])
      expect(waitsOnTheBoard()).toEqual([])
      reduce(db, 'pending', projectionsOnTheFake())
      expect(waitsOnTheBoard()).toEqual([])
    }
    finally {
      db.close()
    }
  })

  it('a card lane is its latest lane.assigned, and a merged, closed or dropped card has none', () => {
    const assigned = (card: number, lane: string, lanes: number): SeedEvent => ({ ts: ago(60_000), type: 'lane.assigned', card, payload: JSON.stringify({ lane, lanes }) })
    const read = facts({
      cards: [{ id: 1, state: 'queued', lane: 'lane-3', line: null }, { id: 2, state: 'merged', lane: 'lane-1', line: null }, { id: 3, state: 'closed', lane: 'lane-2', line: null }, { id: 4, state: 'dropped', lane: 'lane-2', line: null }],
      events: [assigned(1, 'lane-1', 2)],
    })
    expect(read.cards.map(card => [card.id, card.lane])).toEqual([[1, 'lane-1'], [2, null], [3, null], [4, null]])
  })

  it('a merged or closed card has no session tile, whatever its last pulse', () => {
    const beat = (card: number): SeedEvent => ({ ts: ago(60_000), type: 'session.heartbeat', card, payload: JSON.stringify({ session: `s${card}`, step: 'launch' }) })
    const services = facts({
      cards: [{ id: 1, state: 'running', lane: null, line: null }, { id: 2, state: 'merged', lane: null, line: null }, { id: 3, state: 'closed', lane: null, line: null }, { id: 4, state: 'running', lane: null, line: null }],
      events: [beat(1), beat(2), beat(3), beat(4), { ts: ago(HOUR), type: 'card.verified', card: 4, payload: '{}' }],
    }).services
    expect(services.map(service => service.task)).toEqual(['#1'])
  })

  it('a card that moved from launch to review has no launch tile', () => {
    const beat = (card: number, step: string, minutes: number): SeedEvent => ({ ts: ago(minutes * 60_000), type: 'session.heartbeat', card, payload: JSON.stringify({ session: `s${card}`, step }) })
    const card = (id: number, state: string): SeedCard => ({ id, state, lane: null, line: null })
    const services = facts({
      cards: [card(1196, 'in_review'), card(1194, 'queued'), card(1, 'running'), card(2, 'in_review'), card(3, 'running'), card(4, 'running')],
      tasks: [{ queue: 'review', card: 2, pr: null, head: null, state: 'queued' }],
      events: [beat(1196, 'launch', 4), beat(1194, 'launch', 1), beat(1, 'launch', 1), beat(2, 'review', 1), beat(3, 'session', 1), beat(4, 'launch', SESSION_SHOWN_MINUTES + 1)],
    }).services
    expect(services.map(service => service.task)).toEqual(['#1', '#2', '#3'])
  })

  it('a card with no card body, or closed through task:close, is not in Flow, and a session death is the last failure', () => {
    const read = facts({
      cards: [{ id: 170, state: 'queued', lane: null, line: null, body: false }, { id: 1068, state: 'running', lane: null, line: null }, { id: 1071, state: 'running', lane: null, line: null }],
      events: [
        { ts: ago(2 * HOUR), type: 'card.verified', card: 1068, payload: JSON.stringify({ sharedBy: 'D-189' }) },
        { ts: ago(3 * HOUR), type: 'card.fell', card: 7, payload: '{}' },
        { ts: ago(HOUR), type: 'card.stopped', card: 1071, dedupe: 'card.stopped:session-end:launch:1071', payload: '{}' },
      ],
    })
    expect(flowLines(read.cards, PLAIN_LORE).slice(0, 2)).toEqual(['planned (0): —', 'in work (1): #1071'])
    expect(read.failure).toBe(`card #1071 lost its session at ${ago(HOUR)}`)
  })

  it('the last card.stopped with reason fault is the last failure', () => {
    const read = facts({ events: [
      { ts: ago(3 * HOUR), type: 'card.stopped', card: 1111, dedupe: 'card.stopped:session-end:launch:1111', payload: JSON.stringify({ reason: 'fault', detail: 'session ended' }) },
      { ts: ago(2 * HOUR), type: 'card.stopped', card: 1181, dedupe: 'card.stopped:no-pull-request:launch:1181', payload: JSON.stringify({ reason: 'fault', detail: 'no pull request' }) },
      { ts: ago(HOUR), type: 'card.stopped', card: 1182, payload: JSON.stringify({ reason: 'fault', detail: 'the answer session left it' }) },
      { ts: ago(HOUR / 2), type: 'card.stopped', card: 1183, payload: JSON.stringify({ reason: 'question-owner', detail: 'a question' }) },
    ] })
    expect(read.failure).toBe(`card #1182 stopped on a fault at ${ago(HOUR)}`)
  })

  it('names the step of each leased task: a review by its verdict, any other queue by its short head', () => {
    const services = facts({
      verdicts: [[9, 'changes'], [10, null]],
      tasks: [
        { queue: 'review', card: 3, pr: 9, head: null, state: 'leased' },
        { queue: 'review', card: 4, pr: 10, head: null, state: 'leased' },
        { queue: 'answer', card: 5, pr: null, head: 'abcdef1234567890', state: 'leased' },
        { queue: 'merge', card: 6, pr: null, head: null, state: 'leased' },
        { queue: 'review', card: 7, pr: null, head: null, state: 'queued' },
      ],
    }).services
    expect(services).toEqual([
      { role: 'review', task: '#3', tree: null, step: 'review changes' },
      { role: 'review', task: '#4', tree: null, step: 'review pending' },
      { role: 'answer', task: '#5', tree: null, step: 'answer abcdef1' },
      { role: 'merge', task: '#6', tree: null, step: 'merge' },
    ])
  })

  it('counts queued and leased review tasks as the review queue, and nothing else', () => {
    expect(facts({
      tasks: [
        { queue: 'review', card: 1, pr: null, head: null, state: 'queued' },
        { queue: 'review', card: 2, pr: null, head: null, state: 'leased' },
        { queue: 'review', card: 3, pr: null, head: null, state: 'done' },
        { queue: 'answer', card: 4, pr: null, head: null, state: 'queued' },
      ],
    }).reviewQueue).toBe(2)
  })

  it('names the last card that fell, and none when no card fell', () => {
    expect(facts({}).failure).toBeNull()
    expect(facts({ events: [
      { ts: ago(2 * HOUR), type: 'card.fell', card: 7, payload: '{}' },
      { ts: ago(HOUR), type: 'card.fell', card: 8, payload: '{}' },
    ] }).failure).toBe(`card #8 fell at ${ago(HOUR)}`)
    expect(facts({ events: [{ ts: null, type: 'card.fell', card: null, payload: '{}' }] }).failure).toBe('card #? fell')
  })

  it('a window subagent is at work from its start until its end, and an end without a start changes nothing', () => {
    const services = facts({ events: [
      subagent(ago(HOUR), { session: 's1', role: 'implementer', task: '#1071', tree: '/t', phase: 'started', step: 'implement 1/3 @ high' }),
      subagent(ago(HOUR), { session: 's2', role: 'review', task: '#1072', phase: 'started' }),
      subagent(ago(HOUR), { session: 's9', role: 'brief', task: '#1', phase: 'ended' }),
      subagent(ago(HOUR / 2), { session: 's2', role: 'review', task: '#1072', phase: 'ended' }),
    ] }).services
    expect(services).toEqual([{ role: 'window', task: 'miko', tree: null, step: 'subagents at work', session: 's1', subagents: [{ name: 'implementer', context: null, spent: null, at: ago(HOUR) }] }])
  })

  it('a window subagent with no session, role or task falls back to role:task, agent and —, and a corrupt payload reads as an empty one', () => {
    const services = facts({ events: [
      subagent(ago(HOUR), { role: 'scan', task: '#5', phase: 'started' }),
      subagent(ago(HOUR), { role: 'scan', task: '#5', phase: 'started', step: 'again' }),
      subagent(ago(HOUR), 'not json'),
      subagent(ago(HOUR), '[1, 2]'),
    ] }).services
    expect(services.flatMap(service => service.subagents ?? []).map(agent => agent.name)).toEqual(['scan', 'agent'])
  })

  it(`a window subagent whose start is older than ${SUBAGENT_SHOWN_HOURS} hours, or carries no time, has dropped out`, () => {
    const services = facts({ events: [
      subagent(ago(SUBAGENT_SHOWN_HOURS * HOUR + 1), { session: 'old', role: 'implementer', task: '#1', phase: 'started' }),
      subagent(null, { session: 'timeless', role: 'implementer', task: '#2', phase: 'started' }),
      subagent(ago(SUBAGENT_SHOWN_HOURS * HOUR), { session: 'edge', role: 'implementer', task: '#3', phase: 'started' }),
    ] }).services
    expect(services.flatMap(service => service.subagents ?? []).map(agent => agent.at)).toEqual([ago(SUBAGENT_SHOWN_HOURS * HOUR)])
  })

  it('the board shows the check matrix of a PR', () => {
    const head = 'b'.repeat(40)
    expect(facts({}).matrices).toEqual([])
    expect(facts({ events: [
      checkMatrix(922, 'a'.repeat(40), { full: null, killed: 9, survived: 9, notRun: 9 }),
      checkMatrix(922, head, { full: null, killed: 3, survived: 1, notRun: 2, skipped: 4 }),
      checkMatrix(921, null, { full: 'the change touches the harness', killed: 0, survived: 0, notRun: 0 }),
      checkMatrix(null, null, { killed: 1 }),
      checkMatrix(930, null, 'not json'),
    ] }).matrices).toEqual([
      { pr: 921, head: null, full: 'the change touches the harness', killed: 0, survived: 0, notRun: 0 },
      { pr: 922, head, full: null, killed: 3, survived: 1, notRun: 2 },
      { pr: 930, head: null, full: null, killed: 0, survived: 0, notRun: 0 },
    ])
  })

  it('the board shows the pulse and the free slots the bus records', () => {
    expect(facts({})).toMatchObject({ pulse: null, slots: [] })
    const seen = facts({
      tasks: [
        { queue: 'review', card: 1, pr: null, head: null, state: 'leased' },
        { queue: 'review', card: 2, pr: null, head: null, state: 'leased' },
        { queue: 'merge', card: 3, pr: null, head: null, state: 'leased' },
        { queue: 'review', card: 4, pr: null, head: null, state: 'queued' },
      ],
      events: [
        { ts: ago(5 * 60_000), type: 'netwatch.tick', card: null, payload: '{}' },
        { ts: ago(2 * 60_000), type: 'netwatch.tick', card: null, payload: '{}' },
      ],
    })
    expect(seen.pulse).toBe(ago(2 * 60_000))
    expect(seen.slots).toEqual([{ queue: 'merge', used: 1, total: null }, { queue: 'review', used: 2, total: null }])
  })

  it('a queue whose node has no heartbeat has no denominator', () => {
    const beat = (process: string, ts: string, payload: Record<string, unknown>): SeedBeat => ({ process, type: PROCESS_HEARTBEAT, ts, payload: JSON.stringify({ process, ...payload }) })
    const seen = facts({
      tasks: [
        { queue: 'review', card: 1, pr: null, head: null, state: 'leased' },
        { queue: 'merge', card: 2, pr: null, head: null, state: 'leased' },
      ],
      beats: [
        beat('bus:answer-old', ago(3 * 60_000), { queue: 'answer', slots: 3 }),
        beat('bus:answer', ago(2 * 60_000), { queue: 'answer', slots: 5 }),
        beat('bus:merge', ago(2 * 60_000), { queue: 'merge', slots: 1 }),
        beat('netwatch', ago(2 * 60_000), {}),
        beat('bus:review', ago(2 * 60_000), { queue: 'review', slots: 'two' }),
      ],
      events: [
        { ts: ago(60_000), type: PROCESS_HEARTBEAT, card: null, payload: JSON.stringify({ process: 'bus:close', queue: 'close', slots: 4 }) },
      ],
    })
    expect(seen.slots).toEqual([
      { queue: 'answer', used: 0, total: 5 },
      { queue: 'merge', used: 1, total: 1 },
      { queue: 'review', used: 1, total: null },
    ])
  })

  it('the slot total of a queue is what the last real node tick beat into the heartbeat table', async () => {
    const busFile = path.join(scratch(), 'bus.db')
    const db = composeBus(openBus(busFile))
    try {
      for (const [beatAt, slots] of [[ago(2 * 60_000), '2'], [ago(60_000), '3']] as const) {
        const controller = new AbortController()
        await new IdleMergeNode(db, () => new Date(beatAt), slots).run({ pause: async () => controller.abort(), signal: controller.signal })
      }
      expect(db.prepare('SELECT count(*) AS n FROM events WHERE type = ?').get(PROCESS_HEARTBEAT)).toEqual({ n: 0 })
    }
    finally {
      db.close()
    }
    const reading = busReaderAt(busFile, () => NOW)(BOARD_BUS)
    if (reading.status !== 'read')
      throw new Error(`the bus was ${reading.status}`)
    expect(reading.facts.slots).toEqual([{ queue: 'merge', used: 0, total: 3 }])
  })

  it('a card moved into parking reads dropped, not planned in its parking directory', () => {
    const root = scratch()
    const parking = path.join(root, 'parking')
    const file = path.join(parking, '1425.md')
    mkdirSync(path.dirname(file), { recursive: true })
    writeFileSync(file, 'card: #1425 folded-slice [implement/construct/S/cheap/auto] · depends — · blocks —\nbranch: feat/folded-slice\ntouches: src/a.ts\ncontinue: stop\nwho: shift\n\nFold the slice.\n')
    mkdirSync(path.join(root, 'repo', 'src'), { recursive: true })
    writeFileSync(path.join(root, 'repo', 'src', 'a.ts'), '')
    const busFile = path.join(root, 'bus.db')
    const db = composeBus(openBus(busFile))
    try {
      const events = busCardEvents(db, 'by-hand')
      expect(runAdmit({ file, dir: path.join(root, 'repo'), dryRun: false, autoConfirm: true, parkingRoot: parking, events }, () => NOW).status).toBe('admitted')
      expect(runMove({ move: '#1425', to: '2026-10-30-folded', draft: undefined, taken: undefined, admit: undefined, parking, events }, () => NOW).status).toBe('moved')
      reduce(db, 'pending', projectionsOnTheFake())
    }
    finally {
      db.close()
    }
    const reading = busReaderAt(busFile, () => NOW)(BOARD_BUS)
    if (reading.status !== 'read')
      throw new Error(`the bus was ${reading.status}`)
    expect(reading.facts.cards).toMatchObject([{ id: 1425, state: 'dropped', stage: 'dropped', lane: null }])
  })

  it('reports a missing file as absent and a file it cannot query as unreadable, with the reason', () => {
    const dir = scratch()
    const missing = path.join(dir, 'missing.db')
    expect(busReaderAt(missing)(BOARD_BUS)).toEqual({ status: 'absent', file: missing })
    const garbage = path.join(dir, 'garbage.db')
    writeFileSync(garbage, 'this is not a database')
    const reading = busReaderAt(garbage)(BOARD_BUS)
    expect(reading).toMatchObject({ status: 'unreadable', file: garbage })
    expect(reading.status === 'unreadable' && reading.reason).toMatch(/\S/)
    const empty = writeBus(path.join(dir, 'empty.db'), {})
    writeFileSync(empty, '')
    expect(busReaderAt(empty)(BOARD_BUS)).toMatchObject({ status: 'unreadable', file: empty })
  })

  it('the in-order mark the root hands the reader finds the bus watermark, so a bus reduced through its last event shows no reducer lag', () => {
    const reduced = facts({ events: [{ ts: ago(HOUR), type: 'card.fell', card: 7, payload: '{}' }] })
    expect(reduced.panel?.lastEvent).not.toBeNull()
    expect(reduced.panel?.reducerLag).toBe(0)
  })

  it('reaches the bus only through the contract it is handed: an absent bus is never opened, a present one is read once through the contract', () => {
    const nowhere = path.join(scratch(), 'nowhere', 'bus.db')
    const opened: string[] = []
    const handed = (exists: boolean): BoardBus => ({
      ...BOARD_BUS,
      exists: () => exists,
      readOnly: (file, read) => {
        opened.push(file)
        const db = new DatabaseSync(':memory:')
        try {
          return read(db)
        }
        finally {
          db.close()
        }
      },
    })
    expect(busReaderAt(nowhere)(handed(false))).toEqual({ status: 'absent', file: nowhere })
    expect(opened).toEqual([])
    expect(busReaderAt(nowhere)(handed(true))).toMatchObject({ status: 'unreadable', file: nowhere })
    expect(opened).toEqual([nowhere])
  })

  it('lists the queued and leased tasks only, and the latest events of each card up to the limit, oldest first', () => {
    const file = writeBus(path.join(scratch(), 'bus.db'), {
      tasks: [
        { queue: 'review', card: 7, pr: 70, head: 'abc', state: 'leased' },
        { queue: 'answer', card: 8, pr: null, head: null, state: 'queued' },
        { queue: 'merge', card: 9, pr: 90, head: 'def', state: 'done' },
      ],
      events: [
        { ts: ago(4 * HOUR), type: 'card.admitted', card: 7, payload: '{}' },
        { ts: ago(3 * HOUR), type: 'card.launched', card: 7, payload: '{}' },
        { ts: ago(2 * HOUR), type: 'pr.observed', card: 7, payload: '{}' },
        { ts: ago(HOUR), type: 'card.admitted', card: 8, payload: '{}' },
        { ts: ago(HOUR), type: 'netwatch.tick', card: null, payload: '{}' },
      ],
    })
    const db = openReadOnlyBus(file)
    const { tasks, events } = { tasks: openTasks(BOARD_BUS, db), events: latestCardEvents(BOARD_BUS, db, 2) }
    db.close()
    expect(tasks.map(task => [task.queue, task.card, task.state])).toEqual([['review', 7, 'leased'], ['answer', 8, 'queued']])
    expect([...events.keys()]).toEqual([7, 8])
    expect(events.get(7)!.map(event => event.type)).toEqual(['card.launched', 'pr.observed'])
    expect(events.get(8)!.map(event => event.type)).toEqual(['card.admitted'])
  })
})
