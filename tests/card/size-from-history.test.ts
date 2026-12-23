import type { PastCard } from '../../src/card/complexity.js'
import type { SliceSources } from '../../src/card/grammar.js'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { runCommand } from 'citty'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { CARD_CLOSED } from '../../scripts/core/events.js'
import { Rejection } from '../../scripts/core/stored-event.js'
import * as intake from '../../scripts/intake/bus-intake.js'
import { cardCalibration } from '../../scripts/nodes/close/card-calibration.js'
import { launchWaitsOf } from '../../scripts/nodes/launch/lane-assign.js'
import { BusDecisions } from '../../scripts/policy/decisions/index.js'
import { BOARD_BUS } from '../../scripts/tests/bus/board-on-fake.js'
import { openingItsDirectory } from '../../scripts/tests/bus/bus-fake-dirs.js'
import { busOnFakeStore, intakeOnFakeStore, intakePortsOnFakeStore } from '../../scripts/tests/bus/bus-fake.js'
import { BUS_CONTRACT, cardBusOnTheFake, LAUNCH_BUS } from '../../scripts/tests/bus/merge-bench.js'
import { CHARACTERS_PER_TOKEN, EDDIES_FILE, HISTORY_MINIMUM, HISTORY_NEIGHBOURS, HISTORY_PREFIX, historyLines, sizeFromHistory, volumeSignal } from '../../src/card/complexity.js'
import { createMain } from '../../src/command-tree.js'
import { runIntake } from '../../src/commands/intake/index.js'

const { appendEvent, openBus } = openingItsDirectory(busOnFakeStore(DatabaseSync, Rejection))
const INTAKE = intakeOnFakeStore(Rejection, { intake, contract: BUS_CONTRACT, cardsOf: cardBusOnTheFake })
const { busCardHistory } = INTAKE
const busIntakePorts = intakePortsOnFakeStore(INTAKE, { decisionsOf: db => new BusDecisions(db), waitsOf: db => launchWaitsOf(LAUNCH_BUS, db) })

const REPOSITORY = path.resolve(import.meta.dirname, '../..')
const EDDIES = readFileSync(path.join(REPOSITORY, EDDIES_FILE), 'utf8')
const TOUCH = 'src/card/small.ts'
const CARD_TOKENS = 10_000
const TASK = 'Change `sizeTheWork`.'
const roots: string[] = []

afterEach(() => {
  vi.restoreAllMocks()
  for (const root of roots.splice(0))
    rmSync(root, { recursive: true, force: true })
})

function sourcesOf(): SliceSources {
  const text = 'x'.repeat(CARD_TOKENS * CHARACTERS_PER_TOKEN)
  return { read: relative => (relative === EDDIES_FILE ? EDDIES : relative === TOUCH ? text : null), filesUnder: () => [] }
}

function closed(card: number, reading: number, minutes: number, rounds: number): PastCard {
  return cardCalibration({ card, size: 'S', estimatedReading: reading, heartbeats: [], diff: [{ path: 'src/a.ts', added: 10, removed: 2 }], rounds, minutes })
}

describe('a card is sized by the measured cost of similar past cards', () => {
  it('a card sizes from the measured total time and rounds of similar past cards', () => {
    const history = [
      closed(101, 9_000, 90, 2),
      closed(102, 11_000, 95, 2),
      closed(103, 10_500, 80, 2),
      closed(104, 200, 5, 1),
      closed(105, 300, 6, 1),
    ]
    const verdict = volumeSignal([TOUCH], sourcesOf(), 'S', TASK, history)

    expect(verdict.tokens).toBe(CARD_TOKENS)
    expect(verdict.fromHistory).toEqual({ size: 'M', cards: [101, 102, 103, 104, 105], minutes: 80, rounds: 2 })
    const [line] = historyLines(verdict)
    expect(line).toMatch(new RegExp(`^${HISTORY_PREFIX}size M, not S — `))
    expect(line).toContain('#101, #102, #103')
    expect(volumeSignal([TOUCH], sourcesOf(), 'S', TASK).fromHistory).toBeNull()
  })

  it('a new calibration record moves the size of the next similar card', () => {
    const history = [closed(201, 9_500, 40, 1), closed(202, 10_200, 45, 1), closed(203, 11_000, 100, 2)]
    const before = volumeSignal([TOUCH], sourcesOf(), 'S', TASK, history)
    const after = volumeSignal([TOUCH], sourcesOf(), 'S', TASK, [...history, closed(204, 10_000, 200, 3)])

    expect(before.fromHistory?.size).toBe('S')
    expect(historyLines(before)).toEqual([])
    expect(after.fromHistory?.size).toBe('M')
    expect(historyLines(after)).toHaveLength(1)
  })

  it('history too short to measure, or records written before the cost was recorded, size nothing', () => {
    const old: PastCard = { card: 1, estimate: { reading: CARD_TOKENS }, readBeforeEdit: { value: null }, rounds: { value: 4 } }
    const few = Array.from({ length: HISTORY_MINIMUM - 1 }, (_, index) => closed(300 + index, CARD_TOKENS, 300, 4))

    expect(sizeFromHistory(CARD_TOKENS, [...few, old])).toBeNull()
  })

  it('a past card with no estimate is matched by the reading it measured before its first edit', () => {
    const measuredOnly = (card: number): PastCard => ({ ...closed(card, 0, 10, 1), estimate: { reading: null }, readBeforeEdit: { value: CARD_TOKENS } })
    const history = [measuredOnly(401), measuredOnly(402), measuredOnly(403), closed(404, 100, 200, 3)]

    expect(sizeFromHistory(CARD_TOKENS, history)).toEqual({ size: 'XS', cards: [401, 402, 403, 404], minutes: 10, rounds: 1 })
  })

  it('among past cards equally close in reading, the most recent ones are the similar ones', () => {
    const large = [1, 2, 3].map(card => closed(card, CARD_TOKENS, 150, 2))
    const small = [4, 5, 6, 7].map(card => closed(card, CARD_TOKENS, 5, 1))

    expect(sizeFromHistory(CARD_TOKENS, [...large, ...small])).toEqual({ size: 'XS', cards: [3, 4, 5, 6, 7], minutes: 5, rounds: 1 })
  })

  it('only the closest past cards size a card: distant ones beyond the neighbours drop out', () => {
    const near = [closed(11, 10_000, 5, 1), closed(12, 10_100, 5, 1), closed(13, 9_900, 5, 1), closed(14, 10_050, 150, 2), closed(15, 9_950, 150, 2)]
    const far = [21, 22, 23, 24].map(card => closed(card, 100, 150, 2))
    const sized = sizeFromHistory(CARD_TOKENS, [...far, ...near])

    expect(near).toHaveLength(HISTORY_NEIGHBOURS)
    expect(sized).toEqual({ size: 'XS', cards: [11, 12, 13, 14, 15], minutes: 5, rounds: 1 })
  })

  it('intake sizes a card from the calibration records the close node left on the bus, and writes the history line into its body', () => {
    const root = mkdtempSync(path.join(tmpdir(), 'size-from-history-'))
    roots.push(root)
    const repo = path.join(root, 'repo')
    for (const [file, text] of [[EDDIES_FILE, EDDIES], [TOUCH, 'x'.repeat(CARD_TOKENS * CHARACTERS_PER_TOKEN)]] as const) {
      mkdirSync(path.dirname(path.join(repo, file)), { recursive: true })
      writeFileSync(path.join(repo, file), text)
    }
    const draft = path.join(root, 'draft.json')
    writeFileSync(draft, JSON.stringify({ choices: [], choicesChecked: 'the drafted paths were read', cards: [{ name: 'sized-card', kind: 'implement', milestone: 'runner', size: 'S', contour: 'cheap', decision: 'owner', who: 'shift', touches: [TOUCH], task: TASK, witnesses: ['`pnpm run quality` is green'] }] }))
    const db = openBus(path.join(root, 'bus.db'))
    const close = (card: number, calibration: unknown): void => {
      appendEvent(db, { ts: new Date().toISOString(), type: CARD_CLOSED, actor: 'worker:close:c', cardId: card, pr: null, head: null, dedupeKey: `${CARD_CLOSED}:${card}`, payload: { verification: 'run', ...(calibration === undefined ? {} : { calibration }) }, legacy: false })
    }
    close(500, undefined)
    for (const card of [501, 502, 503])
      close(card, closed(card, CARD_TOKENS, 90, 2))
    const history = busCardHistory(db)
    const sized = (cardHistory?: () => readonly PastCard[]): string => {
      const result = runIntake({ draft, taken: '-', parking: path.join(root, 'parking'), dir: repo, dryRun: true, autoConfirm: false, readStdin: () => '12', ...(cardHistory === undefined ? {} : { cardHistory }) })
      return result.status === 'dryRun' ? result.cards[0]!.text : result.status
    }

    try {
      expect(history.map(past => past.card)).toEqual([501, 502, 503])
      expect(sized(() => busCardHistory(db))).toContain(`${HISTORY_PREFIX}size M, not S — the 3 closed cards closest to this one in reading (#501, #502, #503) took a median of 90 minutes and 2 rounds`)
      expect(sized()).not.toContain(HISTORY_PREFIX)
    }
    finally {
      db.close()
    }
  })

  it('similarity is by the ratio of readings: a past card of twice the reading is closer than one of a tenth', () => {
    const twice = [31, 32, 33].map(card => closed(card, 2 * CARD_TOKENS, 150, 2))
    const tenth = [34, 35, 36].map(card => closed(card, CARD_TOKENS / 10, 5, 1))

    expect(sizeFromHistory(CARD_TOKENS, [...twice, ...tenth])).toMatchObject({ size: 'L', cards: [31, 32, 33, 35, 36] })
  })

  it('a card cut into slices keeps the history line in the body of every slice it parks', () => {
    const root = mkdtempSync(path.join(tmpdir(), 'size-from-history-slices-'))
    roots.push(root)
    const repo = path.join(root, 'repo')
    const touches = ['scripts/core/queue.ts', 'scripts/core/inbox.ts']
    mkdirSync(path.join(repo, 'scripts/core'), { recursive: true })
    writeFileSync(path.join(repo, 'scripts/core/queue.ts'), 'import { inboxOf } from \'./inbox.js\'\n')
    writeFileSync(path.join(repo, 'scripts/core/inbox.ts'), '')
    const draft = path.join(root, 'draft.json')
    writeFileSync(draft, JSON.stringify({ choices: [], choicesChecked: 'the drafted paths were read', cards: [{ name: 'cut-card', kind: 'implement', milestone: 'runner', size: 'S', contour: 'cheap', decision: 'owner', who: 'shift', touches, task: 'Cut the card.', witnesses: ['`pnpm run quality` is green'] }] }))
    const history = [601, 602, 603].map(card => closed(card, 10, 90, 2))
    const intakeOf = (confirm?: string) => runIntake({ draft, taken: '-', parking: path.join(root, 'parking'), dir: repo, dryRun: false, autoConfirm: false, readStdin: () => '12', events: () => {}, cardHistory: () => history, ...(confirm === undefined ? {} : { confirm }) })
    const held = intakeOf()
    expect(held.status).toBe('awaiting')
    const written = intakeOf(held.status === 'awaiting' ? held.token : '')

    expect(written.status).toBe('written')
    const texts = written.status === 'written' ? written.cards.map(card => card.text) : []
    expect(texts).toHaveLength(2)
    for (const text of texts)
      expect(text).toContain(`${HISTORY_PREFIX}size M, not S — the 3 closed cards closest to this one in reading (#601, #602, #603)`)
  })

  it('the intake command wired to the bus sizes a card from the calibration records on the bus', async () => {
    const root = mkdtempSync(path.join(tmpdir(), 'size-from-history-entry-'))
    roots.push(root)
    const repo = path.join(root, 'repo')
    for (const [file, text] of [[EDDIES_FILE, EDDIES], [TOUCH, 'x'.repeat(CARD_TOKENS * CHARACTERS_PER_TOKEN)]] as const) {
      mkdirSync(path.dirname(path.join(repo, file)), { recursive: true })
      writeFileSync(path.join(repo, file), text)
    }
    const draft = path.join(root, 'draft.json')
    writeFileSync(draft, JSON.stringify({ choices: [], choicesChecked: 'the drafted paths were read', cards: [{ name: 'sized-card', kind: 'implement', milestone: 'runner', size: 'S', contour: 'cheap', decision: 'owner', who: 'shift', touches: [TOUCH], task: TASK, witnesses: ['`pnpm run quality` is green'] }] }))
    const taken = path.join(root, 'taken.txt')
    writeFileSync(taken, '12')
    const db = openBus(path.join(root, 'bus.db'))
    for (const card of [701, 702, 703])
      appendEvent(db, { ts: new Date().toISOString(), type: CARD_CLOSED, actor: 'worker:close:c', cardId: card, pr: null, head: null, dedupeKey: `${CARD_CLOSED}:${card}`, payload: { verification: 'run', calibration: closed(card, CARD_TOKENS, 90, 2) }, legacy: false })
    const written: string[] = []
    vi.spyOn(process.stdout, 'write').mockImplementation((chunk: string | Uint8Array) => {
      written.push(String(chunk))
      return true
    })
    const previousExit = process.exitCode
    try {
      await runCommand(createMain(() => BOARD_BUS, busIntakePorts(db)), { rawArgs: ['intake', '--plain', '--dir', repo, '--parking', path.join(root, 'parking'), '--dry-run', '--draft', draft, '--taken', taken] })
    }
    finally {
      process.exitCode = previousExit
      db.close()
    }

    expect(written.join('')).toContain(`${HISTORY_PREFIX}size M, not S — the 3 closed cards closest to this one in reading (#701, #702, #703) took a median of 90 minutes and 2 rounds`)
  })
})
