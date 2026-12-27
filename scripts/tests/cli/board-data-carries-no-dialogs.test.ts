import type { BoardData } from '../../cli/board-page.js'
import { Buffer } from 'node:buffer'
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import vm from 'node:vm'
import { afterEach, describe, expect, it } from 'vitest'
import { writeBus } from '../../../tests/board/bus-fixture.js'
import { boardProjection, DISK_FILES } from '../../cli/board-page.js'
import { DIALOG_FILE_PREFIX, dialogFileOf } from '../../cli/board-page/sections.js'
import { boardMemory, boardOnTheFake } from '../bus/board-on-fake.js'

const NOW = new Date('2026-11-29T08:00:00.000Z')
const TICK_MS = 10_000
const MINUTE_MS = 60_000
const FIRST_CARD = 5000
const BACKLOG = 60
const BODY_LINES = 80
const DIALOG_TEMPLATE = /<template id=\\?"dialog-/
const roots: string[] = []

afterEach(() => {
  for (const root of roots.splice(0))
    rmSync(root, { recursive: true, force: true })
})

function minutesAgo(minutes: number): string {
  return new Date(NOW.getTime() - minutes * MINUTE_MS).toISOString()
}

function cardText(card: number): string {
  return [`card: #${card} backlog-${card} [implement/construct/S/cheap/auto] · depends — · blocks —`, `branch: feat/${card}`, `touches: scripts/${card}/**`, 'who: shift', '', ...Array.from({ length: BODY_LINES }, (_, line) => `Line ${line} of the brief of #${card}, which only its drill-down shows.`)].join('\n')
}

function projectedBoard(): { dir: string, cards: number[] } {
  const root = mkdtempSync(path.join(tmpdir(), 'board-data-no-dialogs-'))
  roots.push(root)
  const busPath = path.join(root, 'bus.db')
  const cards = Array.from({ length: BACKLOG }, (_, at) => FIRST_CARD + at)
  writeBus(busPath, {
    cards: cards.map((id, at) => ({ id, state: at % 2 === 0 ? 'queued' : 'running', lane: 'lane-1', line: `#${id} backlog-${id}`, since: minutesAgo(at + 1), text: cardText(id) })),
    decisions: [[901, `The drill-down of #${FIRST_CARD} is read on demand.`]],
  })
  const db = new DatabaseSync(busPath)
  db.exec('ALTER TABLE card_bodies ADD COLUMN admission_event_id INTEGER; ALTER TABLE card_bodies ADD COLUMN text_sha TEXT NOT NULL DEFAULT \'\'')
  db.close()
  const handoff = path.join(root, 'miko.md')
  writeFileSync(handoff, `current card: #${FIRST_CARD}\nnext task: #${FIRST_CARD + 1}\n`)
  const read = new DatabaseSync(busPath, { readOnly: true })
  try {
    boardProjection(boardOnTheFake(read), boardMemory(), busPath, TICK_MS, DISK_FILES, handoff).project(NOW)
  }
  finally {
    read.close()
  }
  return { dir: root, cards }
}

function boardOf(text: string): BoardData {
  const window: { BOARD?: BoardData } = {}
  vm.runInNewContext(text, { window })
  return window.BOARD!
}

function bytesOf(file: string): number {
  return Buffer.byteLength(readFileSync(file, 'utf8'))
}

describe('board-data.js carries no dialogs', () => {
  it('a projection of a board with backlog cards, a handoff and decisions writes a board-data.js that holds no <template id="dialog-…">', () => {
    const { dir, cards } = projectedBoard()
    const data = readFileSync(path.join(dir, 'board-data.js'), 'utf8')
    expect(data).not.toMatch(DIALOG_TEMPLATE)
    expect(data).not.toContain('which only its drill-down shows')
    const named = ['handoff', 'decisions', ...cards.map(card => `card-${card}`)]
    expect(Object.keys(boardOf(data).dialogs ?? {}).sort()).toEqual([...named].sort())
    const dialogBytes = readdirSync(dir).filter(name => name.startsWith(DIALOG_FILE_PREFIX)).reduce((sum, name) => sum + bytesOf(path.join(dir, name)), 0)
    expect(dialogBytes).toBeGreaterThan(bytesOf(path.join(dir, 'board-data.js')))
    expect(readFileSync(dialogFileOf(dir, `card-${FIRST_CARD}`), 'utf8')).toContain('which only its drill-down shows')
  })
})
