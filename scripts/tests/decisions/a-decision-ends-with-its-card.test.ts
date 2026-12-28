import type { OwnerDecision } from '../../core/repositories/decision-repository.js'
import type { RequestTools } from '../../window/window-requests.js'
import type { MergeBench } from '../bus/merge-bench.js'
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import process from 'node:process'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, describe, expect, it } from 'vitest'
import { ownerQuestionAnsweredOn } from '../../core/decisions/inbox.js'
import { Rejection } from '../../core/events/stored-event.js'
import { decisionRepositoryOf, dropTheStateOfAnEarlierVersion, endDecisionsArchivedByAnEarlierVersion } from '../../core/repositories/decision-repository.js'
import { sayToOwnerChannel } from '../../owner/channel.js'
import { roundLimitHeadRefusal } from '../../policy/decisions/add.js'
import { decisionsFileOf } from '../../policy/decisions/decisions.js'
import { decisionsSettler as settlerOver } from '../../policy/decisions/projection.js'
import * as writer from '../../policy/decisions/writer.js'
import { decisionsDisk } from '../../ports/decisions-disk.js'
import { BusFakeStore, busOnFakeStore, decisionDoorOnFakeStore, decisionEventReadsOnFakeStore, openBusWaitOnFakeStore, windowRequestBusOnFakeStore } from '../bus/bus-fake.js'
import { decisionsAdder, decisionsAdderOfBus, decisionsSettler, decisionsSettlerOfBus, inForceDecisions, recordDecision } from '../bus/decisions-on.js'
import { BUS_CONTRACT, cardBusOnTheFake, LAUNCH_BUS, mergeBench, projectionsOnTheFake } from '../bus/merge-bench.js'
import { observedHeadsOnTheBus } from '../bus/rules-on.js'
import { pendingRequests, runRequest, WindowRequests } from '../bus/window-requests-on.js'
import { questionRecord } from '../nodes/question-report.js'
import { runOwnerAnswer } from '../owner/owner-answer-on.js'

const PORT = decisionEventReadsOnFakeStore(DatabaseSync, Rejection)
const WINDOW_REQUEST_BUS = windowRequestBusOnFakeStore(Rejection, { contract: BUS_CONTRACT, cardBusOf: cardBusOnTheFake, launch: LAUNCH_BUS })
const { requestDecision, requestFromOwnerShell } = decisionDoorOnFakeStore(Rejection, { writer, headRefusal: roundLimitHeadRefusal, headsOf: observedHeadsOnTheBus, say: sayToOwnerChannel })
const { appendEvent, reduce } = busOnFakeStore(DatabaseSync, Rejection)
const openBusWait = openBusWaitOnFakeStore(Rejection)
const request = runRequest.bind(null, WINDOW_REQUEST_BUS)

const NOW = new Date('2026-12-27T10:00:00Z')
const LATER = new Date('2026-12-27T12:00:00Z')
const TERM = '2026-12-27T11:00Z'
const RELEASE = 'factory-0.54.0'
const [ENDED, OPEN, ARCHIVED] = [3301, 3302, 3303]
const cleanups: (() => void)[] = []

afterEach(() => {
  for (const cleanup of cleanups.splice(0))
    cleanup()
})

interface Bench {
  root: string
  store: BusFakeStore
  db: DatabaseSync
  file: string
  settle: (now?: Date) => void
  add: (...args: string[]) => { code: number, lines: string[] }
}

function bench(archivedCards: Readonly<Record<number, string>> = {}): Bench {
  const root = mkdtempSync(path.join(tmpdir(), 'decision-ends-'))
  const store = new BusFakeStore(new DatabaseSync(path.join(root, 'bus.db')), Rejection)
  const { db } = store
  cleanups.push(() => {
    db.close()
    rmSync(root, { recursive: true, force: true })
  })
  const file = path.join(root, 'owner-decisions.md')
  writeFileSync(file, '# Owner decisions\n')
  const port = {
    ...PORT,
    cardStates: (...asked: Parameters<typeof PORT.cardStates>) => new Map([...PORT.cardStates(...asked), ...Object.entries(archivedCards).map(([card, state]) => [Number(card), state] as const)]),
    reducePending: () => void store.reduce('pending', projectionsOnTheFake()),
  }
  return {
    root,
    store,
    db,
    file,
    settle: (now = NOW) => decisionsSettler(db, file, () => now, projectionsOnTheFake(), port)(),
    add: (...args) => decisionsAdder(db, file, () => NOW, port)(args),
  }
}

function record(at: Bench, decisionId: number, text: string, rest: Partial<OwnerDecision> = {}): void {
  recordDecision(at.db, { ts: NOW.toISOString(), decisionId, text, cards: [], ...rest }, PORT)
  at.store.reduce('pending', projectionsOnTheFake())
}

function appended(at: Bench, type: string, card: number | null, payload: Record<string, unknown> = {}, actor = 'owner'): number {
  const dedupeKey = `${type}:${card ?? JSON.stringify(payload)}`
  at.store.append({ ts: NOW.toISOString(), type, actor, cardId: card, pr: null, head: null, dedupeKey, payload, legacy: false })
  at.store.reduce('pending', projectionsOnTheFake())
  return at.store.byKey(dedupeKey)!.id
}

function admitted(at: Bench, ...cards: number[]): void {
  for (const card of cards)
    appended(at, 'card.admitted', card, {}, 'netwatch')
}

function openRelease(at: Bench): void {
  appended(at, 'plan.opened', null, { id: RELEASE, title: 'the release', goal: 'a goal', plan_file: '/plan.md' })
}

function closeRelease(at: Bench): void {
  appended(at, 'plan.closed', null, { plan: RELEASE })
}

function tableOf(at: Bench): Record<string, unknown>[] {
  return at.db.prepare('SELECT * FROM decisions ORDER BY decision_id').all().map(row => ({ ...row }))
}

function numbersIn(at: Bench): number[] {
  return tableOf(at).map(row => Number(row.decision_id))
}

function endsOf(at: Bench): unknown[] {
  return at.store.events({ types: ['decision.expired'] }).map(event => event.data)
}

function argumentsOf(command: string, tool: string): string[] {
  const at = command.indexOf(`${tool} `)
  expect(at, command).toBeGreaterThan(-1)
  return [...command.slice(at + tool.length).matchAll(/"((?:\\.|[^"\\])*)"|([^\s";]+)/g)].map(([, quoted, plain]) => quoted === undefined ? plain! : quoted.replace(/\\(.)/g, '$1'))
}

function readyCommandIn(refusal: string): string {
  return /mark it: (.*"); nothing written/.exec(refusal)?.[1] ?? refusal
}

describe('a decision lives as long as its card or its release', () => {
  it('the row of a decision whose card has ended is deleted, for a card in the archive as well', () => {
    const at = bench({ [ARCHIVED]: 'merged' })
    admitted(at, ENDED, OPEN)
    record(at, 1, 'for the card.', { cards: [ENDED] })
    record(at, 2, 'for the archived card.', { cards: [ARCHIVED] })
    record(at, 3, 'for the open card.', { cards: [OPEN] })
    appended(at, 'card.dropped', ENDED)
    expect(numbersIn(at)).toEqual([1, 2, 3])

    at.settle()

    expect(numbersIn(at)).toEqual([3])
    expect(endsOf(at)).toEqual([{ decision_id: 1, reason: 'cards' }, { decision_id: 2, reason: 'cards' }])
    expect(readFileSync(at.file, 'utf8')).not.toMatch(/for the card\.|for the archived card\./)
    expect(readFileSync(at.file, 'utf8')).toContain('for the open card.')
    expect(readdirSync(at.root).filter(name => name.includes('archive'))).toEqual([])
  })

  it('of two decisions on an ended card, the one that also names an open card stays and the other is deleted', () => {
    const at = bench()
    admitted(at, ENDED, OPEN)
    record(at, 1, 'for both cards.', { cards: [ENDED, OPEN] })
    record(at, 2, 'for the ended card.', { cards: [ENDED] })
    record(at, 3, `#${OPEN} stays reserved.`, { cards: [ENDED] })
    appended(at, 'card.dropped', ENDED)
    at.settle()
    expect(numbersIn(at)).toEqual([1, 3])

    appended(at, 'card.dropped', OPEN)
    at.settle()
    expect(numbersIn(at)).toEqual([])
  })

  it('a rebuild from the journal gives the same table and brings no deleted decision back', () => {
    const at = bench()
    admitted(at, ENDED)
    openRelease(at)
    record(at, 1, 'for the card.', { cards: [ENDED] })
    record(at, 2, 'for the release.', { release: RELEASE })
    record(at, 3, `for a while. · until ${TERM}`)
    record(at, 4, 'an old rule.', { standing: true })
    record(at, 5, 'a rule.', { standing: true, supersedes: [4] })
    appended(at, 'card.dropped', ENDED)
    closeRelease(at)
    at.settle(LATER)
    expect(endsOf(at)).toEqual([{ decision_id: 1, reason: 'cards' }, { decision_id: 2, reason: 'release' }, { decision_id: 3, reason: 'until' }])
    const table = tableOf(at)
    expect(table).toEqual([expect.objectContaining({ decision_id: 5, standing: 1 })])

    at.store.reduce('rebuild', projectionsOnTheFake())
    expect(tableOf(at)).toEqual(table)
    at.settle(LATER)
    expect(tableOf(at)).toEqual(table)
    expect(endsOf(at)).toHaveLength(3)
  })

  it('after the highest decision is deleted the next number is above every number given, with no archive file', () => {
    const at = bench()
    admitted(at, ENDED)
    record(at, 1, 'a rule.', { standing: true })
    record(at, 9, 'for the card.', { cards: [ENDED] })
    appended(at, 'card.dropped', ENDED)
    at.settle()
    expect(numbersIn(at)).toEqual([1])
    expect(readdirSync(at.root).filter(name => name.includes('archive'))).toEqual([])
    expect(at.add('--standing', '[owner] the next rule.').lines[0]).toContain('- D-10 · ')

    const imported = bench()
    appended(imported, 'decisions.imported', null, { decisions: [{ decision_id: 41, text: 'only the import gave it.', scope: [] }] }, 'netwatch')
    imported.db.exec('DELETE FROM decisions')
    expect(imported.add('--standing', '[owner] after the import.').lines[0]).toContain('- D-42 · ')
  })

  it('a decision recorded for a release is deleted when the plan of the release is closed', () => {
    const at = bench()
    expect(at.add('--release', RELEASE, '[owner] in this release only.')).toEqual({ code: 1, lines: [`[decisions] --release ${RELEASE}: not an open plan; no plan is open; nothing written`] })
    openRelease(at)
    admitted(at, ENDED, OPEN)
    expect(at.add('--release', 'factory-9.9.9', '[owner] in no release.').lines).toEqual([`[decisions] --release factory-9.9.9: not an open plan; open: ${RELEASE}; nothing written`])
    expect(at.add('--release', RELEASE, '[owner] in this release only.').lines[0]).toContain(`in this release only. · release ${RELEASE} · decisions:add`)
    expect(at.add('--release', RELEASE, '--card', `#${ENDED}`, '[owner] the card ends first.').code).toBe(0)
    expect(at.add('--release', RELEASE, '--card', `#${OPEN}`, '[owner] the release ends first.').code).toBe(0)
    appended(at, 'card.dropped', ENDED)
    at.settle()
    expect(numbersIn(at)).toEqual([1, 3])
    expect(tableOf(at).map(row => row.release)).toEqual([RELEASE, RELEASE])

    closeRelease(at)
    at.settle()
    expect(numbersIn(at)).toEqual([])
    expect(endsOf(at)).toEqual([{ decision_id: 2, reason: 'cards' }, { decision_id: 1, reason: 'release' }, { decision_id: 3, reason: 'release' }])
  })

  it('a question answered by a decision stays answered after the decision is deleted', () => {
    const at = bench()
    admitted(at, OPEN)
    const stop = appended(at, 'card.stopped', OPEN, { reason: 'question.owner' }, 'worker:launch:s1')
    const answered = (): boolean => ownerQuestionAnsweredOn(cardBusOnTheFake(at.db), stop, () => [])
    expect(answered()).toBe(false)

    record(at, 1, `go on. · until ${TERM}`, { cards: [OPEN] })
    expect(answered()).toBe(true)
    at.settle(LATER)
    expect(numbersIn(at)).toEqual([])
    expect(answered()).toBe(true)
  })

  it('a bus that holds archived rows loses them once when it is opened and a reduce does not restore them', () => {
    const at = bench()
    for (const [number, text] of [[1, 'spent long ago.'], [2, 'spent as well.'], [3, 'in force.']] as const)
      record(at, number, text)
    at.db.exec(`ALTER TABLE decisions ADD COLUMN state TEXT NOT NULL DEFAULT 'in-force'`)
    at.db.exec(`UPDATE decisions SET state = 'archived' WHERE decision_id < 3`)
    const opened = (): void => endDecisionsArchivedByAnEarlierVersion(at.db, { appendEvent: PORT.appendEvent, netwatch: PORT.netwatch, inTransaction: (_db, work) => at.store.within(work), reduceTheEnds: () => void at.store.reduce('pending', projectionsOnTheFake()) }, NOW)

    opened()
    expect(numbersIn(at)).toEqual([3])
    expect(endsOf(at)).toEqual([{ decision_id: 1, reason: 'archived' }, { decision_id: 2, reason: 'archived' }])
    opened()
    expect(endsOf(at)).toHaveLength(2)

    at.store.reduce('pending', projectionsOnTheFake())
    expect(numbersIn(at)).toEqual([3])
    at.store.reduce('rebuild', projectionsOnTheFake())
    expect(numbersIn(at)).toEqual([3])
  })

  it('the old state column stays while a decision archived under it is not ended', () => {
    const at = bench()
    record(at, 1, 'spent long ago.')
    at.db.exec(`ALTER TABLE decisions ADD COLUMN state TEXT NOT NULL DEFAULT 'archived'`)
    const dropped = (): void => dropTheStateOfAnEarlierVersion(at.db, { inTransaction: (_db, work) => at.store.within(work) })

    dropped()
    expect(tableOf(at)).toEqual([expect.objectContaining({ decision_id: 1, state: 'archived' })])
    at.db.exec(`UPDATE decisions SET state = 'in-force'`)
    dropped()
    expect(tableOf(at).map(row => 'state' in row)).toEqual([false])
  })
})

describe('only a marked standing rule lives without an end', () => {
  it('a decision with no card, release or term is refused with the ready command, and that command records it as a standing rule', () => {
    const at = bench()
    record(at, 1, 'the old words.', { standing: true })
    at.settle()
    const words = '[owner] keep "both" for $5 and `x`.'
    const given = ['--supersedes', 'D-1', words]
    const channel = path.join(at.root, 'channel')
    const said: string[] = []
    expect(requestFromOwnerShell(given, channel, at.db, NOW, line => said.push(line), line => said.push(line), request)).toBe(1)
    expect(existsSync(channel)).toBe(false)
    expect(pendingRequests(WINDOW_REQUEST_BUS, at.db)).toEqual([])
    const refusal = 'the decision names no card, no release and no term, so nothing would end it'
    expect(said).toEqual([expect.stringContaining(refusal)])
    expect(at.add(...given)).toEqual({ code: 1, lines: said })

    const ready = argumentsOf(readyCommandIn(said[0]!), 'decisions:add')
    expect(ready).toEqual(['--standing', ...given])
    expect(requestFromOwnerShell(ready, channel, at.db, NOW, () => {}, line => said.push(line), request), said.join('\n')).toBe(0)
    expect(JSON.parse(pendingRequests(WINDOW_REQUEST_BUS, at.db)[0]!.payload)).toEqual({ kind: 'decisions:add', text: words, from: 'answer', cards: [], supersedes: ['D-1'], standing: true })
    expect(at.add(...ready).lines).toEqual([expect.stringContaining('· standing · decisions:add')])
    at.settle(LATER)
    expect(tableOf(at)).toEqual([expect.objectContaining({ decision_id: 2, standing: 1, text: words.slice('[owner] '.length) })])
    expect(readFileSync(at.file, 'utf8')).toContain(`${words} · standing · decisions:add`)
  })

  it('the request of the window carries the release and the term as the owner gave them', () => {
    const at = bench()
    expect(requestDecision(['--from', 'answer', '--release', RELEASE, '--until', TERM, '[owner] in this release.'], at.db, NOW, 'window-1', () => {}, request)).toBe(0)
    expect(JSON.parse(pendingRequests(WINDOW_REQUEST_BUS, at.db)[0]!.payload)).toEqual({ kind: 'decisions:add', text: '[owner] in this release.', from: 'answer', cards: [], supersedes: [], release: RELEASE, until: TERM })
  })

  it('the general form of the answer command is refused in the same way, with its own ready command', () => {
    const at = answerRoom()
    const lines: string[] = []
    const answer = (...args: string[]): number => runOwnerAnswer(args, at.bench.db, at.channel, NOW, line => lines.push(line), WINDOW_REQUEST_BUS)
    expect(answer('decide', 'keep', 'the', 'lock')).toBe(2)
    expect(pendingRequests(WINDOW_REQUEST_BUS, at.bench.db)).toEqual([])
    const ready = argumentsOf(readyCommandIn(lines.join('\n')), 'construct-answer')
    expect(ready).toEqual(['decide', '--standing', 'keep the lock'])

    expect(answer(...ready)).toBe(0)
    expect(JSON.parse(pendingRequests(WINDOW_REQUEST_BUS, at.bench.db)[0]!.payload)).toMatchObject({ kind: 'decisions:add', text: '[owner] keep the lock', cards: [], standing: true })
    expect(answered(at).kind).toBe('done')
    expect(inForceDecisions(at.bench.db)).toEqual([{ decisionId: 1, text: 'keep the lock', cards: [] }])
  })

  it('an answer to a wait with a card is recorded without the mark, and an answer to a wait with no card closes it and records no decision', () => {
    const at = answerRoom()
    const bound = waitOn(at, OPEN)
    const said: string[] = []
    expect(runOwnerAnswer([bound, '1'], at.bench.db, at.channel, NOW, line => said.push(line), WINDOW_REQUEST_BUS), said.join('\n')).toBe(0)
    const onTheCard = answered(at)
    expect(onTheCard.kind, onTheCard.detail).toBe('done')
    expect(at.bench.db.prepare('SELECT scope, standing FROM decisions').all().map(row => ({ ...row }))).toEqual([{ scope: `[${OPEN}]`, standing: null }])

    const loose = waitOn(at, null)
    expect(runOwnerAnswer([loose, '1', 'keep the lock'], at.bench.db, at.channel, NOW, () => {}, WINDOW_REQUEST_BUS)).toBe(0)
    const onNoCard = answered(at)
    expect(onNoCard.kind, onNoCard.detail).toBe('done')
    expect(onNoCard.detail).toContain(`no decision is written: ${loose} names no card, so nothing would end it`)
    expect(onNoCard.detail).toMatch(/construct-answer decide --standing ".*keep the lock/)
    expect(at.bench.db.prepare('SELECT id, state FROM owner_waits WHERE id IN (?, ?) ORDER BY id').all(bound, loose).map(row => ({ ...row }))).toEqual([bound, loose].sort().map(id => ({ id, state: 'closed' })))
    expect(inForceDecisions(at.bench.db)).toHaveLength(1)
  })
})

describe('the file shows what is in force in the table', () => {
  it('a row in force that is missing from the file and stands in an old archive file with other words returns to the file', () => {
    const at = bench()
    record(at, 1, 'the words in force.', { standing: true })
    const archive = path.join(at.root, 'owner-decisions.archive.md')
    const old = '# Owner decisions — archive\n\n- D-1 · 2026-10-08 — [owner] other words. · decisions:add\n'
    writeFileSync(archive, old)

    at.settle()

    expect(readFileSync(at.file, 'utf8')).toContain('— [owner] the words in force. · standing · decisions:add')
    expect(readFileSync(at.file, 'utf8')).not.toContain('other words')
    expect(readFileSync(archive, 'utf8')).toBe(old)
  })

  it('a refused projection keeps the file and names its refusals once', () => {
    const at = bench()
    record(at, 1, 'the same words.', { standing: true })
    at.settle()
    const kept = readFileSync(at.file, 'utf8')
    const log: string[] = []
    const settle = settlerOver(decisionRepositoryOf(at.db, PORT), decisionsDisk, at.file, () => NOW, projectionsOnTheFake(), line => log.push(line))
    record(at, 2, 'the same words.', { standing: true })

    settle()
    settle()
    expect(readFileSync(at.file, 'utf8')).toBe(kept)
    expect(log).toEqual([
      '[decisions] D-2 repeats D-1, both in force; mark one superseded-by the other',
      `[decisions] ${at.file} is kept as it was: its rebuild from the bus has 1 refusals`,
    ])

    record(at, 3, 'the same words.', { standing: true })
    settle()
    expect(log.slice(2)).toEqual([expect.stringContaining('D-2 repeats D-1'), expect.stringContaining('D-3 repeats D-1'), expect.stringContaining('has 2 refusals')])

    record(at, 4, 'other words.', { standing: true, supersedes: [2, 3] })
    settle()
    expect(log).toHaveLength(5)
    expect(readFileSync(at.file, 'utf8')).toContain('- D-4 · ')
  })
})

interface AnswerRoom {
  bench: MergeBench
  channel: string
}

function answerRoom(): AnswerRoom {
  const made = mergeBench()
  const root = mkdtempSync(path.join(tmpdir(), 'decision-ends-answers-'))
  cleanups.push(() => {
    made.close()
    rmSync(root, { recursive: true, force: true })
  })
  writeFileSync(decisionsFileOf(made.busPath), '')
  appendEvent(made.db, { ts: NOW.toISOString(), type: 'card.admitted', actor: 'policy', cardId: OPEN, pr: null, head: null, dedupeKey: `card.admitted:${OPEN}`, payload: {}, legacy: false })
  reduce(made.db, 'pending', projectionsOnTheFake())
  return { bench: made, channel: path.join(root, 'channel') }
}

function refuse(): never {
  throw new Error('an owner answer uses no other tool')
}

function answered({ bench: { db, busPath, gitHub }, channel }: AnswerRoom): { kind: string, detail: string } {
  const clock = (): Date => NOW
  const tools: RequestTools = { treeOf: refuse, exists: refuse, cutTree: refuse, dryRunOf: refuse, addDecision: decisionsAdderOfBus(db, busPath, clock, PORT), settleDecisions: decisionsSettlerOfBus(db, busPath, clock, projectionsOnTheFake(), PORT), causeHolds: refuse, closePr: refuse, closeDropped: () => [] }
  const [outcome] = new WindowRequests(db, clock, tools, WINDOW_REQUEST_BUS, channel, () => null, process.cwd(), gitHub.client).run()
  reduce(db, 'pending', projectionsOnTheFake())
  return outcome!
}

function waitOn({ bench: { db } }: AnswerRoom, card: number | null): string {
  const question = questionRecord('may it go on?', { kind: 'owner-kept-decision', card, options: [{ label: 'go on', effect: 'the lock stays' }, { label: 'stop', effect: 'nothing moves' }] })
  const wait = openBusWait(db, cardBusOnTheFake(db).closedWaitIds(), NOW.toISOString(), 'policy', { need: 'decision', question, request: 1, ...(card === null ? {} : { card }), lift: { on: ['owner-answer'] } })
  reduce(db, 'pending', projectionsOnTheFake())
  return wait
}
