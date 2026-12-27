import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { BOARD_PAGE_BUS } from '../../scripts/tests/bus/board-on-fake.js'
import { busReaderAt } from '../../src/commands/board/bus.js'
import { mutationsRunAt } from '../../src/commands/board/filler.js'
import { boardJson, printBoard, readBoard } from '../../src/commands/board/index.js'
import { ATTACH_RECORD_FILE, MANIFEST_FILE } from '../../src/manifest.js'
import { createUi } from '../../src/ui/console.js'
import { LORE, PLAIN_LORE } from '../../src/ui/lore/index.js'
import { resolveTheme } from '../../src/ui/theme.js'
import { writeBus } from './bus-fixture.js'

const { board: BOARD_BUS } = BOARD_PAGE_BUS
const NOW = new Date('2026-12-27T12:00:00.000Z')
const OFF = { mutations: { run: 'off', minutes: 15 } }
const CI = { mutations: { run: 'ci', minutes: 15 } }
const roots: string[] = []

afterEach(() => roots.splice(0).forEach(root => rmSync(root, { recursive: true, force: true })))

function repository(records: Record<string, unknown> = {}): string {
  const dir = mkdtempSync(path.join(tmpdir(), 'construct-board-mutations-'))
  roots.push(dir)
  mkdirSync(path.join(dir, '.construct'))
  for (const [file, record] of Object.entries(records))
    writeFileSync(path.join(dir, file), typeof record === 'string' ? record : JSON.stringify(record))
  return dir
}

function readingOf(dir: string, withBus = false): ReturnType<typeof readBoard> {
  const bus = withBus ? busReaderAt(writeBus(path.join(dir, 'bus.db'), { cards: [] }), () => NOW) : undefined
  return readBoard(dir, BOARD_BUS, { all: false, staleHours: 4, prs: undefined, readStdin: () => '', now: NOW, bus })
}

function linesOf(dir: string, withBus: boolean): string[] {
  const lines: string[] = []
  printBoard(createUi(resolveTheme({ plain: true }), text => lines.push(text.replace(/\n$/, ''))), readingOf(dir, withBus))
  return lines
}

describe('the board where the mutations are off', () => {
  it('the terminal board says that the mutations are off', () => {
    for (const withBus of [true, false]) {
      const off = linesOf(repository({ [MANIFEST_FILE]: OFF }), withBus)
      expect(off.filter(line => line.includes('mutations are off'))).toEqual([PLAIN_LORE.boardMutationsOff])
      const ci = linesOf(repository({ [MANIFEST_FILE]: CI }), withBus)
      expect(ci).toEqual(off.filter(line => line !== PLAIN_LORE.boardMutationsOff))
    }
  })

  it('the setting is read from construct.json, else from the attach record, and is off with neither', () => {
    expect(mutationsRunAt(repository({ [MANIFEST_FILE]: CI, [ATTACH_RECORD_FILE]: OFF }))).toBe('ci')
    expect(mutationsRunAt(repository({ [MANIFEST_FILE]: OFF, [ATTACH_RECORD_FILE]: CI }))).toBe('off')
    expect(mutationsRunAt(repository({ [ATTACH_RECORD_FILE]: CI }))).toBe('ci')
    expect(mutationsRunAt(repository({ [MANIFEST_FILE]: {}, [ATTACH_RECORD_FILE]: CI }))).toBe('ci')
    expect(mutationsRunAt(repository({ [MANIFEST_FILE]: 'not json' }))).toBe('off')
    expect(mutationsRunAt(repository())).toBe('off')
  })

  it('the json of the board carries the setting', () => {
    expect(boardJson(readingOf(repository({ [MANIFEST_FILE]: OFF }))).mutations).toBe('off')
    expect(boardJson(readingOf(repository({ [MANIFEST_FILE]: CI }))).mutations).toBe('ci')
  })

  it('the words are the same in both modes and name both ways to turn the mutations on', () => {
    expect(LORE.boardMutationsOff).toBe(PLAIN_LORE.boardMutationsOff)
    expect(PLAIN_LORE.boardMutationsOff).toMatch(/^mutations are off .*construct\.json.*init --mutations ci.*detach.*attach --mutations ci$/)
  })
})
