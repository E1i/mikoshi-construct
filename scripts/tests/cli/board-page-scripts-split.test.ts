import { readdirSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { renderShell } from '../../cli/board-page.js'
import { PAGE_SCRIPT_FILES, PAGE_SCRIPTS } from '../../cli/board-page/page-scripts.js'

const PAGE_DIR = path.resolve(import.meta.dirname, '../../cli/board-page')
const MOST_LINES = 700
const SCRIPTS_OF_THE_FOLDER = readdirSync(PAGE_DIR).filter(name => name.endsWith('.js')).sort()

function text(name: string): string {
  return readFileSync(path.join(PAGE_DIR, name), 'utf8')
}

describe('the script of the board page is split by duty', () => {
  it('every script of the board page has at most 700 lines', () => {
    expect(SCRIPTS_OF_THE_FOLDER).toEqual(['blind-spots-view.js', 'patch.js', 'process-state.js', 'round-clock.js', 'script.js', 'table-view.js'])
    const long = SCRIPTS_OF_THE_FOLDER.map(name => [name, text(name).trimEnd().split('\n').length] as const).filter(([, lines]) => lines > MOST_LINES)
    expect(long).toEqual([])
  })

  it('the page holds every script of its folder once and the patching before its first use', () => {
    expect(PAGE_SCRIPT_FILES.map(file => path.basename(file)).sort()).toEqual(SCRIPTS_OF_THE_FOLDER)
    const page = renderShell('0.0.0', null)
    expect(page.split(PAGE_SCRIPTS)).toHaveLength(2)
    for (const name of SCRIPTS_OF_THE_FOLDER)
      expect(page.split(text(name)), name).toHaveLength(2)
    const given = page.indexOf('window.BOARD_PATCH = patch')
    expect(given).toBeGreaterThan(-1)
    expect(page.indexOf('const patch = window.BOARD_PATCH')).toBeGreaterThan(given)
    expect(page.indexOf(text('process-state.js'))).toBeLessThan(page.indexOf(text('script.js')))
    expect(page.indexOf(text('table-view.js'))).toBeLessThan(page.indexOf(text('script.js')))
    expect(page.indexOf(text('blind-spots-view.js'))).toBeLessThan(page.indexOf(text('script.js')))
    expect(page.indexOf('window.BOARD_NAMES = ')).toBeLessThan(page.indexOf(text('patch.js')))
  })
})
