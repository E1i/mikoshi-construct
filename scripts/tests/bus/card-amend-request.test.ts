import type { RequestTools } from '../../window/window-requests.js'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { blocksJsonOfLine } from '../../../src/card/grammar.js'
import { riskLines, riskReading } from '../../../src/card/risk.js'
import { runAdmit } from '../../../src/commands/intake/admit.js'
import { archivePathOf, BUS_DB_VARIABLE } from '../../core/bus-path.js'
import { registerCardFunctions } from '../../core/card-functions.js'
import { CARD_ADMITTED, CARD_CLOSED, CARD_DROPPED, CARD_MOVED, CARD_STOPPED, CARD_VERIFIED, MERGE_DONE, PR_CLOSED, PR_OBSERVED, PR_OPENED, QUESTION_AGENT, REQUEST_DONE, REQUEST_REFUSED } from '../../core/events.js'
import { CARD_BLOCKS, ownerQuestionAnsweredOn } from '../../core/inbox.js'
import { ofCard as pullsOfCard } from '../../core/pr-readings.js'
import { Rejection } from '../../core/stored-event.js'
import { INTAKE_ACTOR_PREFIX } from '../../intake/admissions.js'
import * as intake from '../../intake/bus-intake.js'
import { CLIENT_DIR, pathsClosedToSessions } from '../../nodes/launch/sandbox-contract.js'
import { requestOf } from '../../window/window-requests.js'
import { busOnFakeStore, composeBusOnFakeStore, decisionEventReadsOnFakeStore, FakeArchiveStore, intakeOnFakeStore, openOwnerWaitOnFakeStore, windowRequestBusOnFakeStore } from './bus-fake.js'
import { recordDecision } from './decisions-on.js'
import { launchBusWithArchive } from './launch-detection.js'
import { BUS_CONTRACT, cardBusOnTheFake, projectionsOnTheFake } from './merge-bench.js'
import { cardStandingsOnTheFake } from './run-on-fake.js'
import { requestFromWindow, WindowRequests } from './window-requests-on.js'

const { busCardAdmissions, busCardEvents, cardStatesOfTheBus } = intakeOnFakeStore(Rejection, { intake, contract: BUS_CONTRACT, cardsOf: cardBusOnTheFake })
const composeBus = composeBusOnFakeStore({
  cardFunctions: db => registerCardFunctions(db, CARD_BLOCKS, blocksJsonOfLine),
  questionAnswered: (db, stop) => ownerQuestionAnsweredOn(cardBusOnTheFake(db), stop, cardId => pullsOfCard(db, cardId).filter(row => row.state === 'merged').map(row => row.event_id)),
})
const DECISION_EVENT_READS = decisionEventReadsOnFakeStore(DatabaseSync, Rejection)
const ARCHIVE_STORE = new FakeArchiveStore(DatabaseSync)
const WINDOW_REQUEST_BUS = windowRequestBusOnFakeStore(Rejection, { contract: BUS_CONTRACT, cardBusOf: cardBusOnTheFake, launch: launchBusWithArchive(ARCHIVE_STORE.archivedInState(existsSync, archivePathOf)), archivedCardOf: ARCHIVE_STORE.archivedCardOf(existsSync, archivePathOf) })

const openOwnerWait = openOwnerWaitOnFakeStore(Rejection)
const { appendEvent, openBus, reduce } = busOnFakeStore(DatabaseSync, Rejection)

const NOW = new Date('2026-11-05T09:00:00.000Z')
const ARCHIVED_AT = new Date(NOW.getTime() + 48 * 60 * 60_000)
const LANE = 'lane-3'
const STALE_RISK = 'risk: R1 — stale'
const TOUCH = 'src/board/run.ts'
const OTHER_TOUCH = 'src/board/tail.ts'
const roots: string[] = []

afterEach(() => {
  vi.unstubAllEnvs()
  for (const root of roots.splice(0))
    rmSync(root, { recursive: true, force: true })
})

function witness(id: string): Record<string, unknown> {
  return { id, run: `pnpm exec vitest run scripts/tests/${id}.test.ts`, test: `the ${id} test`, head: 'pass', base: 'fail', proves: `what ${id} proves` }
}

function body(id: number, fields: unknown[] = [witness('W1'), witness('W2')]): string {
  return `card: #${id} amend-card [implement/runner/S/cheap/owner] · depends — · blocks —\nbranch: feat/card-${id}\ntouches: ${TOUCH}\ncontinue: stop\nwho: shift\n\nDo the thing.\n\n${STALE_RISK}\n\nwitnesses: ${JSON.stringify(fields)}\n`
}

interface World { db: DatabaseSync, repo: string, root: string }

function world(): World {
  const root = mkdtempSync(path.join(tmpdir(), 'card-amend-request-'))
  roots.push(root)
  const repo = path.join(root, 'repo')
  mkdirSync(path.join(repo, 'src', 'board'), { recursive: true })
  writeFileSync(path.join(repo, 'src', 'board', 'run.ts'), '')
  writeFileSync(path.join(repo, 'src', 'board', 'tail.ts'), '')
  mkdirSync(path.join(repo, 'scripts', 'tests'), { recursive: true })
  for (const id of ['W1', 'W2', 'W3'])
    writeFileSync(path.join(repo, 'scripts', 'tests', `${id}.test.ts`), '')
  mkdirSync(path.join(root, '.construct', 'parking'), { recursive: true })
  const bus = path.join(root, 'bus.db')
  vi.stubEnv(BUS_DB_VARIABLE, bus)
  vi.stubEnv('HOME', root)
  return { db: composeBus(openBus(bus)), repo, root }
}

function admitted(w: World, id: number, text: string = body(id)): void {
  const result = runAdmit({ file: path.join(w.root, `${id}.md`), body: text, dir: w.repo, dryRun: false, autoConfirm: true, events: busCardEvents(w.db), admissions: busCardAdmissions(w.db), cardStates: () => cardStatesOfTheBus(w.db) }, () => NOW)
  expect(result.status).toBe('admitted')
  reduce(w.db, 'pending', projectionsOnTheFake())
}

function inLane(w: World, id: number): void {
  admitted(w, id)
  busCardEvents(w.db)({ type: CARD_MOVED, cardId: id, ts: NOW.toISOString(), dedupeKey: `${CARD_MOVED}:${id}:test`, payload: { lane: LANE } })
  reduce(w.db, 'pending', projectionsOnTheFake())
}

function ownerAllows(w: World, cardId: number): void {
  recordDecision(w.db, { ts: NOW.toISOString(), decisionId: cardId, text: `[owner] разрешить понижение свидетеля #${cardId} W2`, cards: [cardId] }, DECISION_EVENT_READS)
  reduce(w.db, 'pending', projectionsOnTheFake())
}

function asked(w: World, request: Record<string, unknown>, from: Date = NOW, requestBus = WINDOW_REQUEST_BUS): { type: string, detail: string } {
  const id = requestFromWindow(requestBus, w.db, from.toISOString(), 'test', { kind: 'amend', ...request })
  const tools = { closeDropped: () => [] } as unknown as RequestTools
  const later = new Date(from.getTime() + id * 1000)
  new WindowRequests(w.db, () => later, tools, requestBus, path.join(w.root, 'channel'), () => null, w.repo, {} as never).run()
  reduce(w.db, 'pending', projectionsOnTheFake())
  const answer = w.db.prepare(`SELECT type, json_extract(payload, '$.detail') AS detail FROM events WHERE type IN (?, ?) AND json_extract(payload, '$.request') = ?`).get(REQUEST_DONE, REQUEST_REFUSED, id) as { type: string, detail: string }
  return answer
}

function latest(w: World, id: number): { text: string, lane: string | null, source: string } {
  return w.db.prepare(`SELECT json_extract(payload, '$.text') AS text, json_extract(payload, '$.lane') AS lane, json_extract(payload, '$.source') AS source FROM events WHERE type = ? AND card_id = ? ORDER BY id DESC LIMIT 1`).get(CARD_ADMITTED, id) as { text: string, lane: string | null, source: string }
}

function admissionCount(w: World, id: number): number {
  return Number((w.db.prepare('SELECT count(*) AS n FROM events WHERE type = ? AND card_id = ?').get(CARD_ADMITTED, id) as { n: number }).n)
}

function recorded(w: World, type: string, payload: Record<string, unknown>, pr: number | null = null): void {
  appendEvent(w.db, { ts: NOW.toISOString(), type, actor: 'policy', cardId: 80, pr, head: null, dedupeKey: `${type}:80:${pr}`, payload, legacy: false })
  reduce(w.db, 'pending', projectionsOnTheFake())
}

function stateOf(w: World, id: number): string | null {
  return cardBusOnTheFake(w.db).cardsWithAState().get(id) ?? null
}

function archived(w: World, state: string): void {
  expect(stateOf(w, 80)).toBe(state)
  expect(ARCHIVE_STORE.archiveClosedCards(w.db, archivePathOf(path.join(w.root, 'bus.db')), cardStandingsOnTheFake, ARCHIVED_AT.getTime())).toBe(1)
  expect([stateOf(w, 80), admissionCount(w, 80)]).toEqual([null, 0])
}

function refusedRevive(w: World, why: string, from: Date = NOW): void {
  const count = admissionCount(w, 80)
  expect(asked(w, { card: 80, revive: true }, from)).toEqual({ type: REQUEST_REFUSED, detail: expect.stringContaining(why) })
  expect(admissionCount(w, 80)).toBe(count)
}

describe('bus:request amend edits a card in the bus with no file', () => {
  it('a witness added by request carries no lane into the body, recomputes risk and writes no file', () => {
    const w = world()
    inLane(w, 80)
    expect(asked(w, { card: 80, add_witness: [JSON.stringify(witness('W3'))] })).toMatchObject({ type: REQUEST_DONE })
    const after = latest(w, 80)
    expect(after).toMatchObject({ lane: null, source: 'amend' })
    expect((w.db.prepare('SELECT lane FROM card_bodies WHERE card_id = 80').get() as { lane: string | null }).lane).toBeNull()
    expect(after.text).toContain('"id":"W3"')
    const [recomputed] = riskLines({ ...riskReading([TOUCH], false), slices: [], capabilityDelivery: false })
    expect(after.text).toContain(recomputed)
    expect(after.text).not.toContain(STALE_RISK)
    expect(readdirSync(path.join(w.root, '.construct', 'parking'))).toEqual([])
    expect(existsSync(path.join(w.root, '80.md'))).toBe(false)
    w.db.close()
  })

  it('one request changes one witness or several in place, and one wrong change admits none', () => {
    const w = world()
    admitted(w, 80)
    const moved = (id: string): Record<string, unknown> => ({ ...witness(id), run: 'pnpm exec vitest run scripts/tests/W3.test.ts' })
    const change = (id: string): string => `${id}=${JSON.stringify(moved(id))}`
    const fields = (): unknown => JSON.parse(/^witnesses: (.*)$/m.exec(latest(w, 80).text)![1]!)

    expect(asked(w, { card: 80, witness: [change('W1')] }).type).toBe(REQUEST_DONE)
    expect(fields()).toEqual([moved('W1'), witness('W2')])

    const count = admissionCount(w, 80)
    expect(asked(w, { card: 80, witness: [change('W2'), `W9=${JSON.stringify(moved('W9'))}`] })).toEqual({ type: REQUEST_REFUSED, detail: expect.stringContaining('the id one of W1, W2') })
    expect([admissionCount(w, 80), fields()]).toEqual([count, [moved('W1'), witness('W2')]])

    expect(asked(w, { card: 80, witness: [change('W1'), change('W2')] }).type).toBe(REQUEST_DONE)
    expect(fields()).toEqual([moved('W1'), moved('W2')])
    w.db.close()
  })

  it('an amend builds on the latest intake admission that names its card as text, past a newer one that does not', () => {
    const w = world()
    admitted(w, 80)
    const real = latest(w, 80).text
    appendEvent(w.db, { ts: NOW.toISOString(), type: CARD_ADMITTED, actor: `${INTAKE_ACTOR_PREFIX}by-hand`, cardId: 80, pr: null, head: null, dedupeKey: `${CARD_ADMITTED}:80:not-text`, payload: { card: 80, bodySha: 'not-a-text-card', text: 'card: not a card body\n' }, legacy: false })
    expect(asked(w, { card: 80, add_witness: [JSON.stringify(witness('W3'))] })).toMatchObject({ type: REQUEST_DONE })
    expect(latest(w, 80).text).toContain('"id":"W3"')
    expect(latest(w, 80).text).toContain(real.split('\n')[0])
    w.db.close()
  })

  it('an added base fail witness that is green on the base refuses the request and admits nothing', () => {
    const w = world()
    admitted(w, 80)
    const seen: unknown[] = []
    const baseWitnesses = ((witnesses, repository) => {
      seen.push(witnesses.map(({ card, field }) => `#${card} ${field.id}`), repository)
      return 'W3 is green on the base'
    }) satisfies typeof WINDOW_REQUEST_BUS.baseWitnesses
    expect(asked(w, { card: 80, add_witness: [JSON.stringify(witness('W3'))] }, NOW, { ...WINDOW_REQUEST_BUS, baseWitnesses })).toEqual({ type: REQUEST_REFUSED, detail: expect.stringContaining('W3 is green on the base') })
    expect([seen, admissionCount(w, 80)]).toEqual([[['#80 W3'], w.repo], 1])
  })

  it('an amend that brings a path closed to card sessions refuses the request and admits nothing', () => {
    const w = world()
    admitted(w, 80)
    const skill = `${CLIENT_DIR}/skills/intake/SKILL.md`
    mkdirSync(path.join(w.repo, path.dirname(skill)), { recursive: true })
    writeFileSync(path.join(w.repo, skill), '')
    const requestBus = { ...WINDOW_REQUEST_BUS, closedPaths: pathsClosedToSessions }
    expect(asked(w, { card: 80, touches: `+${skill}` }, NOW, requestBus)).toEqual({ type: REQUEST_REFUSED, detail: expect.stringContaining(`reach ${skill}`) })
    expect(admissionCount(w, 80)).toBe(1)
    expect(asked(w, { card: 80, touches: `+${OTHER_TOUCH}` }, NOW, requestBus).type).toBe(REQUEST_DONE)
    w.db.close()
  })

  it('each field operation edits the body in the bus', () => {
    const w = world()
    inLane(w, 80)
    admitted(w, 7)

    expect(asked(w, { card: 80, touches: `+${OTHER_TOUCH}` }).type).toBe(REQUEST_DONE)
    expect(latest(w, 80).text).toContain(`touches: ${TOUCH}, ${OTHER_TOUCH}\n`)
    expect(asked(w, { card: 80, touches: `-${OTHER_TOUCH}` }).type).toBe(REQUEST_DONE)
    expect(latest(w, 80).text).toContain(`touches: ${TOUCH}\n`)

    expect(asked(w, { card: 80, add_witness: [JSON.stringify(witness('W3'))] }).type).toBe(REQUEST_DONE)
    expect(latest(w, 80).text).toContain('"id":"W3"')
    expect(asked(w, { card: 80, remove_witness: ['W3'] }).type).toBe(REQUEST_REFUSED)
    expect(latest(w, 80).text).toContain('"id":"W3"')

    const words = 'дословно: правка без файла, "как есть"'
    expect(asked(w, { card: 80, owner_words: words }).type).toBe(REQUEST_DONE)
    expect(latest(w, 80).text).toContain(`Owner, verbatim: "${words}"`)

    expect(asked(w, { card: 80, depends: '+#7' }).type).toBe(REQUEST_DONE)
    expect(latest(w, 80).text).toContain('· depends #7 · blocks —')
    expect(asked(w, { card: 80, depends: '-#7' }).type).toBe(REQUEST_DONE)
    expect(latest(w, 80).text).toContain('· depends — · blocks —')
    expect(latest(w, 80).lane).toBeNull()

    const count = admissionCount(w, 80)
    for (const refused of [{ touches: '-src/board/gone.ts' }, { add_witness: [JSON.stringify(witness('W1'))] }, { add_witness: ['not json'] }, { remove_witness: ['W9'] }, { depends: '+7' }, {}])
      expect(asked(w, { card: 80, ...refused }).type).toBe(REQUEST_REFUSED)
    expect(asked(w, {}).type).toBe(REQUEST_REFUSED)
    expect(admissionCount(w, 80)).toBe(count)
    w.db.close()
  })

  it.each(['merged', 'closed'])('an amend that adds a depends on a card archived as %s is done, and one the bus never held is refused by name', (state) => {
    const w = world()
    inLane(w, 80)
    ARCHIVE_STORE.index(archivePathOf(path.join(w.root, 'bus.db')), [{ card: 5, state, pr: null }], NOW.toISOString())

    expect(asked(w, { card: 80, depends: '+#6' })).toEqual({ type: REQUEST_REFUSED, detail: expect.stringContaining('#80 depends on #6, which the bus holds no card for') })
    expect(admissionCount(w, 80)).toBe(1)
    expect(asked(w, { card: 80, depends: '+#5' })).toMatchObject({ type: REQUEST_DONE })
    w.db.close()
  })

  it('a first admission accepts a depends on an archived card whose admission carries no text', () => {
    const w = world()
    ARCHIVE_STORE.index(archivePathOf(path.join(w.root, 'bus.db')), [{ card: 5, state: 'merged', pr: null }], NOW.toISOString())
    expect(busCardAdmissions(w.db).everAdmitted?.()).toEqual([])
    admitted(w, 80, body(80).replace('depends —', 'depends #5'))
    expect(latest(w, 80).text).toContain('card: #80')
    w.db.close()
  })

  it('removing a witness holds for the owner unless a decision allows it, and the last one is refused', () => {
    const w = world()
    inLane(w, 80)
    const held = asked(w, { card: 80, remove_witness: ['W2'] })
    expect(held.type).toBe(REQUEST_REFUSED)
    expect(held.detail).toContain('разрешить понижение свидетеля #80 W2')
    expect(latest(w, 80).text).toContain('"id":"W2"')
    ownerAllows(w, 80)
    expect(asked(w, { card: 80, remove_witness: ['W2'] }).type).toBe(REQUEST_DONE)
    expect(latest(w, 80).text).not.toContain('"id":"W2"')
    expect(asked(w, { card: 80, remove_witness: ['W1'] })).toMatchObject({ type: REQUEST_REFUSED, detail: expect.stringContaining('leaves the card no witness') })
    w.db.close()
  })

  it('a card with a witness list takes the same operations, by text or by W<n>', () => {
    const w = world()
    const prose = `card: #81 amend-card [implement/runner/S/cheap/owner] · depends — · blocks —\nbranch: feat/card-81\ntouches: ${TOUCH}\ncontinue: stop\nwho: shift\n\nDo the thing.\n\nWitnesses:\n- \`pnpm exec vitest run tests/a.test.ts\` exits 0; red on main\n`
    mkdirSync(path.join(w.repo, 'tests'))
    writeFileSync(path.join(w.repo, 'tests', 'a.test.ts'), '')
    admitted(w, 81, prose)
    const added = '`pnpm exec vitest run tests/b.test.ts` exits 0; red on main'
    expect(asked(w, { card: 81, add_witness: [added] }).type).toBe(REQUEST_DONE)
    expect(latest(w, 81).text).toContain(`- ${added}\n`)
    expect(asked(w, { card: 81, add_witness: [added] }).type).toBe(REQUEST_REFUSED)
    ownerAllows(w, 81)
    expect(asked(w, { card: 81, remove_witness: ['W2'] }).type).toBe(REQUEST_DONE)
    expect(latest(w, 81).text).not.toContain(`- ${added}\n`)
    w.db.close()
  })

  it('a change of touches rewrites the runs line from the tests that cover them', () => {
    const w = world()
    mkdirSync(path.join(w.repo, 'scripts', 'tests', 'board'), { recursive: true })
    writeFileSync(path.join(w.repo, 'scripts', 'tests', 'board', 'tail.test.ts'), `import '../../../src/board/tail.js'\n`)
    inLane(w, 80)
    expect(asked(w, { card: 80, touches: `+${OTHER_TOUCH}` }).type).toBe(REQUEST_DONE)
    expect(latest(w, 80).text).toContain('runs: ["scripts/tests/board/tail.test.ts"]')
    expect(asked(w, { card: 80, touches: `-${OTHER_TOUCH}` }).type).toBe(REQUEST_DONE)
    expect(latest(w, 80).text).not.toContain('runs: ')
    w.db.close()
  })

  it('the request form takes every operation, and no card is no request', () => {
    expect(requestOf(['amend', '--touches', '+a'])).toBeNull()
    expect(requestOf(['amend', '--card', '80', '--touches', '+a', '+b', '--touches', '-c', '--add-witness', '{"id":"W3"}', '--add-witness', '{"id":"W4"}', '--remove-witness', 'W1', '--owner-words', 'as said', '--depends', '+#7,-#8', '--auto-confirm'])).toEqual({
      kind: 'amend',
      card: 80,
      touches: '+a,+b,-c',
      add_witness: ['{"id":"W3"}', '{"id":"W4"}'],
      remove_witness: ['W1'],
      owner_words: 'as said',
      depends: '+#7,-#8',
      auto_confirm: true,
    })
  })

  it('a priority set or cleared by request moves only the priority line', () => {
    const w = world()
    inLane(w, 80)
    expect(requestOf(['amend', '--card', '80', '--priority', 'p0'])).toEqual({ kind: 'amend', card: 80, priority: 'p0' })
    expect(asked(w, { card: 80, priority: 'p0' }).type).toBe(REQUEST_DONE)
    expect(latest(w, 80).text).toBe(body(80).replace('who: shift\n', 'who: shift\npriority: p0\n'))
    expect(asked(w, { card: 80, priority: 'none' }).type).toBe(REQUEST_DONE)
    expect(latest(w, 80).text).not.toContain('priority:')
    expect(asked(w, { card: 80, priority: 'p9' }).type).toBe(REQUEST_REFUSED)
    w.db.close()
  })

  it('an amend with --clear-unclear removes the answered unclear line and keeps the others', () => {
    const w = world()
    const answered = 'unclear: scope — which of the two files holds the tail'
    const open = 'unclear: scope of the tail — who reads it'
    admitted(w, 80)
    admitted(w, 80, body(80).replace(STALE_RISK, `${answered}\n${open}\n\n${STALE_RISK}`))
    expect(requestOf(['amend', '--card', '80', '--clear-unclear', 'scope', '--clear-unclear', 'scope of the tail'])).toEqual({ kind: 'amend', card: 80, clear_unclear: ['scope', 'scope of the tail'] })

    expect(asked(w, { card: 80, clear_unclear: ['scope'] }).type).toBe(REQUEST_DONE)
    expect(latest(w, 80).source).toBe('amend')
    expect(latest(w, 80).text).not.toContain(answered)
    expect(latest(w, 80).text).toContain(open)

    const count = admissionCount(w, 80)
    expect(asked(w, { card: 80, clear_unclear: ['scope'] })).toEqual({ type: REQUEST_REFUSED, detail: expect.stringContaining('--clear-unclear scope: the card has no unclear: line that names this field') })
    expect(admissionCount(w, 80)).toBe(count)
    w.db.close()
  })
})

describe('bus:request amend --revive puts an ended card back in the queue', () => {
  it('an amend with --revive queues a dropped card again under its own number', () => {
    const w = world()
    admitted(w, 80)
    recorded(w, CARD_DROPPED, { lane: 'dropped', reason: 'superseded' })
    expect(asked(w, { card: 80, touches: `+${OTHER_TOUCH}` }).type).toBe(REQUEST_DONE)
    expect(stateOf(w, 80)).toBe('dropped')
    const { text } = latest(w, 80)

    expect(requestOf(['amend', '--card', '80', '--revive'])).toEqual({ kind: 'amend', card: 80, revive: true })
    expect(asked(w, { card: 80, revive: true })).toEqual({ type: REQUEST_DONE, detail: expect.stringContaining('#80 revived: queued again under its own number') })
    expect(stateOf(w, 80)).toBe('queued')
    expect(latest(w, 80)).toMatchObject({ text, source: 'revive' })
    w.db.close()
  })

  it('a card stopped by a fault or closed on its report is revived, with a priority in the same request', () => {
    const w = world()
    admitted(w, 80)
    recorded(w, CARD_STOPPED, { reason: 'fault', detail: 'past the restart limit' })
    expect(asked(w, { card: 80, revive: true }).type).toBe(REQUEST_DONE)
    expect(stateOf(w, 80)).toBe('queued')

    recorded(w, CARD_VERIFIED, { report: 'report.md', verification: 'measurement' })
    recorded(w, CARD_CLOSED, { verification: 'measurement', report: 'report.md' })
    expect(stateOf(w, 80)).toBe('closed')
    expect(asked(w, { card: 80, revive: true, priority: 'p0' }).type).toBe(REQUEST_DONE)
    expect(stateOf(w, 80)).toBe('queued')
    expect(latest(w, 80).source).toBe('revive')
    expect(latest(w, 80).text).toContain('priority: p0\n')
    w.db.close()
  })

  it('an amend with --revive on a merged card is refused and writes no admission', () => {
    const w = world()
    admitted(w, 80)
    recorded(w, PR_OPENED, { pr: 9 }, 9)
    recorded(w, PR_CLOSED, { merged: true }, 9)
    recorded(w, MERGE_DONE, {}, 9)
    expect(stateOf(w, 80)).toBe('merged')
    refusedRevive(w, 'it is merged')

    recorded(w, CARD_CLOSED, { verification: 'run' }, 9)
    expect(stateOf(w, 80)).toBe('closed')
    refusedRevive(w, 'its PR #9 is merged')
    w.db.close()
  })

  it.each([
    ['a merged PR of another card delivered', 'merged PR #9 delivered it', (w: World) => recorded(w, CARD_VERIFIED, { pr: 9, sharedBy: 'delivered request 1' }, 9)],
    ['the journal records as merged', 'the journal holds its merge', (w: World) => {
      appendEvent(w.db, { ts: NOW.toISOString(), type: 'merge', actor: 'journal', cardId: 80, pr: null, head: null, dedupeKey: 'merge:80', payload: {}, legacy: true })
    }],
  ])('a dropped card that %s is not revived', (_, why, deliver) => {
    const w = world()
    admitted(w, 80)
    recorded(w, CARD_DROPPED, { lane: 'dropped', reason: 'superseded' })
    deliver(w)
    refusedRevive(w, why)
    w.db.close()
  })

  it('a card that has not ended, or whose stop waits for the owner, is not revived', () => {
    const w = world()
    admitted(w, 80)
    refusedRevive(w, 'it is queued, and --revive takes only a card that is stopped, closed, dropped')
    recorded(w, CARD_STOPPED, { reason: 'question.owner', detail: 'which lane' })
    refusedRevive(w, `waits for the owner's answer`)
    expect(stateOf(w, 80)).toBe('stopped')
    w.db.close()
  })

  it.each([
    ['dropped', (w: World) => recorded(w, CARD_DROPPED, { lane: 'dropped', reason: 'superseded' })],
    ['closed', (w: World) => {
      recorded(w, CARD_VERIFIED, { report: 'report.md', verification: 'measurement' })
      recorded(w, CARD_CLOSED, { verification: 'measurement', report: 'report.md' })
    }],
  ])('a %s card the archive took is revived with the body it had', (state, end) => {
    const w = world()
    admitted(w, 80)
    const { text } = latest(w, 80)
    end(w)
    archived(w, state)

    expect(asked(w, { card: 80, revive: true }, ARCHIVED_AT)).toEqual({ type: REQUEST_DONE, detail: expect.stringContaining('#80 revived: queued again under its own number') })
    expect(stateOf(w, 80)).toBe('queued')
    expect(latest(w, 80)).toMatchObject({ text, source: 'revive' })
    expect(WINDOW_REQUEST_BUS.launch.archivedInState(w.db)).toEqual([])
    w.db.close()
  })

  it('merged work the archive took is not revived, whether its card ended merged or closed', () => {
    for (const [state, why] of [['merged', 'it is merged'], ['closed', 'its PR #9 is merged']] as const) {
      const w = world()
      admitted(w, 80)
      recorded(w, PR_OPENED, { pr: 9 }, 9)
      recorded(w, PR_CLOSED, { merged: true }, 9)
      recorded(w, MERGE_DONE, {}, 9)
      if (state === 'closed')
        recorded(w, CARD_CLOSED, { verification: 'run' }, 9)
      archived(w, state)
      refusedRevive(w, why, ARCHIVED_AT)
      w.db.close()
    }
  })

  it('a merge the bus recorded itself refuses the revive when the archive holds no closed pull request', () => {
    const w = world()
    admitted(w, 80)
    recorded(w, PR_OPENED, { pr: 9 }, 9)
    recorded(w, MERGE_DONE, {}, 9)
    recorded(w, CARD_CLOSED, { verification: 'run' }, 9)
    archived(w, 'closed')
    refusedRevive(w, 'its PR #9 is merged', ARCHIVED_AT)
    w.db.close()
  })

  it('a revive of a card stopped on an agent question closes the decision wait of that stop', () => {
    const w = world()
    admitted(w, 80)
    recorded(w, CARD_STOPPED, { reason: QUESTION_AGENT, detail: 'which lane' })
    const wait = openOwnerWait(w.db, NOW.toISOString(), 'policy', { need: 'decision', text: 'card #80 is at a dead end', card: 80, pr: 9, lift: { on: ['decision', 'amend'] } })
    reduce(w.db, 'pending', projectionsOnTheFake())
    const open = (): string[] => cardBusOnTheFake(w.db).openOwnerWaits().map(each => each.id)
    expect(open()).toEqual([wait])

    expect(asked(w, { card: 80, revive: true }).type).toBe(REQUEST_DONE)
    expect([stateOf(w, 80), open()]).toEqual(['queued', []])
    w.db.close()
  })
})

describe('bus:request amend resolves a witness filter on the head of the card pull request', () => {
  const FILE = 'scripts/tests/W1.test.ts'
  const NAMED_ON_THE_HEAD = 'the test of the head'

  function git(repo: string, ...args: string[]): string {
    return execFileSync('git', ['-C', repo, '-c', 'user.name=bus', '-c', 'user.email=bus@example.invalid', '-c', 'commit.gpgsign=false', ...args], { encoding: 'utf8' }).trim()
  }

  function committed(repo: string, name: string): string {
    writeFileSync(path.join(repo, FILE), `it('${name}', () => {})\n`)
    git(repo, 'add', '.')
    git(repo, 'commit', '-q', '-m', name)
    return git(repo, 'rev-parse', 'HEAD')
  }

  function observed(w: World, pr: number, head: string): void {
    appendEvent(w.db, { ts: NOW.toISOString(), type: PR_OBSERVED, actor: 'netwatch', cardId: 80, pr, head, dedupeKey: `${PR_OBSERVED}:${pr}:${head}`, payload: { base: 'main', head, mergeable: 'clean', ci: 'green', auto_merge: false, draft: false }, legacy: false })
    reduce(w.db, 'pending', projectionsOnTheFake())
  }

  function addedNaming(w: World, test: string): { type: string, detail: string } {
    return asked(w, { card: 80, add_witness: [JSON.stringify({ ...witness('W3'), run: `pnpm exec vitest run ${FILE}`, test })] })
  }

  it('takes the open pull request, not the checkout and not a closed one', () => {
    const w = world()
    admitted(w, 80, body(80, [{ ...witness('W1'), test: NAMED_ON_THE_HEAD }]))
    git(w.repo, 'init', '-q', '-b', 'main')
    const base = committed(w.repo, 'the test of the base')
    git(w.repo, 'update-ref', 'refs/remotes/origin/main', base)
    const open = committed(w.repo, NAMED_ON_THE_HEAD)
    const closed = committed(w.repo, 'the test of the closed one')
    git(w.repo, 'reset', '-q', '--hard', base)
    observed(w, 9, open)
    observed(w, 10, closed)
    recorded(w, PR_CLOSED, { merged: false }, 10)
    const count = admissionCount(w, 80)

    for (const test of ['the test of the base', 'the test of the closed one'])
      expect(addedNaming(w, test)).toEqual({ type: REQUEST_REFUSED, detail: expect.stringContaining(`matches no test name in ${FILE}`) })
    expect(admissionCount(w, 80)).toBe(count)
    expect(addedNaming(w, NAMED_ON_THE_HEAD)).toMatchObject({ type: REQUEST_DONE })
    expect(admissionCount(w, 80)).toBe(count + 1)
    w.db.close()
  })
})
