import { existsSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'

const ROOT = path.resolve(import.meta.dirname, '../../..')
const BOARD_PAGE = path.join(ROOT, 'scripts/cli/board-page.ts')
const CUT_INTO = ['constants.ts', 'bus-panel.ts', 'runs-html.ts', 'session-card.ts', 'timer.ts'].map(name => path.join(ROOT, 'scripts/cli/board-page', name))
const RATCHET = path.join(ROOT, 'contract/ratchet.json')
const LINE_FLOOR = 800
const PARTS = ['page-model.ts', 'page-panels.ts'].map(name => path.join(ROOT, 'scripts/cli/board-page', name))
const PAGE_CEILING = 600
const PART_CEILING = 400
const BOARD_PAGE_ROW = 'lines:scripts/cli/board-page.ts'

function lineCount(file: string): number {
  return readFileSync(file, 'utf8').split('\n').length
}

describe('the board page root holds its wiring, not its single-purpose pieces', () => {
  it('scripts/cli/board-page.ts is at most 800 lines', () => {
    expect(lineCount(BOARD_PAGE)).toBeLessThanOrEqual(LINE_FLOOR)
  })

  it('no file the cut moved pieces into passes 800 lines', () => {
    expect(CUT_INTO.filter(file => lineCount(file) > LINE_FLOOR)).toEqual([])
  })

  it('the ratchet carries no lines row for the board page', () => {
    expect(Object.keys(JSON.parse(readFileSync(RATCHET, 'utf8')) as Record<string, number>)).not.toContain(BOARD_PAGE_ROW)
  })

  it('the board page and its two parts stand well below the ceiling and no part imports the page', () => {
    expect(lineCount(BOARD_PAGE)).toBeLessThanOrEqual(PAGE_CEILING)
    expect(PARTS.filter(file => !existsSync(file))).toEqual([])
    expect(PARTS.filter(file => lineCount(file) > PART_CEILING)).toEqual([])
    expect(PARTS.filter(file => readFileSync(file, 'utf8').includes('/board-page.js'))).toEqual([])
  })
})
