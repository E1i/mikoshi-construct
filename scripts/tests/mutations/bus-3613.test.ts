/* eslint-disable test/prefer-lowercase-title -- card #3613 asks each title to be the id of its mutation */
import type { Lease } from '../../core/lease.js'
import type { NodeRepository, NodeStep, NodeSupply } from '../../core/node.js'
import type { PreviousObservation } from '../../core/observations.js'
import type { QueuedTask } from '../../core/queue.js'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { BUS_VERSION } from '../../core/bus-version.js'
import { appendEvent, openBus } from '../../core/db.js'
import { CARD_STARTED, PR_CLOSED, PR_OBSERVED } from '../../core/events/events.js'
import { delayLine, Node, stillStands } from '../../core/node.js'
import { pathsOfTheLastObservation, previousObservationOf, timeoutUnderLoadOutside } from '../../core/observations.js'
import { keyOf } from '../../core/queue.js'
import { lastEventId } from '../../core/watermark.js'
import { nodeRepositoryInMemory } from '../bus/bus-fake.js'

const TS = '2026-12-01T00:00:00.000Z'
const NOW = new Date(TS)
const SILENT_MS = 60_000
const RETRY_AFTER_SECONDS = 90
const RETRY_AT = '2026-12-01T00:01:30.000Z'
const WAIT_REASON = 'the API limit is spent'
const OWNER = 'owner'
const WORKER = 'worker:merge:s1'
const HEAD = 'a'.repeat(40)
const OTHER_HEAD = 'b'.repeat(40)
const TASK = { queue: 'merge', cardId: 7, pr: 70, head: HEAD } as const satisfies QueuedTask
const CURSOR_MOVED_BY_ANOTHER_NODE = 5
const OBSERVED = { paths: ['src/cli.ts'], pathsTruncated: false }
const RED_FILE = 'scripts/tests/bus/slow.test.ts'
const GATE = `outside the change: ${RED_FILE} > holds — Test timed out in 5000ms.; CI judges`
const SUPPLY: NodeSupply = {
  cadence: { checkMs: 1_000, tickMs: SILENT_MS },
  recordProcessHeartbeat: () => {},
  slotsOf: () => 1,
  ownStart: () => ({ pid: 1, started: TS }),
  refuses: () => null,
  cards: { appendedOnCard: () => true },
  pullRequests: () => [],
}

beforeEach(() => {
  vi.spyOn(console, 'log').mockImplementation(() => {})
})

afterEach(() => {
  vi.restoreAllMocks()
})

interface Turn {
  duringTheScan?: (repository: NodeRepository) => void
  handle?: () => NodeStep
}

class TurningNode extends Node<NodeStep> {
  readonly handled: string[] = []

  constructor(private readonly repository: NodeRepository, private readonly turn: Turn) {
    super('merge', { repository, clock: () => NOW, session: 'memory', mode: 'live', env: {}, silentMs: SILENT_MS, supply: SUPPLY })
  }

  protected candidates(): QueuedTask[] {
    this.turn.duringTheScan?.(this.repository)
    return [TASK]
  }

  protected handle(lease: Lease): NodeStep {
    this.handled.push(lease.taskKey)
    return this.turn.handle?.() ?? { kind: 'done', taskKey: lease.taskKey }
  }
}

async function oneTurn(over: Partial<NodeRepository> = {}, turn: Turn = {}): Promise<{ node: TurningNode, appended: unknown[] }> {
  const { repository, appended } = nodeRepositoryInMemory(BUS_VERSION)
  const node = new TurningNode({ ...repository, ...over }, turn)
  const controller = new AbortController()
  await node.run({ signal: controller.signal, pause: async () => controller.abort() })
  return { node, appended }
}

function mustWaitForTheApi(): never {
  throw Object.assign(new Error(WAIT_REASON), { taskMustWait: true, retryAfterSeconds: RETRY_AFTER_SECONDS })
}

function observation(type: string = PR_OBSERVED): PreviousObservation {
  return previousObservationOf({ id: 1, ts: TS, type, card_id: TASK.cardId, pr: TASK.pr, head: HEAD, dedupe_key: 'observed', payload: JSON.stringify(OBSERVED) })
}

function asksOnlyAboutTheLoad(question: string): boolean {
  return timeoutUnderLoadOutside(question, paths => paths, GATE)
}

it('Ma5ebea5fbaafa8c333cd9913e9e5abea094255abecb299a23479959af6533cac', () => {
  const db = openBus(':memory:')
  const through = lastEventId(db)
  expect(stillStands(db, TASK, WORKER, through)).toBe(true)
  appendEvent(db, { ts: TS, type: CARD_STARTED, actor: OWNER, cardId: TASK.cardId, pr: null, head: null, dedupeKey: CARD_STARTED, payload: {}, legacy: false })
  expect(stillStands(db, TASK, WORKER, through)).toBe(false)
  db.close()
})

it('Medc246c76a623e6bfa2c90b0c2696662df1f6ee9cd8eabe0e6ceed5c8a98a337', async () => {
  const { node } = await oneTurn({ isRetiring: () => true })
  expect(node.handled).toEqual([])
})

it('M2cd4f8914b5117333616aa2113bdbaaf0d4974357c4b2c8336817d9547e04b3b', async () => {
  const releaseUnstarted = vi.fn<NodeRepository['releaseUnstarted']>()
  const { node } = await oneTurn({ isRetiring: () => true, releaseUnstarted })
  expect(releaseUnstarted.mock.calls).toEqual([[TS, node.actor]])
})

it('M2a7e019f805e02350be187b1bd34194aa044b1a6f88dde994fc99370359228f1', async () => {
  const { node, appended } = await oneTurn({}, { duringTheScan: repository => repository.moveCursor('merge', CURSOR_MOVED_BY_ANOTHER_NODE) })
  expect(appended).toEqual([])
  expect(node.handled).toEqual([])
})

it('M8c3b01ce80e1386f58670611389450af0bdce798127f9fe02946835651888614', async () => {
  const expireLeases = vi.fn<NodeRepository['expireLeases']>()
  await oneTurn({ expireLeases })
  expect(expireLeases).toHaveBeenCalledWith(expect.anything(), TS, SILENT_MS)
})

it('M5b26f39755117f9d91309b3e9d3fe381c1c575e650a1cfa1dbc7b3fde78bf9c6', async () => {
  const wait = vi.fn<NodeRepository['wait']>()
  await oneTurn({ wait }, { handle: mustWaitForTheApi })
  expect(wait.mock.calls).toEqual([[expect.anything(), TS, expect.objectContaining({ taskKey: keyOf(TASK) }), { reason: WAIT_REASON, until: RETRY_AT }]])
})

it('Md8727fe4fe433e87bfd29505fcf3b8bd21708861a823287f13506f363675f45b', async () => {
  const recordChildStarted = vi.fn<NodeRepository['recordChildStarted']>(() => true)
  const { node } = await oneTurn({ recordChildStarted })
  expect(recordChildStarted.mock.calls).toEqual([[TS, node.actor, expect.objectContaining({ mode: 'inline', kind: 'merge', taskKey: keyOf(TASK) })]])
})

it('Mf63ae1b539c585e7c20ed0c3d874a492595a6bb82a1d76a52f8cdb20e9b587b7', async () => {
  await oneTurn({}, { handle: mustWaitForTheApi })
  const line = delayLine({ kind: 'waiting', taskKey: keyOf(TASK), reason: WAIT_REASON, until: RETRY_AT })
  expect(vi.mocked(console.log).mock.calls.flat()).toContainEqual(expect.stringContaining(line))
})

it('M229706fb6c72791f485600aa52077f5d48fbfb2b959360584f205a96e5d76f9d', () => {
  expect(asksOnlyAboutTheLoad(`${RED_FILE} timed out\nPR #70`)).toBe(true)
})

it('M005bfb434343ceadc2fb7f4a9e0029a8eac10222ad9ac28b3ee00c7dd438f859', () => {
  expect(asksOnlyAboutTheLoad('')).toBe(true)
  expect(asksOnlyAboutTheLoad('no PR')).toBe(false)
})

it('M056de48017c8a0ce28e83947ba954b13b38b734b0c73059b77c12af60f2bdcc7', () => {
  expect(pathsOfTheLastObservation(observation(), HEAD)).toEqual(OBSERVED)
})

it('M09d58898e4ad808ad195d994930f0d8ee3fd1b3dc57d203cb35ff610666eb8d0', () => {
  expect(pathsOfTheLastObservation(observation(PR_CLOSED), HEAD)).toBeNull()
  expect(pathsOfTheLastObservation(observation(), OTHER_HEAD)).toBeNull()
})

it('M4430bf590cede05f86dbbcbf18cb7e25fbdde0acfce4921160deb7d7f67907a3', () => {
  expect(pathsOfTheLastObservation(observation(PR_CLOSED), OTHER_HEAD)).toBeNull()
})

it('M7d08c7bbc64508808dc21af1a5a0ae0db0b14cee6d99bfeeb8a45c292ef1f383', () => {
  expect(pathsOfTheLastObservation(observation(), HEAD)).toEqual(OBSERVED)
})

it('M85bc4edaf9999f35fbea4e319cd4c0a302a9aeaac77dc3033e51ea939f9341bc', () => {
  expect(pathsOfTheLastObservation(observation(), HEAD)).toEqual(OBSERVED)
})
