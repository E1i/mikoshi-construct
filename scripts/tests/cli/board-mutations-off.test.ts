import type { BoardPage } from '../../cli/board-page.js'
import type { BoardMutations } from '../../cli/board-page/bus-port.js'
import type { MutationRecord } from '../../core/quality/mutation-record.js'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import process from 'node:process'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { MANIFEST_FILE } from '../../../src/manifest.js'
import { PLAIN_LORE } from '../../../src/ui/lore/index.js'
import { blindSpotsSlot } from '../../cli/board-page/blind-spots.js'
import { Rejection } from '../../core/events/stored-event.js'
import { printBoardOnTheFake } from '../bus/board-on-fake.js'
import { busOnFakeStore } from '../bus/bus-fake.js'

const NONE_LINE = `<p class="gaps-none">${PLAIN_LORE.boardBlindSpots.none}</p>`
const OFF_LINE = `<p class="gaps-none">${PLAIN_LORE.boardMutationsOff}</p>`
const RECORD: MutationRecord = { contract: 2, file: 'src/api/a.ts', line: 3, operator: 'op', source: 'a', replacement: 'b', card: 7, pr: 70, release: null, module: 'api', state: 'open', reason: null }
const cleanups: (() => void)[] = []

afterEach(() => cleanups.splice(0).forEach(clean => clean()))

function slotOf(mutationsRun: BoardPage['mutationsRun'], open: MutationRecord[] = []): string {
  const mutations: BoardMutations = { openRecords: () => open, uncheckedRecords: () => [], closedCounts: () => [] }
  return blindSpotsSlot({ mutations, mutationsRun, facts: { cards: [] }, details: new Map() } as unknown as BoardPage)
}

function pageIn(run: 'ci' | 'off'): string {
  const root = mkdtempSync(path.join(tmpdir(), 'board-mutations-off-'))
  cleanups.push(() => rmSync(root, { recursive: true, force: true }))
  mkdirSync(path.join(root, 'bus'))
  writeFileSync(path.join(root, MANIFEST_FILE), JSON.stringify({ mutations: { run, minutes: 15 } }))
  const busPath = path.join(root, 'bus', 'bus.db')
  busOnFakeStore(DatabaseSync, Rejection).openBus(busPath).close()
  const cwd = vi.spyOn(process, 'cwd').mockReturnValue(root)
  const written: string[] = []
  try {
    expect(printBoardOnTheFake(busPath, new Date('2026-12-27T12:00:00.000Z'), text => written.push(text), path.join(root, 'handoff.md'), 'html')).toBe(0)
  }
  finally {
    cwd.mockRestore()
  }
  return written.join('')
}

describe('the tab Blind Spots where the mutations are off', () => {
  it('with the mutations off the tab says so and not that no gap is recorded', () => {
    expect(slotOf('off')).toBe(OFF_LINE)
    expect(slotOf('ci')).toBe(NONE_LINE)
  })

  it('records from an earlier time stay under the line', () => {
    expect(slotOf('ci', [RECORD])).toMatch(/^<table id="gaps-table">/)
    expect(slotOf('off', [RECORD])).toBe(`${OFF_LINE}${slotOf('ci', [RECORD])}`)
  })

  it('the page takes the setting from the repository the board runs in', () => {
    const [off, ci] = [pageIn('off'), pageIn('ci')]
    expect(off).toContain(OFF_LINE)
    expect(off).not.toContain(NONE_LINE)
    expect(ci).toContain(NONE_LINE)
    expect(ci).not.toContain(OFF_LINE)
  })
})
