import type { Survivor } from '../../scripts/core/repositories/mutation-repository.js'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, describe, expect, it } from 'vitest'
import { CLOSED_CARD, DROPPED_CARD, MERGED_CARD } from '../../scripts/core/card/card-automaton.js'
import { Rejection } from '../../scripts/core/events/stored-event.js'
import { mutationIdOf } from '../../scripts/core/quality/mutation-record.js'
import { mutationRowsOf } from '../../scripts/core/quality/mutation-rows.js'
import { mutationRepositoryOf } from '../../scripts/core/repositories/mutation-repository.js'
import { FILLER_ACTOR, FILLER_SOURCE, fillerAdmission, fillerCardText } from '../../scripts/nodes/launch/filler-card.js'
import { BOARD_PAGE_BUS } from '../../scripts/tests/bus/board-on-fake.js'
import { busOnFakeStore } from '../../scripts/tests/bus/bus-fake.js'
import { INTAKE_ON_THE_FAKE } from '../../scripts/tests/bus/intake-on-fake.js'
import { projectionsOnTheFake } from '../../scripts/tests/bus/merge-bench.js'
import { textSha } from '../../src/card/text-sha.js'
import { busReaderAt } from '../../src/commands/board/bus.js'
import { ENDED_PACK_STATES, FILLER_CARD_SOURCE, fillerAt } from '../../src/commands/board/filler.js'
import { printBoard, readBoard } from '../../src/commands/board/index.js'
import { createUi } from '../../src/ui/console.js'
import { resolveTheme } from '../../src/ui/theme.js'

const { appendEvent, openBus, reduce } = busOnFakeStore(DatabaseSync, Rejection)
const { board: BOARD_BUS } = BOARD_PAGE_BUS

const NOW = new Date('2026-12-26T12:00:00.000Z')
const LONG_AGO = '2026-12-01T12:00:00.000Z'
const A_WEEK_AGO_TO_THE_MS = '2026-12-19T12:00:00.000Z'
const IN_THE_WEEK = '2026-12-24T12:00:00.000Z'
const ACTOR = 'worker:merge:s1'
const PACK = 3301

const roots: string[] = []

afterEach(() => {
  for (const root of roots.splice(0))
    rmSync(root, { recursive: true, force: true })
})

function survivor(at: number): Survivor {
  return { file: `src/m${at}.ts`, line: at, operator: 'op', source: `a${at}`, replacement: `b${at}`, card: 3000 + at, pr: 2000 + at, release: null, module: 'node-merge' }
}

function busBench(): { db: DatabaseSync, file: string, mutations: ReturnType<typeof mutationRepositoryOf>, id: (at: number) => string, head: () => string, admitPack: (asWritten?: (text: string) => string) => void } {
  const dir = mkdtempSync(path.join(tmpdir(), 'construct-board-filler-'))
  roots.push(dir)
  const file = path.join(dir, 'bus.db')
  const db = openBus(file)
  let heads = 0
  return {
    db,
    file,
    mutations: mutationRepositoryOf(db, { appendEvent, rows: mutationRowsOf }),
    id: at => mutationIdOf(survivor(at)),
    head: () => (heads += 1).toString(16).padStart(40, '0'),
    admitPack: (asWritten = text => text) => {
      const text = asWritten(fillerCardText(PACK, 'node-merge', [{ edit: { id: 'a'.repeat(64), file: 'src/m1.ts', operator: 'op', source: 'a1', replacement: 'b1' }, find: 'a1', replacement: 'b1' }]))
      INTAKE_ON_THE_FAKE.repositoryOf(db).appendCard(FILLER_ACTOR, fillerAdmission(PACK, text, null, NOW, textSha))
    },
  }
}

function boardLines(file: string): string[] {
  const lines: string[] = []
  const ui = createUi(resolveTheme({ plain: true }), text => lines.push(text.replace(/\n$/, '')))
  printBoard(ui, readBoard(path.dirname(file), BOARD_BUS, { all: false, staleHours: 4, prs: undefined, readStdin: () => '', now: NOW, bus: busReaderAt(file, () => NOW) }))
  return lines.filter(line => line.startsWith('filler'))
}

describe('the board filler line', () => {
  it('the filler line names the pack in work and the open records now and a week ago', () => {
    const { db, file, mutations, id, head, admitPack } = busBench()
    mutations.survived(LONG_AGO, ACTOR, head(), survivor(1))
    mutations.survived(LONG_AGO, ACTOR, head(), survivor(2))
    mutations.survived(A_WEEK_AGO_TO_THE_MS, ACTOR, head(), survivor(3))
    mutations.unchecked(LONG_AGO, ACTOR, head(), { ...survivor(4), reason: 'out of time' })
    mutations.killed(IN_THE_WEEK, ACTOR, head(), id(1))
    mutations.gone(IN_THE_WEEK, ACTOR, head(), id(2))
    mutations.survived(IN_THE_WEEK, ACTOR, head(), survivor(5))
    admitPack()
    reduce(db, 'pending', projectionsOnTheFake())

    expect(fillerAt(file, NOW, BOARD_BUS)).toEqual({ pack: { card: PACK, module: 'node-merge' }, open: 2, openAWeekAgo: 3, opened: 1, closed: 2 })
    expect(boardLines(file)).toEqual([`filler · #${PACK} · node-merge · surviving mutations open 2, a week ago 3 · this week opened 1, closed 2`])
  })

  it('names the module of a pack that creates its test alone, as before the edits files', () => {
    const { db, file, admitPack } = busBench()
    admitPack(text => text.replace(/^(creates: \S+), .+$/m, '$1'))
    reduce(db, 'pending', projectionsOnTheFake())

    expect(fillerAt(file, NOW, BOARD_BUS)?.pack).toEqual({ card: PACK, module: 'node-merge' })
  })

  it('names no pack once the last one ended, and prints no line on a bus that never saw a mutation', () => {
    const { db, file, mutations, head, admitPack } = busBench()
    expect(boardLines(file)).toEqual([])
    mutations.survived(LONG_AGO, ACTOR, head(), survivor(1))
    admitPack()
    reduce(db, 'pending', projectionsOnTheFake())
    for (const state of ENDED_PACK_STATES) {
      db.prepare('UPDATE cards SET state = ? WHERE card_id = ?').run(state, PACK)
      expect(boardLines(file)).toEqual(['filler · none · surviving mutations open 1, a week ago 1 · this week opened 0, closed 0'])
    }
  })

  it('counts open records as the fold of the bus does, in the order of the runs', () => {
    const { db, file, mutations, id, head } = busBench()
    const steps = [
      () => mutations.survived(LONG_AGO, ACTOR, head(), survivor(1), 5),
      () => mutations.killed(LONG_AGO, ACTOR, head(), id(1)),
      () => mutations.killed(IN_THE_WEEK, ACTOR, head(), id(1), 5),
      () => mutations.survived(IN_THE_WEEK, ACTOR, head(), survivor(1), 4),
      () => mutations.survived(IN_THE_WEEK, ACTOR, head(), survivor(1), 6),
      () => mutations.unchecked(IN_THE_WEEK, ACTOR, head(), { ...survivor(1), reason: 'out of time' }, 7),
      () => mutations.gone(IN_THE_WEEK, ACTOR, head(), id(9), 7),
      () => mutations.unchecked(IN_THE_WEEK, ACTOR, head(), { ...survivor(2), reason: 'out of time' }, 7),
      () => mutations.survived(IN_THE_WEEK, ACTOR, head(), survivor(2), 7),
      () => mutations.gone(IN_THE_WEEK, ACTOR, head(), id(1), 8),
    ]
    const counted = steps.map((step) => {
      expect(step()).toBe(true)
      reduce(db, 'pending', projectionsOnTheFake())
      return { board: fillerAt(file, NOW, BOARD_BUS)?.open, fold: mutations.openRecords().length }
    })
    expect(counted.map(({ board }) => board)).toEqual(counted.map(({ fold }) => fold))
    expect(counted.map(({ fold }) => fold)).toEqual([1, 1, 0, 0, 1, 1, 1, 1, 2, 1])
  })

  it('knows the pack by the source its writer records and the states the automaton ends a card in', () => {
    expect(FILLER_CARD_SOURCE).toBe(FILLER_SOURCE)
    expect([...ENDED_PACK_STATES].sort()).toEqual([CLOSED_CARD, DROPPED_CARD, MERGED_CARD].sort())
  })
})
