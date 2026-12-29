import type { Factory } from '../../contract/factory.js'
import type { Lease, NodeStep, QueuedTask } from './bus-fake.js'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { recordedFactory } from '../../contract/factory/by-concept.js'
import { NODE_DECLARATIONS, nodesSection } from '../../contract/factory/nodes.js'
import { admittedCardVersion, appendCardEvent } from '../../core/card/card-bodies.js'
import { Rejection } from '../../core/events/stored-event.js'
import { FACTORY_WORKERS } from '../../core/layout/factory-paths.js'
import { all as pullRequests } from '../../core/pr/pr-readings.js'
import * as nodeRows from '../../nodes/node-rows.js'
import { SWITCH_FLAG } from '../../ports/bus-process-flags.js'
import { SILENT_MS } from '../../supervisor/liveness-sites.js'
import { BUS_VERSION_RECORD, busOnFakeStore, busVersionOf, eventsStampOnFakeStore, NodeOnFakeStore, nodeSupplyOnFakeStore, refusesForeignCardOnFakeStore, runSwitchedNodeOnFakeStore, stampBusVersion, UNRECORDED_VERSION } from './bus-fake.js'
import { Clock } from './github-fake.js'
import { BUS_CONTRACT, cardTransitionsOnTheFake } from './merge-bench.js'

const { understands: UNDERSTOOD_NOW } = nodeRows.REVIEW_NODE
const { current: CARD_VERSION, of: cardVersionIn } = BUS_CONTRACT.cardVersion
const { appendEvent, completeTask, openBus, queueTaskWithin } = busOnFakeStore(DatabaseSync, Rejection)

type NodeDeclaration = typeof NODE_DECLARATIONS[number]

const CARD_VERSION_KEY = 'cardVersion'
const BUS_VERSION_BEFORE_LADDER_RUN = 2
const BUS_VERSION_BEFORE_GATE_RUN = 3
const BUS_VERSION_BEFORE_THRESHOLD_SET = 4
const BUS_VERSION_BEFORE_WAIT_LIFT = 5
const BUS_VERSION_BEFORE_HOLD_LIFT = 6
const BUS_VERSION_BEFORE_GATE_TREE = 7
const BUS_VERSION_BEFORE_ADMISSION_CLOSURE = 8
const BUS_VERSION_BEFORE_AMEND_REVIVE = 9
const BUS_VERSION_BEFORE_ALARM_PATHS = 10
const BUS_VERSION_BEFORE_QUESTION_RECORD = 11
const BUS_VERSION_BEFORE_MUTATION_RECORD = 12
const BUS_VERSION_BEFORE_UNCHECKED_MUTATION = 13
const BUS_VERSION_BEFORE_COMPLETED_PASS = 14
const BUS_VERSION_BEFORE_MAIN_SETTLED = 15
const CARD_VERSION_BEFORE_TOUCH_SCOPE = 1
const CARD_VERSION_BEFORE_PLACEMENT_IMPORTS = 2
const CARD_VERSION_BEFORE_GRAMMAR_READERS = 3
const CARD_VERSION_BEFORE_HISTORY_LINE = 4
const CARD_VERSION_BEFORE_OWNER_WORDS_READER = 5

const REPO_ROOT = path.resolve(import.meta.dirname, '../../..')
const BUS_VERSION = (recordedFactory(REPO_ROOT) as Factory).bus.busVersion
const CARDS = cardTransitionsOnTheFake()
const refusesForeignCard = refusesForeignCardOnFakeStore((db, cardId) => admittedCardVersion(BUS_CONTRACT, db, cardId))
const SUPPLY = { ...nodeSupplyOnFakeStore(CARDS, pullRequests), busVersion: BUS_VERSION, refuses: refusesForeignCard }
const STAMP = eventsStampOnFakeStore(Rejection, { read: () => null, write: () => {} })
const A_NODE_CLASS = /\bextends Node</
const FOREIGN = BUS_VERSION + 1
const CARD = 4242
const OTHER_CARD = 4243

const roots: string[] = []

beforeEach(() => {
  vi.spyOn(console, 'log').mockImplementation(() => {})
})

afterEach(() => {
  vi.restoreAllMocks()
  for (const root of roots.splice(0))
    rmSync(root, { recursive: true, force: true })
})

function busPath(): string {
  const root = mkdtempSync(path.join(tmpdir(), 'bus-node-versions-'))
  roots.push(root)
  return path.join(root, 'bus.db')
}

const DECLARATION: NodeDeclaration = { kind: 'review', on: ['probe.seen'], understands: UNDERSTOOD_NOW }

class DeclaredNode extends NodeOnFakeStore {
  handled: string[] = []

  constructor(db: DatabaseSync, clock: Clock, private readonly found: QueuedTask[] = []) {
    super('review', { rejection: Rejection, silentMs: SILENT_MS, db, clock: clock.now, session: 'versions', mode: 'live', env: {}, supply: SUPPLY })
    this.declare(DECLARATION)
  }

  protected candidates(): QueuedTask[] {
    return this.found
  }

  protected handle(lease: Lease): NodeStep {
    this.handled.push(lease.taskKey)
    completeTask(this.db, CARDS, new Date().toISOString(), lease, [])
    return { kind: 'done', taskKey: lease.taskKey }
  }
}

const SIBLING_IMPORT = /from '\.\/([\w-]+)\.js'/g

function holdsANode(file: string): boolean {
  return A_NODE_CLASS.test(readFileSync(file, 'utf8'))
}

function nodeFileOf(entry: string): string[] {
  if (holdsANode(entry))
    return [entry]
  return [...readFileSync(entry, 'utf8').matchAll(SIBLING_IMPORT)]
    .map(match => path.join(path.dirname(entry), `${match[1]}.ts`))
    .filter(holdsANode)
}

function workerFiles(): string[] {
  return [...new Set(Object.values(FACTORY_WORKERS).flatMap(file => nodeFileOf(path.join(REPO_ROOT, file))))].sort()
}

const ROWS: Readonly<Record<string, unknown>> = nodeRows
const ROWS_IMPORT = /import \{([^}]*)\} from '[^']*\/node-rows\.js'/g
const EXPORTED_NAMES = /export \{([^}]*)\}/g
const DECLARED_NAME = /this\.declare\((\w+)/g

function isDeclaration(value: unknown): value is NodeDeclaration {
  return value != null && typeof value === 'object' && 'kind' in value && 'on' in value && 'understands' in value
}

function namesIn(text: string, list: RegExp): string[] {
  return [...text.matchAll(list)].flatMap(match => match[1]!.split(',').map(name => name.trim()))
}

function exportedDeclarationsOf(text: string): string[] {
  const rows = namesIn(text, ROWS_IMPORT)
  return namesIn(text, EXPORTED_NAMES).filter(name => rows.includes(name) && isDeclaration(ROWS[name]))
}

function storeCard(db: DatabaseSync, card: number, payload: Record<string, unknown>): void {
  appendEvent(db, { ts: new Date().toISOString(), type: 'probe.admitted', actor: 'owner', cardId: card, pr: null, head: null, dedupeKey: `probe.admitted:${card}`, payload, legacy: false })
  const admission = Number((db.prepare('SELECT MAX(id) AS id FROM events').get() as { id: number }).id)
  db.prepare('INSERT INTO card_bodies (card_id, admission_event_id, text, text_sha) VALUES (?, ?, ?, ?)').run(card, admission, '# card\n', 'sha')
}

function eventsOf(db: DatabaseSync, type: string): { card_id: number, payload: string }[] {
  return db.prepare('SELECT card_id, payload FROM events WHERE type = ? ORDER BY id').all(type) as { card_id: number, payload: string }[]
}

async function runOnce(node: DeclaredNode): Promise<void> {
  const controller = new AbortController()
  await node.run({ pause: async () => controller.abort(), signal: controller.signal })
}

describe('the node versions', () => {
  it('every node declares its subscription and the versions it understands', () => {
    const files = workerFiles()
    const recorded = (recordedFactory(REPO_ROOT) as Factory).nodes

    expect(files.length).toBe(NODE_DECLARATIONS.length)
    for (const file of files) {
      const text = readFileSync(file, 'utf8')
      const exported = exportedDeclarationsOf(text)
      const declarations = exported.map(name => ROWS[name]).filter(isDeclaration)

      expect(text, file).toContain('this.declare(')
      expect(text, file).not.toContain('this.subscribe(')
      expect(declarations, file).toHaveLength(1)
      expect(namesIn(text, DECLARED_NAME), file).toEqual(exported)
      const [declaration] = declarations

      expect(NODE_DECLARATIONS, file).toContain(declaration)
      expect(declaration!.on.length, file).toBeGreaterThan(0)
      expect(declaration!.understands.bus, file).toEqual(expect.arrayContaining([UNRECORDED_VERSION, BUS_VERSION]))
      expect(declaration!.understands.card, file).toContain(CARD_VERSION)
      expect(declaration!.understands, file).toEqual(UNDERSTOOD_NOW)
      expect(recorded.declared[declaration!.kind], file).toEqual(nodesSection([declaration!]).declared[declaration!.kind])
    }
    expect(recorded).toEqual(JSON.parse(JSON.stringify(nodesSection())))
  })

  it('a node refuses a foreign card or bus version', async () => {
    const foreignBus = busPath()
    const stamped = openBus(foreignBus)
    stampBusVersion(stamped, FOREIGN)
    stamped.close()
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    const build = (db: DatabaseSync): DeclaredNode => new DeclaredNode(db, new Clock())

    expect(await runSwitchedNodeOnFakeStore(openBus, STAMP, { argv: [SWITCH_FLAG], kind: 'review', busPath: foreignBus, build }, { pause: async () => {} })).toBe(1)
    expect(error).toHaveBeenCalledWith(expect.stringContaining(`stopped on a foreign version: the bus carries bus version ${FOREIGN}`))

    const db = openBus(busPath())
    const clock = new Clock()
    const foreign: QueuedTask = { queue: 'review', cardId: CARD }
    const known: QueuedTask = { queue: 'review', cardId: OTHER_CARD }
    storeCard(db, CARD, { [CARD_VERSION_KEY]: FOREIGN })
    storeCard(db, OTHER_CARD, {})
    queueTaskWithin(db, clock.now().toISOString(), foreign)
    queueTaskWithin(db, clock.now().toISOString(), known)
    const node = new DeclaredNode(db, clock, [foreign, known])

    await runOnce(node)
    await runOnce(node)

    expect(node.handled).toHaveLength(1)
    expect(node.handled[0]).toContain(String(OTHER_CARD))
    const failed = eventsOf(db, 'task.failed').filter(row => row.card_id === CARD)
    expect(failed).toHaveLength(1)
    expect(JSON.parse(failed[0]!.payload)).toMatchObject({ next: 'withdrawn', reason: expect.stringContaining(`card version ${FOREIGN}`) as unknown })
    expect(db.prepare('SELECT state FROM tasks WHERE card_id = ?').get(CARD)).not.toEqual({ state: 'leased' })
    const stopped = eventsOf(db, 'card.stopped')
    expect(stopped.map(row => row.card_id)).toEqual([CARD])
    expect(JSON.parse(stopped[0]!.payload)).toMatchObject({ reason: 'fault', detail: expect.stringContaining(`card #${CARD}`) as unknown })
    db.close()
  })

  it('a bus and a card that carry no version read as version 1, a node of this build works on them and stamps the bus', async () => {
    const db = openBus(busPath())
    const clock = new Clock()
    const task: QueuedTask = { queue: 'review', cardId: CARD }
    storeCard(db, CARD, {})
    queueTaskWithin(db, clock.now().toISOString(), task)
    const node = new DeclaredNode(db, clock, [task])

    expect(busVersionOf(db)).toBe(UNRECORDED_VERSION)
    expect(admittedCardVersion(BUS_CONTRACT, db, CARD)).toBe(UNRECORDED_VERSION)
    expect(admittedCardVersion(BUS_CONTRACT, db, OTHER_CARD)).toBeNull()
    await runOnce(node)
    expect(node.handled).toHaveLength(1)
    expect(node.declared()).toBe(DECLARATION)
    expect(busVersionOf(db)).toBe(BUS_VERSION)
    db.close()
  })

  it.each([
    ['ladder.run', BUS_VERSION_BEFORE_LADDER_RUN],
    ['gate.run', BUS_VERSION_BEFORE_GATE_RUN],
    ['ratchet.threshold.set', BUS_VERSION_BEFORE_THRESHOLD_SET],
    ['owner.wait.opened lift', BUS_VERSION_BEFORE_WAIT_LIFT],
    ['card.held lift', BUS_VERSION_BEFORE_HOLD_LIFT],
    ['gate.run tree', BUS_VERSION_BEFORE_GATE_TREE],
    ['card.admitted closure', BUS_VERSION_BEFORE_ADMISSION_CLOSURE],
    ['window.request amend revive', BUS_VERSION_BEFORE_AMEND_REVIVE],
    ['board.alarm paths', BUS_VERSION_BEFORE_ALARM_PATHS],
    ['the question record', BUS_VERSION_BEFORE_QUESTION_RECORD],
    ['the mutation record', BUS_VERSION_BEFORE_MUTATION_RECORD],
    ['the unchecked mutation', BUS_VERSION_BEFORE_UNCHECKED_MUTATION],
    ['process.heartbeat completed_pass', BUS_VERSION_BEFORE_COMPLETED_PASS],
    ['main.settled', BUS_VERSION_BEFORE_MAIN_SETTLED],
  ])('a bus stamped before %s keeps its stamp and a node of this build still takes its work', async (_event, stamp) => {
    const db = openBus(busPath())
    const clock = new Clock()
    const task: QueuedTask = { queue: 'review', cardId: CARD }
    stampBusVersion(db, stamp)
    storeCard(db, CARD, {})
    queueTaskWithin(db, clock.now().toISOString(), task)
    const node = new DeclaredNode(db, clock, [task])

    expect(UNDERSTOOD_NOW.bus).toEqual([UNRECORDED_VERSION, BUS_VERSION_BEFORE_LADDER_RUN, BUS_VERSION_BEFORE_GATE_RUN, BUS_VERSION_BEFORE_THRESHOLD_SET, BUS_VERSION_BEFORE_WAIT_LIFT, BUS_VERSION_BEFORE_HOLD_LIFT, BUS_VERSION_BEFORE_GATE_TREE, BUS_VERSION_BEFORE_ADMISSION_CLOSURE, BUS_VERSION_BEFORE_AMEND_REVIVE, BUS_VERSION_BEFORE_ALARM_PATHS, BUS_VERSION_BEFORE_QUESTION_RECORD, BUS_VERSION_BEFORE_MUTATION_RECORD, BUS_VERSION_BEFORE_UNCHECKED_MUTATION, BUS_VERSION_BEFORE_COMPLETED_PASS, BUS_VERSION_BEFORE_MAIN_SETTLED, BUS_VERSION])
    expect(BUS_VERSION_BEFORE_HOLD_LIFT).toBe(BUS_VERSION_BEFORE_WAIT_LIFT + 1)
    expect(BUS_VERSION_BEFORE_GATE_TREE).toBe(BUS_VERSION_BEFORE_HOLD_LIFT + 1)
    expect(BUS_VERSION_BEFORE_ADMISSION_CLOSURE).toBe(BUS_VERSION_BEFORE_GATE_TREE + 1)
    expect(BUS_VERSION_BEFORE_AMEND_REVIVE).toBe(BUS_VERSION_BEFORE_ADMISSION_CLOSURE + 1)
    expect(BUS_VERSION_BEFORE_ALARM_PATHS).toBe(BUS_VERSION_BEFORE_AMEND_REVIVE + 1)
    expect(BUS_VERSION_BEFORE_QUESTION_RECORD).toBe(BUS_VERSION_BEFORE_ALARM_PATHS + 1)
    expect(BUS_VERSION_BEFORE_MUTATION_RECORD).toBe(BUS_VERSION_BEFORE_QUESTION_RECORD + 1)
    expect(BUS_VERSION_BEFORE_UNCHECKED_MUTATION).toBe(BUS_VERSION_BEFORE_MUTATION_RECORD + 1)
    expect(BUS_VERSION_BEFORE_COMPLETED_PASS).toBe(BUS_VERSION_BEFORE_UNCHECKED_MUTATION + 1)
    expect(BUS_VERSION_BEFORE_MAIN_SETTLED).toBe(BUS_VERSION_BEFORE_COMPLETED_PASS + 1)
    expect(BUS_VERSION).toBe(BUS_VERSION_BEFORE_MAIN_SETTLED + 1)
    await runOnce(node)
    expect(node.handled).toHaveLength(1)
    expect(busVersionOf(db)).toBe(stamp)
    db.close()
  })

  it('a card admitted at card version 1 is read by a node of this build without a new admission, and a new admission carries version 4', async () => {
    const db = openBus(busPath())
    const clock = new Clock()
    const task: QueuedTask = { queue: 'review', cardId: CARD }
    storeCard(db, CARD, { [CARD_VERSION_KEY]: CARD_VERSION_BEFORE_TOUCH_SCOPE })
    queueTaskWithin(db, clock.now().toISOString(), task)
    const node = new DeclaredNode(db, clock, [task])

    expect(UNDERSTOOD_NOW.card).toEqual([CARD_VERSION_BEFORE_TOUCH_SCOPE, CARD_VERSION_BEFORE_PLACEMENT_IMPORTS, CARD_VERSION_BEFORE_GRAMMAR_READERS, CARD_VERSION_BEFORE_HISTORY_LINE, CARD_VERSION_BEFORE_OWNER_WORDS_READER, CARD_VERSION])
    expect(CARD_VERSION_BEFORE_PLACEMENT_IMPORTS).toBe(CARD_VERSION_BEFORE_TOUCH_SCOPE + 1)
    expect(CARD_VERSION_BEFORE_GRAMMAR_READERS).toBe(CARD_VERSION_BEFORE_PLACEMENT_IMPORTS + 1)
    expect(CARD_VERSION_BEFORE_HISTORY_LINE).toBe(CARD_VERSION_BEFORE_GRAMMAR_READERS + 1)
    expect(CARD_VERSION_BEFORE_OWNER_WORDS_READER).toBe(CARD_VERSION_BEFORE_HISTORY_LINE + 1)
    expect(CARD_VERSION).toBe(CARD_VERSION_BEFORE_OWNER_WORDS_READER + 1)
    await runOnce(node)
    expect(node.handled).toHaveLength(1)
    expect(admittedCardVersion(BUS_CONTRACT, db, CARD)).toBe(CARD_VERSION_BEFORE_TOUCH_SCOPE)
    expect(eventsOf(db, 'card.admitted')).toEqual([])
    appendCardEvent(BUS_CONTRACT, db, 'owner', { type: 'card.admitted', cardId: OTHER_CARD, ts: clock.now().toISOString(), dedupeKey: `card.admitted:${OTHER_CARD}`, payload: { text: '# card\n' } })
    expect(cardVersionIn(eventsOf(db, 'card.admitted')[0]!.payload)).toBe(CARD_VERSION)
    db.close()
  })

  it('an admitted card body carries the card version this build writes', () => {
    const db = openBus(busPath())
    appendCardEvent(BUS_CONTRACT, db, 'owner', { type: 'card.admitted', cardId: CARD, ts: new Date().toISOString(), dedupeKey: `card.admitted:${CARD}`, payload: { text: '# card\n' } })

    expect(cardVersionIn(eventsOf(db, 'card.admitted')[0]!.payload)).toBe(CARD_VERSION)
    db.close()
  })

  it('a stamped bus reads its stamp, and the refusal names the versions the node understands', async () => {
    const db = openBus(busPath())
    stampBusVersion(db, BUS_VERSION)

    expect(busVersionOf(db)).toBe(BUS_VERSION)
    expect(() => stampBusVersion(db, 0)).toThrow('positive integer')
    db.exec(`${BUS_VERSION_RECORD} = -1`)
    expect(busVersionOf(db)).toBe(-1)
    expect(cardVersionIn(null)).toBe(UNRECORDED_VERSION)
    expect(cardVersionIn(JSON.stringify({ [CARD_VERSION_KEY]: 3 }))).toBe(3)
    storeCard(db, CARD, { [CARD_VERSION_KEY]: CARD_VERSION })
    const lease: Lease = { taskKey: `review:${CARD}:-:-`, queue: 'review', cardId: CARD, pr: null, head: null, leaseGen: 1, actor: 'worker:review:versions' }
    expect(refusesForeignCard(db, lease, DECLARATION.understands)).toBeNull()
    stampBusVersion(db, FOREIGN)
    await expect(runOnce(new DeclaredNode(db, new Clock()))).rejects.toMatchObject({ message: `the bus carries bus version ${FOREIGN}, and this node understands bus versions ${UNRECORDED_VERSION}, ${BUS_VERSION_BEFORE_LADDER_RUN}, ${BUS_VERSION_BEFORE_GATE_RUN}, ${BUS_VERSION_BEFORE_THRESHOLD_SET}, ${BUS_VERSION_BEFORE_WAIT_LIFT}, ${BUS_VERSION_BEFORE_HOLD_LIFT}, ${BUS_VERSION_BEFORE_GATE_TREE}, ${BUS_VERSION_BEFORE_ADMISSION_CLOSURE}, ${BUS_VERSION_BEFORE_AMEND_REVIVE}, ${BUS_VERSION_BEFORE_ALARM_PATHS}, ${BUS_VERSION_BEFORE_QUESTION_RECORD}, ${BUS_VERSION_BEFORE_MUTATION_RECORD}, ${BUS_VERSION_BEFORE_UNCHECKED_MUTATION}, ${BUS_VERSION_BEFORE_COMPLETED_PASS}, ${BUS_VERSION_BEFORE_MAIN_SETTLED}, ${BUS_VERSION}; it takes no work from it` })
    db.close()
  })
})
