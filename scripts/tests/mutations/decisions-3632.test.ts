/* eslint-disable test/prefer-lowercase-title -- card #3632 asks each title to be the id of its mutation */
import type { CardBusEvent } from '../../core/card/card-reads.js'
import type { DecisionEntry, RecordedEntry } from '../../core/decisions/decision-tables.js'
import type { InboxBus } from '../../core/decisions/inbox.js'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, beforeEach, expect, it } from 'vitest'
import { allDecisions, decisionNumbers, decisionsArchivedByAnEarlierVersion, decisionsOfEvent, dropTheStateColumn, holdsDecision, holdsDecisionOnTheCardAfter, insertDecision, keepsTheStateOfAnEarlierVersion, putDecisionInForce, removeDecision } from '../../core/decisions/decision-tables.js'
import { ownerQuestionAnsweredOn } from '../../core/decisions/inbox.js'
import { CARD_ADMITTED, CARD_STOPPED, QUESTION_OWNER, SHARD_DECIDED } from '../../core/events/events.js'

const [CARD, OTHER_CARD, BLOCKER] = [3632, 3633, 3600]
const [DECISION, OTHER_DECISION] = [7, 8]
const [ADMITTED_AT, STOP, DECIDED_AT] = [5, 10, 20]
const TS = '2026-12-31T00:00:00.000Z'
const ENTRY: DecisionEntry = { decisionId: DECISION, text: 'keep the lock.', cards: [CARD], source: 'owner', eventId: DECIDED_AT, until: null }
const RECORDED: RecordedEntry = { ...ENTRY, supersedes: [3], release: '0.53', standing: false }

let db: DatabaseSync

beforeEach(() => {
  db = new DatabaseSync(':memory:')
})

afterEach(() => db.close())

function tableOfThisVersion(): void {
  db.exec('CREATE TABLE decisions (decision_id INTEGER PRIMARY KEY, text TEXT, scope TEXT, source TEXT, event_id INTEGER, until TEXT, supersedes TEXT, release TEXT, standing INTEGER)')
}

function tableWithColumns(...columns: readonly string[]): void {
  db.exec(`CREATE TABLE decisions (${['decision_id INTEGER PRIMARY KEY', ...columns].join(', ')})`)
}

function storedRow({ id = DECISION, scope = '[]', standing = null }: { id?: number, scope?: string | null, standing?: number | null } = {}): void {
  db.prepare('INSERT INTO decisions (decision_id, text, scope, source, event_id, standing) VALUES (?, ?, ?, ?, ?, ?)').run(id, ENTRY.text, scope, ENTRY.source, DECIDED_AT, standing)
}

function columnNames(): unknown[] {
  return db.prepare(`SELECT name FROM pragma_table_info('decisions')`).all().map(column => column.name)
}

function standingColumnOf(decisionId: number): unknown {
  return db.prepare('SELECT standing FROM decisions WHERE decision_id = ?').get(decisionId)?.standing
}

function journalLine(id: number, type: string, cardId: number, data: Record<string, unknown>): CardBusEvent {
  return { id, ts: TS, type, actor: null, card_id: cardId, pr: null, head: null, dedupe_key: `${type}:${id}`, payload: JSON.stringify(data), legacy: false, data }
}

function answeredWith(line: CardBusEvent, mergedAt: readonly number[] = []): boolean {
  const journal = [journalLine(STOP, CARD_STOPPED, CARD, { reason: QUESTION_OWNER }), line]
  const bus: InboxBus = {
    events: ({ types, ids, card, mentions }) => journal.filter(event => (types?.includes(event.type) ?? true) && (ids?.includes(event.id) ?? true) && (card === undefined || event.card_id === card) && (mentions === undefined || event.payload.includes(mentions))),
    admittedBodyOf: () => null,
    waitClosedBefore: () => false,
    decidedOnTheCardAfter: () => false,
    blocksOfCardLine: () => null,
  }
  return ownerQuestionAnsweredOn(bus, STOP, cardId => cardId === BLOCKER ? mergedAt : [])
}

it('M396e44e7e4eea4b5ef928795a8233f49702bd96df36afa474757a87274b886ba', () => {
  tableOfThisVersion()
  storedRow({ scope: `[${CARD}]` })
  expect(holdsDecisionOnTheCardAfter(db, DECIDED_AT - 1, CARD)).toBe(true)
  expect(holdsDecisionOnTheCardAfter(db, DECIDED_AT, CARD)).toBe(false)
  expect(holdsDecisionOnTheCardAfter(db, DECIDED_AT - 1, OTHER_CARD)).toBe(false)
})

it('Mce45c8879ca3757b0d1cc5beca1bb708af4160ce307ebe1cd85886fa3cc40601', () => {
  tableOfThisVersion()
  storedRow()
  expect(holdsDecision(db, DECISION)).toBe(true)
  expect(holdsDecision(db, OTHER_DECISION)).toBe(false)
})

it('M23945ddeea18227c88a88dfa053c16d8a768ca939e46a0a764a08d8e58036b57', () => {
  tableOfThisVersion()
  storedRow({ id: DECISION, standing: 1 })
  storedRow({ id: OTHER_DECISION, standing: null })
  expect(allDecisions(db).map(row => [row.decisionId, row.standing])).toEqual([[DECISION, true], [OTHER_DECISION, false]])
})

it('M0b8899093e681925c3e3dc96ec2e22aeb1dbddf20de20092441459ee9b01f442', () => {
  tableOfThisVersion()
  storedRow({ id: DECISION, scope: `[${CARD}]` })
  storedRow({ id: OTHER_DECISION, scope: null })
  expect(decisionsOfEvent(db, DECIDED_AT).map(decision => decision.scope)).toEqual([`[${CARD}]`, '[]'])
})

it('M9510e5a6610b4fba17117a1432f6781697ae1bc770fa3a81dd171f7db2be483f', () => {
  tableOfThisVersion()
  insertDecision(db, RECORDED)
  expect(allDecisions(db)).toEqual([RECORDED])
})

it('Mb9a940b5e38d559a48f23fb81050326ce9f85016c3237346a848077855d7c479', () => {
  tableOfThisVersion()
  insertDecision(db, { ...RECORDED, standing: false })
  expect(standingColumnOf(DECISION)).toBeNull()
})

it('Mc6dde49dafdffc56a0c266c429bbf1d6efcd8c22e3f5a9825738d32a2e4ce46a', () => {
  tableOfThisVersion()
  insertDecision(db, { ...RECORDED, standing: true })
  expect(standingColumnOf(DECISION)).toBe(1)
})

it('Mea4bb4ee33e39b4dd7fa1f17f5fe82c4fe53c465c59abdf7ffce8757b4018ab3', () => {
  tableOfThisVersion()
  putDecisionInForce(db, ENTRY)
  expect(allDecisions(db)).toEqual([{ ...ENTRY, supersedes: [], release: null, standing: false }])
  putDecisionInForce(db, { ...ENTRY, text: 'drop the lock.', cards: [OTHER_CARD] })
  expect(allDecisions(db)).toEqual([{ ...ENTRY, text: 'drop the lock.', cards: [OTHER_CARD], supersedes: [], release: null, standing: false }])
})

it('M62d766739d549928ac4272267ddb43e36f0ecf9680d62bea5f9eb780eabe21e3', () => {
  tableOfThisVersion()
  storedRow({ id: DECISION })
  storedRow({ id: OTHER_DECISION })
  removeDecision(db, DECISION)
  expect(decisionNumbers(db)).toEqual([OTHER_DECISION])
})

it('M1044fcef2f7aa4b651cf751bafbe20f6d754dc9507a30e6788ac45e643d722ec', () => {
  tableWithColumns('state TEXT')
  expect(keepsTheStateOfAnEarlierVersion(db)).toBe(false)
  db.exec('ALTER TABLE decisions ADD COLUMN standing INTEGER')
  expect(keepsTheStateOfAnEarlierVersion(db)).toBe(true)
})

it('M00a1d981790da3e373012a1650a394e938b0dfa224c53991dd91db3fe1ff9e14', () => {
  tableWithColumns('state TEXT', 'standing INTEGER')
  db.exec(`INSERT INTO decisions (decision_id, state) VALUES (${DECISION}, 'archived'), (${OTHER_DECISION}, 'in-force')`)
  expect(decisionsArchivedByAnEarlierVersion(db)).toEqual([DECISION])
})

it('M12f1bfec52a3e170af0aa629bccdbadd2ddced089bb5f495da837a47c129ccbe', () => {
  tableWithColumns('state TEXT')
  db.exec(`INSERT INTO decisions (decision_id, state) VALUES (${DECISION}, 'archived')`)
  expect(decisionsArchivedByAnEarlierVersion(db)).toEqual([])
})

it('Me66e9fe721296f50cfe0a9026eac206211149359f26701036f7b917518581615', () => {
  tableWithColumns('state TEXT', 'standing INTEGER')
  dropTheStateColumn(db)
  expect(columnNames()).toEqual(['decision_id', 'standing'])
})

it('M900d357fc4fbb57b555b975473a0dea92c0a813b4e9e930411d6d68888060a98', () => {
  const liftedStop = (stop: unknown): CardBusEvent => journalLine(DECIDED_AT, SHARD_DECIDED, CARD, { stop })
  expect(answeredWith(liftedStop(String(STOP)))).toBe(true)
  expect(answeredWith(liftedStop(String(STOP + 1)))).toBe(false)
  expect(answeredWith(liftedStop(`#${STOP}`))).toBe(false)
})

it('M224f58f4dc03e7925a79d31e4db435537740bbbdd29807f0cfe153306239653f', () => {
  const blockerNaming = (blocks: unknown): CardBusEvent => journalLine(ADMITTED_AT, CARD_ADMITTED, BLOCKER, { card: { blocks }, text: `blocks #${CARD}` })
  expect(answeredWith(blockerNaming(CARD), [STOP + 1])).toBe(true)
  expect(answeredWith(blockerNaming(OTHER_CARD), [STOP + 1])).toBe(false)
})
