import type { RequestTools } from '../../window/window-requests.js'
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { blocksJsonOfLine } from '../../../src/card/grammar.js'
import { runAdmit } from '../../../src/commands/intake/admit.js'
import { registerCardFunctions } from '../../core/card/card-functions.js'
import { CARD_BLOCKS, ownerQuestionAnsweredOn } from '../../core/decisions/inbox.js'
import { CARD_ADMITTED, CARD_DROPPED, CARD_WAITING, REQUEST_DONE, REQUEST_REFUSED, SCOPE_WIDENED, WINDOW_REQUEST } from '../../core/events/events.js'
import { Rejection } from '../../core/events/stored-event.js'
import { archivePathOf, BUS_DB_VARIABLE } from '../../core/layout/bus-path.js'
import { ofCard as pullsOfCard } from '../../core/pr/pr-readings.js'
import * as intake from '../../intake/bus-intake.js'
import { carriedTouches, createsNoLongerCarried } from '../../window/requests/widened-touches.js'
import { busOnFakeStore, composeBusOnFakeStore, FakeArchiveStore, intakeOnFakeStore, windowRequestBusOnFakeStore } from '../bus/bus-fake.js'
import { launchBusWithArchive } from '../bus/launch-detection.js'
import { BUS_CONTRACT, cardBusOnTheFake, projectionsOnTheFake } from '../bus/merge-bench.js'
import { requestFromWindow, WindowRequests } from '../bus/window-requests-on.js'

const { busCardAdmissions, busCardEvents, cardStatesOfTheBus } = intakeOnFakeStore(Rejection, { intake, contract: BUS_CONTRACT, cardsOf: cardBusOnTheFake })
const composeBus = composeBusOnFakeStore({
  cardFunctions: db => registerCardFunctions(db, CARD_BLOCKS, blocksJsonOfLine),
  questionAnswered: (db, stop) => ownerQuestionAnsweredOn(cardBusOnTheFake(db), stop, cardId => pullsOfCard(db, cardId).filter(row => row.state === 'merged').map(row => row.event_id)),
})
const ARCHIVE_STORE = new FakeArchiveStore(DatabaseSync)
const WINDOW_REQUEST_BUS = windowRequestBusOnFakeStore(Rejection, { contract: BUS_CONTRACT, cardBusOf: cardBusOnTheFake, launch: launchBusWithArchive(ARCHIVE_STORE.archivedInState(existsSync, archivePathOf)), archivedCardOf: ARCHIVE_STORE.archivedCardOf(existsSync, archivePathOf) })
const { appendEvent, openBus, reduce } = busOnFakeStore(DatabaseSync, Rejection)

const NOW = new Date('2026-12-24T09:00:00.000Z')
const CARD = 80
const TOUCH = 'src/board/run.ts'
const WIDENED = 'src/board/tail.ts'
const ALSO_WIDENED = 'src/board/head.ts'
const ASKED = 'src/board/asked.ts'
const NEW_ON_THE_BRANCH = 'scripts/tests/new-on-the-branch.test.ts'
const ALSO_NEW = 'scripts/tests/also-new.test.ts'
const DECLARED_NEW = 'src/board/declared.ts'
const roots: string[] = []

afterEach(() => {
  vi.unstubAllEnvs()
  for (const root of roots.splice(0))
    rmSync(root, { recursive: true, force: true })
})

interface World { db: DatabaseSync, repo: string, root: string }

interface CardShape { who?: string, creates?: readonly string[] }

function bodyText({ who = 'shift', creates = [] }: CardShape): string {
  const witness = { id: 'W1', run: 'pnpm exec vitest run scripts/tests/W1.test.ts', test: 'the W1 test', head: 'pass', base: 'fail', proves: 'what W1 proves' }
  return `card: #${CARD} amend-card [implement/runner/S/cheap/owner] · depends — · blocks —\nbranch: feat/card-${CARD}\ntouches: ${[TOUCH, ...creates].join(', ')}\n${creates.length === 0 ? '' : `creates: ${creates.join(', ')}\n`}continue: stop\nwho: ${who}\n\nDo the thing.\n\nwitnesses: ${JSON.stringify([witness])}\n`
}

function world(shape: CardShape = {}): World {
  const root = mkdtempSync(path.join(tmpdir(), 'widened-paths-survive-'))
  roots.push(root)
  const repo = path.join(root, 'repo')
  for (const file of [TOUCH, WIDENED, ALSO_WIDENED, ASKED, 'scripts/tests/W1.test.ts']) {
    mkdirSync(path.join(repo, path.dirname(file)), { recursive: true })
    writeFileSync(path.join(repo, file), '')
  }
  mkdirSync(path.join(root, '.construct', 'parking'), { recursive: true })
  const bus = path.join(root, 'bus.db')
  vi.stubEnv(BUS_DB_VARIABLE, bus)
  vi.stubEnv('HOME', root)
  const made = { db: composeBus(openBus(bus)), repo, root }
  const result = runAdmit({ file: path.join(root, `${CARD}.md`), body: bodyText(shape), dir: repo, dryRun: false, autoConfirm: true, events: busCardEvents(made.db), admissions: busCardAdmissions(made.db), cardStates: () => cardStatesOfTheBus(made.db) }, () => NOW)
  expect(result.status).toBe('admitted')
  reduce(made.db, 'pending', projectionsOnTheFake())
  return made
}

function admissionOf(w: World): number {
  return cardBusOnTheFake(w.db).admittedBodyOf(CARD)!.admission_event_id
}

function touchesOf(w: World): unknown[] {
  return cardBusOnTheFake(w.db).admittedBodyOf(CARD)!.touches
}

function textOf(w: World): string {
  return (w.db.prepare(`SELECT json_extract(payload, '$.text') AS text FROM events WHERE type = ? AND card_id = ? ORDER BY id DESC LIMIT 1`).get(CARD_ADMITTED, CARD) as { text: string }).text
}

function newest(w: World, type: string): { ts: string, dedupe_key: string } {
  return w.db.prepare('SELECT ts, dedupe_key FROM events WHERE type = ? AND card_id = ? ORDER BY id DESC LIMIT 1').get(type, CARD) as { ts: string, dedupe_key: string }
}

function widen(w: World, paths: readonly string[], admission: number = admissionOf(w)): void {
  appendEvent(w.db, { ts: NOW.toISOString(), type: SCOPE_WIDENED, actor: 'policy', cardId: CARD, pr: null, head: null, dedupeKey: `${SCOPE_WIDENED}:${admission}:${paths.join(',')}`, payload: { paths: [...paths], admission, detail: 'within the concept' }, legacy: false })
  reduce(w.db, 'pending', projectionsOnTheFake())
}

function widenedNow(w: World): string[] {
  return BUS_CONTRACT.widenedOnTheAdmission(w.db, CARD, admissionOf(w))
}

function asked(w: World, request: Record<string, unknown>): { type: string, detail: string } {
  const id = requestFromWindow(WINDOW_REQUEST_BUS, w.db, NOW.toISOString(), 'test', { kind: 'amend', card: CARD, ...request })
  const tools = { closeDropped: () => [] } as unknown as RequestTools
  new WindowRequests(w.db, () => new Date(NOW.getTime() + id * 1000), tools, WINDOW_REQUEST_BUS, path.join(w.root, 'channel'), () => null, w.repo, {} as never).run()
  reduce(w.db, 'pending', projectionsOnTheFake())
  return w.db.prepare(`SELECT type, json_extract(payload, '$.detail') AS detail FROM events WHERE type IN (?, ?) AND json_extract(payload, '$.request') = ?`).get(REQUEST_DONE, REQUEST_REFUSED, id) as { type: string, detail: string }
}

describe('an amend and the paths the bus widened', () => {
  it('an amend keeps the paths widened on the admission it replaces', () => {
    const w = world()
    const replaced = admissionOf(w)
    widen(w, [WIDENED])
    widen(w, [ALSO_WIDENED, WIDENED])

    expect(asked(w, { touches: `+${ASKED}` })).toEqual({ type: REQUEST_DONE, detail: expect.stringContaining(`carried over the widened ${WIDENED}, ${ALSO_WIDENED}`) })
    expect(admissionOf(w)).toBeGreaterThan(replaced)
    expect(touchesOf(w)).toEqual([TOUCH, ASKED, WIDENED, ALSO_WIDENED])

    const again = asked(w, { owner_words: 'as said' })
    expect(again.type).toBe(REQUEST_DONE)
    expect(again.detail).not.toContain('widened')
    expect(touchesOf(w)).toEqual([TOUCH, ASKED, WIDENED, ALSO_WIDENED])
    w.db.close()
  })

  it.each([{ priority: 'p0' }, { owner_words: 'as said' }])('an amend that names no touches carries them too: %j', (request) => {
    const w = world()
    widen(w, [WIDENED])
    expect(asked(w, request)).toEqual({ type: REQUEST_DONE, detail: expect.stringContaining(`carried over the widened ${WIDENED}`) })
    expect(touchesOf(w)).toEqual([TOUCH, WIDENED])
    w.db.close()
  })

  it('a widened path the amend removes stays removed', () => {
    const w = world()
    widen(w, [WIDENED, ALSO_WIDENED])
    expect(asked(w, { touches: `-${WIDENED}` })).toEqual({ type: REQUEST_DONE, detail: expect.stringContaining(`carried over the widened ${ALSO_WIDENED}; no longer widened to ${WIDENED}`) })
    expect([touchesOf(w), widenedNow(w)]).toEqual([[TOUCH, ALSO_WIDENED], []])
    w.db.close()
  })

  it('an amend that only removes the one widened path admits the same body anew, so no reader counts the widening', () => {
    const w = world()
    const before = textOf(w)
    widen(w, [WIDENED])
    expect(widenedNow(w)).toEqual([WIDENED])
    expect(asked(w, { touches: `-${WIDENED}` })).toEqual({ type: REQUEST_DONE, detail: expect.stringContaining(`no longer widened to ${WIDENED}`) })
    expect([textOf(w), touchesOf(w), widenedNow(w)]).toEqual([before, [TOUCH], []])
    const request = w.db.prepare('SELECT max(id) AS id FROM events WHERE type = ?').get(WINDOW_REQUEST) as { id: number }
    expect(newest(w, CARD_ADMITTED).ts).toBe(new Date(NOW.getTime() + request.id * 1000).toISOString())
    w.db.close()
  })

  it('a narrowing amend keys anew only the admission, not the wait of a card given to the window', () => {
    const w = world({ who: 'window' })
    widen(w, [WIDENED, ALSO_WIDENED])
    const before = newest(w, CARD_WAITING).dedupe_key
    expect(asked(w, { touches: `-${WIDENED}` }).type).toBe(REQUEST_DONE)
    expect(newest(w, CARD_ADMITTED).dedupe_key).toContain(':request-')
    expect(newest(w, CARD_WAITING).dedupe_key).not.toBe(before)
    expect(newest(w, CARD_WAITING).dedupe_key).not.toContain(':request-')
    w.db.close()
  })

  it('an amend that removes no widened path writes the admission under the key intake gives it', () => {
    const w = world()
    widen(w, [WIDENED])
    expect(asked(w, { owner_words: 'as said' }).type).toBe(REQUEST_DONE)
    expect(newest(w, CARD_ADMITTED).dedupe_key).not.toContain(':request-')
    w.db.close()
  })

  it('a widening to a path the body already names is not carried over', () => {
    const w = world()
    widen(w, [TOUCH])
    expect(asked(w, { owner_words: 'as said' })).toEqual({ type: REQUEST_DONE, detail: expect.not.stringContaining('widened') })
    expect(touchesOf(w)).toEqual([TOUCH])
    w.db.close()
  })

  it('two widened files the repository does not hold are both carried as created, and a later amend removes one of them from both lists', () => {
    const w = world()
    widen(w, [NEW_ON_THE_BRANCH, ALSO_NEW])
    expect(asked(w, { owner_words: 'as said' }).type).toBe(REQUEST_DONE)
    expect(textOf(w)).toContain(`creates: ${NEW_ON_THE_BRANCH}, ${ALSO_NEW}\n`)
    expect(asked(w, { touches: `-${NEW_ON_THE_BRANCH}` }).type).toBe(REQUEST_DONE)
    expect(touchesOf(w)).toEqual([TOUCH, ALSO_NEW])
    expect(textOf(w)).toContain(`creates: ${ALSO_NEW}\n`)
    expect(textOf(w)).not.toContain(NEW_ON_THE_BRANCH)
    w.db.close()
  })

  it('a carried new file a later amend removes leaves the card no creates line', () => {
    const w = world()
    widen(w, [NEW_ON_THE_BRANCH])
    expect(asked(w, { owner_words: 'as said' }).type).toBe(REQUEST_DONE)
    expect(asked(w, { touches: `-${NEW_ON_THE_BRANCH}` }).type).toBe(REQUEST_DONE)
    expect(touchesOf(w)).toEqual([TOUCH])
    expect(textOf(w)).not.toContain(NEW_ON_THE_BRANCH)
    expect(textOf(w)).not.toContain('creates:')
    w.db.close()
  })

  it('a file the card itself declared as created stays in creates when an amend removes it from the touches', () => {
    const w = world({ creates: [DECLARED_NEW] })
    expect(asked(w, { touches: `-${DECLARED_NEW}` }).type).toBe(REQUEST_DONE)
    expect(touchesOf(w)).toEqual([TOUCH])
    expect(textOf(w)).toContain(`creates: ${DECLARED_NEW}\n`)
    w.db.close()
  })

  it('a widened file the repository does not hold yet is carried as one the card creates, with no unclear line', () => {
    const w = world()
    widen(w, [NEW_ON_THE_BRANCH])
    expect(asked(w, { owner_words: 'as said' }).type).toBe(REQUEST_DONE)
    expect(touchesOf(w)).toContain(NEW_ON_THE_BRANCH)
    expect(textOf(w)).toContain(`creates: ${NEW_ON_THE_BRANCH}\n`)
    expect(textOf(w)).not.toContain('unclear:')
    w.db.close()
  })

  it('a widening of another admission is not carried, and the body is what the flags make it', () => {
    const w = world()
    widen(w, [WIDENED], admissionOf(w) + 1000)
    const before = textOf(w)
    expect(asked(w, { priority: 'p0' })).toEqual({ type: REQUEST_DONE, detail: expect.not.stringContaining('widened') })
    expect(textOf(w)).toBe(before.replace('who: shift\n', 'who: shift\npriority: p0\n'))
    expect(asked(w, { touches: `-${WIDENED}` })).toEqual({ type: REQUEST_REFUSED, detail: expect.stringContaining(`name no ${WIDENED}`) })
    w.db.close()
  })

  it('an amend that asks for nothing is still refused, and its answer names nothing carried', () => {
    const w = world()
    widen(w, [WIDENED])
    const before = admissionOf(w)
    expect(asked(w, {})).toEqual({ type: REQUEST_REFUSED, detail: expect.stringContaining('takes at least one of') })
    const refused = asked(w, { priority: 'p9' })
    expect(refused).toEqual({ type: REQUEST_REFUSED, detail: expect.not.stringContaining('carried over') })
    expect(admissionOf(w)).toBe(before)
    w.db.close()
  })

  it('a revive carries nothing over', () => {
    const w = world()
    widen(w, [WIDENED])
    appendEvent(w.db, { ts: NOW.toISOString(), type: CARD_DROPPED, actor: 'policy', cardId: CARD, pr: null, head: null, dedupeKey: `${CARD_DROPPED}:${CARD}`, payload: { lane: 'dropped', reason: 'superseded' }, legacy: false })
    reduce(w.db, 'pending', projectionsOnTheFake())
    expect(asked(w, { revive: true })).toEqual({ type: REQUEST_DONE, detail: expect.not.stringContaining('widened') })
    expect(touchesOf(w)).toEqual([TOUCH])
    w.db.close()
  })
})

describe('the created files an amend takes back with their touches', () => {
  it.each([
    ['a removed one goes', ['a', 'b'], ['a', 'b'], '-a', ['a']],
    ['no flag takes none back', ['a'], ['a'], undefined, []],
    ['one never widened to stays', [], ['a'], '-a', []],
    ['one removed and added again stays', ['a'], ['a'], '-a,+a', []],
    ['one added and then removed goes', ['a'], ['a'], '+a -a', ['a']],
    ['one the creates do not hold is not named', ['a'], ['b'], '-a', []],
  ])('%s', (_, everWidened, creates, touches, expected) => {
    expect(createsNoLongerCarried(everWidened, creates, touches)).toEqual(expected)
  })
})

describe('the touches flag of an amend with the widened paths in it', () => {
  it.each([
    ['nothing widened leaves the flag as given', [], ['a'], '+b, -a', { touches: '+b, -a', carried: [], narrowed: [] }],
    ['nothing widened and no flag stays no flag', [], ['a'], undefined, { touches: undefined, carried: [], narrowed: [] }],
    ['a widened path the body names is not added', ['a'], ['a'], undefined, { touches: undefined, carried: [], narrowed: [] }],
    ['a widened path the body names is removed by the body edit', ['a'], ['a', 'b'], '-a', { touches: '-a', carried: [], narrowed: [] }],
    ['a widened path is added once', ['b', 'b'], ['a'], undefined, { touches: '+b', carried: ['b'], narrowed: [] }],
    ['a path the flag adds itself is not carried', ['b'], ['a'], '+b', { touches: '+b', carried: [], narrowed: [] }],
    ['the removal wins over the widening and over an add of the same flag', ['b', 'c'], ['a'], '+d -b,+b', { touches: '+d,+c', carried: ['c'], narrowed: ['b'] }],
    ['a removal alone leaves an empty flag', ['b'], ['a'], ' - b, ', { touches: '', carried: [], narrowed: ['b'] }],
  ])('%s', (_, widened, body, touches, expected) => {
    expect(carriedTouches(widened, body, touches)).toEqual(expected)
  })
})
