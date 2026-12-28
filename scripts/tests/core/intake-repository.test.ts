import type { BusEvent } from '../bus/bus-fake.js'
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, describe, expect, it } from 'vitest'
import { textSha } from '../../../src/card/text-sha.js'
import { BOARD_ALARM, CARD_ADMITTED, CARD_CLOSED, CARD_PLANNED, CARD_UNPLANNED, NUMBERS_FOREIGN, OWNER_WAIT_OPENED, PLAN_CLOSED, PLAN_OPENED, PR_OPENED } from '../../core/events/events.js'
import { Rejection } from '../../core/events/stored-event.js'
import { archivePathOf } from '../../core/layout/bus-path.js'
import { intakeChoicesQuestion } from '../../core/ports/bus-questions.js'
import * as intake from '../../intake/bus-intake.js'
import { intakeBusFileOf, intakeOpenedBy } from '../../intake/intake-repository.js'
import { busOnFakeStore, FakeArchiveStore, intakeOnFakeStore } from '../bus/bus-fake.js'
import { BUS_CONTRACT, cardBusOnTheFake } from '../bus/merge-bench.js'

const AT = '2026-12-25T10:00:00.000Z'
const CARD = 3163
const OTHER = 3164
const ACTOR = 'worker:intake:s1'
const RELEASE = 'factory-0.53.0'
const DAY_MS = 24 * 60 * 60_000
const REPO_ROOT = path.resolve(import.meta.dirname, '../../..')
const HOME = 'scripts/intake/intake-repository.ts'
const OLD_PATH = 'scripts/core/repositories/intake-repository.ts'
const SOURCE_FILE = /\.[cm]?[jt]sx?$/
const RELATIVE_SPECIFIER = /(?:\bfrom|\bimport|\bimport\(|\bmock\()\s*['"](\.[^'"]+)['"]/g
const { appendEvent, openBus } = busOnFakeStore(DatabaseSync, Rejection)
const { bus: PORT, repositoryOf } = intakeOnFakeStore(Rejection, { intake, contract: BUS_CONTRACT, cardsOf: cardBusOnTheFake })

const opened: DatabaseSync[] = []
const roots: string[] = []

afterEach(() => {
  for (const db of opened.splice(0))
    db.close()
  for (const root of roots.splice(0))
    rmSync(root, { recursive: true, force: true })
})

function busFile(): string {
  const root = mkdtempSync(path.join(tmpdir(), 'intake-repository-'))
  roots.push(root)
  return path.join(root, 'bus.db')
}

function openedBus(file: string = busFile()): DatabaseSync {
  const db = openBus(file)
  opened.push(db)
  return db
}

function recorded(db: DatabaseSync, type: BusEvent['type'], key: string, payload: Record<string, unknown>, subject: Partial<BusEvent> = {}): void {
  appendEvent(db, { ts: AT, type, actor: ACTOR, cardId: null, pr: null, head: null, dedupeKey: `${type}:${key}`, payload, legacy: false, ...subject })
}

function admitted(db: DatabaseSync, card: number, key: string, text: string, subject: Partial<BusEvent> = {}): void {
  recorded(db, CARD_ADMITTED, key, { card: `#${card} a-card`, text, textSha: textSha(text), bodySha: `body-${key}`, confirmation: 'auto', source: 'admit', corrections: [] }, { cardId: card, ...subject })
}

function withoutExtension(file: string): string {
  return file.replace(SOURCE_FILE, '')
}

function importersOf(target: string): string[] {
  const files = ['scripts', 'src', 'tests'].flatMap(root => readdirSync(path.join(REPO_ROOT, root), { recursive: true, withFileTypes: true })
    .filter(entry => entry.isFile() && SOURCE_FILE.test(entry.name))
    .map(entry => path.relative(REPO_ROOT, path.join(entry.parentPath, entry.name))))
  return files.filter(file => [...readFileSync(path.join(REPO_ROOT, file), 'utf8').matchAll(RELATIVE_SPECIFIER)]
    .some(([, specifier]) => withoutExtension(path.join(path.dirname(file), specifier!)) === withoutExtension(target)))
}

describe('the repository of the intake', () => {
  it('the repository of the intake stands in the folder of the intake, and nothing imports its old path', () => {
    expect([HOME, OLD_PATH].map(file => existsSync(path.join(REPO_ROOT, file)))).toEqual([true, false])
    expect(importersOf(HOME)).toContain('scripts/supervisor/composition.ts')
    expect(importersOf(OLD_PATH)).toEqual([])
  })

  it('the intake repository answers the admissions without handing out the connection', () => {
    const db = openedBus()
    admitted(db, CARD, 'one', 'first text')
    admitted(db, CARD, 'two', 'second text')
    admitted(db, OTHER, 'policy', 'policy text', { actor: 'policy' })
    const repository = repositoryOf(db)

    expect(repository.admissionsBy('worker:intake:').map(({ card, fields }) => [card, fields.bodySha])).toEqual([[CARD, 'body-one'], [CARD, 'body-two']])
    expect([repository.hasAnAdmission(CARD), repository.hasAnAdmission(CARD + 9)]).toEqual([true, false])
    expect([repository.admittedText(CARD), repository.admittedText(CARD + 9)]).toEqual(['second text', null])
    expect(repository.latestTexts()).toEqual([{ id: CARD, card: `#${CARD} a-card`, text: 'second text' }, { id: OTHER, card: `#${OTHER} a-card`, text: 'policy text' }])
    expect(Object.values(repository)).not.toContain(db)
  })

  it('a text that does not match its sha is no text of a card', () => {
    const db = openedBus()
    recorded(db, CARD_ADMITTED, 'forged', { card: `#${CARD} a-card`, text: 'forged', textSha: textSha('other') }, { cardId: CARD })
    expect(repositoryOf(db).latestTexts()).toEqual([])
  })

  it('a card moved to the archive is answered from there with its state', () => {
    const db = openedBus()
    const repository = repositoryOf(db)
    expect([repository.archivedCards(), repository.archivedTexts()]).toEqual([[], []])

    admitted(db, CARD, 'one', 'first text')
    const moved = new FakeArchiveStore(DatabaseSync).archiveClosedCards(db, archivePathOf(db.location()!), () => [{ card: CARD, state: 'merged', prs: [], openPr: false, openWait: false }], Date.parse(AT) + 30 * DAY_MS)
    expect(moved).toBe(1)
    expect(repository.archivedCards()).toEqual([CARD])
    expect(repository.archivedTexts()).toEqual([{ id: CARD, card: `#${CARD} a-card`, text: 'first text', state: 'merged' }])
    expect(repository.latestTexts()).toEqual([])
  })

  it('a release is planned for a card until the card leaves the plan', () => {
    const db = openedBus()
    const repository = repositoryOf(db)
    recorded(db, PLAN_OPENED, RELEASE, { id: RELEASE })
    expect([repository.planOpened(RELEASE), repository.planOpened('other'), repository.planClosed(RELEASE)]).toEqual([true, false, false])
    recorded(db, PLAN_CLOSED, RELEASE, { plan: RELEASE })
    expect([repository.planClosed(RELEASE), repository.planClosed('other')]).toEqual([true, false])

    expect(repository.plannedRelease(CARD)).toBeNull()
    recorded(db, CARD_PLANNED, 'one', { release: RELEASE, card: CARD }, { cardId: CARD })
    expect([repository.plannedRelease(CARD), repository.plannedRelease(OTHER)]).toEqual([RELEASE, null])
    recorded(db, CARD_UNPLANNED, 'one', { card: CARD }, { cardId: CARD })
    expect(repository.plannedRelease(CARD)).toBeNull()
  })

  it('the numbers, the calibrations, the last pull request and the alarms are those the events hold', () => {
    const db = openedBus()
    const repository = repositoryOf(db)
    expect([repository.latestPr(), repository.foreignNumbers()]).toEqual([0, new Set()])
    admitted(db, CARD, 'one', 'first text')
    recorded(db, NUMBERS_FOREIGN, 'one', { ids: [7, 8] })
    recorded(db, NUMBERS_FOREIGN, 'two', { ids: [8, 9] })
    recorded(db, CARD_CLOSED, 'one', { calibration: { minutes: 5 } }, { cardId: CARD })
    recorded(db, PR_OPENED, 'one', {}, { pr: 2650 })
    recorded(db, BOARD_ALARM, 'mine', { reason: 'unread', ref: '7' })
    recorded(db, BOARD_ALARM, 'other', { reason: 'unread', ref: '8' }, { actor: 'policy' })

    expect(repository.foreignNumbers()).toEqual(new Set([7, 8, 9]))
    expect(repository.cardIdsInEvents()).toEqual([CARD])
    expect(repository.calibrations()).toEqual([{ minutes: 5 }])
    expect(repository.latestPr()).toBe(2650)
    expect(repository.alarmsBy(ACTOR)).toEqual([{ reason: 'unread', ref: '7' }])
  })

  it('the wait of a choice is opened by its actor and read back by it', () => {
    const db = openedBus()
    const repository = repositoryOf(db)
    const id = repository.openChoiceWait(AT, ACTOR, { need: 'decision', question: intakeChoicesQuestion('the draft of a'), command: 'answer' })
    expect(repository.waitsOpenedBy('worker:intake:')).toMatchObject([{ id, text: 'the draft of a' }])
    expect(repository.waitsOpenedBy('policy')).toEqual([])
    expect(BUS_CONTRACT.events(db, { types: [OWNER_WAIT_OPENED] })).toHaveLength(1)
  })

  it('a transaction that throws leaves no event behind', () => {
    const db = openedBus()
    const repository = repositoryOf(db)
    expect(() => repository.inTransaction(() => {
      admitted(db, CARD, 'one', 'first text')
      throw new Error('undone')
    })).toThrow('undone')
    expect(repository.hasAnAdmission(CARD)).toBe(false)
  })

  it('a bus file is read when it is there, answers the absent value when it is not, and is closed after the read', () => {
    const file = busFile()
    const reads = intakeBusFileOf(PORT, file)
    expect(reads.read('absent', () => 'read')).toBe('absent')
    admitted(openedBus(file), CARD, 'one', 'first text')
    let kept = repositoryOf(opened[0]!)
    expect(reads.read(false, (repository) => {
      kept = repository
      return repository.hasAnAdmission(CARD)
    })).toBe(true)
    expect(() => kept.hasAnAdmission(CARD)).toThrow()
  })

  it('the opened intake appends one event once and closes its bus', () => {
    const file = busFile()
    const writes = intakeOpenedBy({ ...PORT, open: openBus })(file)
    const event: BusEvent = { ts: AT, type: BOARD_ALARM, actor: ACTOR, cardId: null, pr: null, head: null, dedupeKey: 'alarm', payload: { reason: 'unread', ref: '7' }, legacy: false }
    expect([writes.append(event), writes.append(event)]).toEqual([true, false])
    writes.close()
    expect(() => writes.append(event)).toThrow()
    expect(repositoryOf(openedBus(file)).alarmsBy(ACTOR)).toHaveLength(1)
  })
})
