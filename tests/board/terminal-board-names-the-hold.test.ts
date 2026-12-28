import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, describe, expect, it } from 'vitest'
import { CARD_ADMITTED, CARD_HELD, CARD_RELEASED } from '../../scripts/core/events/events.js'
import { Rejection } from '../../scripts/core/events/stored-event.js'
import * as intake from '../../scripts/intake/bus-intake.js'
import { BOARD_BUS, printBoardOnTheFake } from '../../scripts/tests/bus/board-on-fake.js'
import { busOnFakeStore, intakeOnFakeStore } from '../../scripts/tests/bus/bus-fake.js'
import { BUS_CONTRACT, cardBusOnTheFake, projectionsOnTheFake } from '../../scripts/tests/bus/merge-bench.js'
import { textSha } from '../../src/card/text-sha.js'
import { busReaderAt } from '../../src/commands/board/bus.js'
import { printBoard, readBoard } from '../../src/commands/board/index.js'
import { createUi } from '../../src/ui/console.js'
import { resolveTheme } from '../../src/ui/theme.js'

const { appendEvent, openBus, reduce } = busOnFakeStore(DatabaseSync, Rejection)
const { busCardEvents } = intakeOnFakeStore(Rejection, { intake, contract: BUS_CONTRACT, cardsOf: cardBusOnTheFake })

const TS = '2026-12-22T10:00:00.000Z'
const NOW = new Date(TS)
const CARD = 3101
const REASON = 'D-1158 keeps it for 0.52'
const HELD_LINE = `held: ${REASON}`
const roots: string[] = []

afterEach(() => {
  for (const root of roots.splice(0))
    rmSync(root, { recursive: true, force: true })
})

function rowOf(lines: readonly string[]): string {
  const row = lines.slice(lines.indexOf('Backlog')).find(line => line.includes(`#${CARD} `))
  if (row === undefined)
    throw new Error(`no backlog row for #${CARD} in:\n${lines.join('\n')}`)
  return row
}

class HeldCardBus {
  readonly root = mkdtempSync(path.join(tmpdir(), 'terminal-hold-'))
  readonly file = path.join(this.root, 'bus.db')
  private readonly db: DatabaseSync
  private seq = 0

  constructor() {
    roots.push(this.root)
    this.db = openBus(this.file)
    const text = `card: #${CARD} card-${CARD} [implement/netwatch/S/cheap/auto] · depends — · blocks —\nbranch: feat/card-${CARD}\ntouches: scripts/a.ts\ncontinue: stop\nwho: shift\n\nDo the thing.\n`
    busCardEvents(this.db, 's1')({ type: CARD_ADMITTED, cardId: CARD, ts: TS, dedupeKey: `admit-${CARD}`, payload: { card: text.split('\n')[0]!.slice('card: '.length), depends: [], decision: 'auto', contour: 'cheap', text, textSha: textSha(text) } })
    reduce(this.db, 'pending', projectionsOnTheFake())
  }

  append(type: string, payload: Record<string, unknown>): this {
    this.seq += 1
    appendEvent(this.db, { ts: TS, type, actor: 'owner', cardId: CARD, pr: null, head: null, dedupeKey: `${type}:${CARD}:${this.seq}`, payload, legacy: false })
    reduce(this.db, 'pending', projectionsOnTheFake())
    return this
  }

  constructBoardRow(): string {
    const lines: string[] = []
    const ui = createUi(resolveTheme({ plain: true }), text => lines.push(text.trimEnd()))
    printBoard(ui, readBoard(this.root, BOARD_BUS, { all: false, staleHours: 4, prs: undefined, readStdin: () => '', now: NOW, bus: busReaderAt(this.file, () => NOW) }))
    return rowOf(lines)
  }

  pnpmBoardRow(): string {
    let text = ''
    expect(printBoardOnTheFake(this.file, NOW, (written) => {
      text += written
    }, path.join(this.root, 'handoff.md'), 'text')).toBe(0)
    return rowOf(text.split('\n'))
  }
}

describe('the terminal board and the hold of a card', () => {
  it('construct board names the reason of an owner hold on a held card', () => {
    const bus = new HeldCardBus().append(CARD_HELD, { request: 1, reason: REASON })

    expect(bus.constructBoardRow()).toContain(HELD_LINE)
    expect(bus.constructBoardRow()).toBe(bus.pnpmBoardRow())
  })

  it('construct board drops the held line once the hold is released', () => {
    const bus = new HeldCardBus().append(CARD_HELD, { request: 1, reason: REASON })
    expect(bus.constructBoardRow()).toContain(HELD_LINE)

    bus.append(CARD_RELEASED, { request: 2 })
    expect(bus.constructBoardRow()).not.toContain('held:')
    expect(bus.constructBoardRow()).toBe(bus.pnpmBoardRow())
  })

  it('construct board leaves the hold of a window takeover unprinted, as pnpm board does', () => {
    const bus = new HeldCardBus().append(CARD_HELD, { request: 1, reason: 'the window fixes it', takeover: true })

    expect(bus.constructBoardRow()).not.toContain('held:')
    expect(bus.constructBoardRow()).toBe(bus.pnpmBoardRow())
  })
})
