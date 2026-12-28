import type { OwnerWait } from '../../../src/commands/board/index.js'
import type { BoardFormat } from '../../cli/board-page.js'
import type { Question } from '../../core/ports/question.js'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { runCommand } from 'citty'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createMain } from '../../../src/command-tree.js'
import { LORE, PLAIN_LORE } from '../../../src/ui/lore/index.js'
import { busDownText, renderBusDown } from '../../cli/board-page/bus-panel.js'
import { questionLines } from '../../cli/board-page/question-options.js'
import { escaped } from '../../cli/board-page/session-card.js'
import { Rejection } from '../../core/events/stored-event.js'
import { BUS_DB_VARIABLE } from '../../core/layout/bus-path.js'
import { cardDecisionCommand } from '../../policy/shards.js'
import { BOARD_BUS, printBoardOnTheFake } from '../bus/board-on-fake.js'
import { busOnFakeStore, openBusWaitOnFakeStore } from '../bus/bus-fake.js'
import { mergeBench, projectionsOnTheFake } from '../bus/merge-bench.js'

const { reduce } = busOnFakeStore(DatabaseSync, Rejection)
const openBusWait = openBusWaitOnFakeStore(Rejection)

const NOW = new Date('2026-12-24T09:00:00.000Z')
const CARD = 1900
const WAIT_TEXT = 'the card waits for a word'
const QUESTION: Question = {
  contract: 1,
  id: 'launch-7:1',
  kind: 'outside-touches',
  card: CARD,
  text: 'May the card edit <the tail>?',
  paths: ['src/board/tail.ts'],
  options: [{ label: 'widen', effect: 'the card edits the file' }, { label: 'cut', effect: 'the edit moves to its own card' }],
  recommended: 2,
  why: 'The tail has another owner.',
  decision: null,
}
const LINES = [
  `Q1 #${CARD} asks: May the card edit <the tail>?`,
  '  1. widen — the card edits the file · construct-answer Q1 1',
  '  2. cut — the edit moves to its own card · construct-answer Q1 2',
  '  recommended: 2 — The tail has another owner.',
  '  who decides: the window',
]
const closers: (() => void)[] = []

afterEach(() => {
  vi.unstubAllEnvs()
  vi.restoreAllMocks()
  closers.splice(0).forEach(close => close())
})

function busWith(question?: Question): { busPath: string, handoff: string } {
  const root = mkdtempSync(path.join(tmpdir(), 'board-question-'))
  closers.push(() => rmSync(root, { recursive: true, force: true }))
  const handoff = path.join(root, 'handoff.md')
  writeFileSync(handoff, '')
  const bench = mergeBench()
  closers.push(() => bench.close())
  openBusWait(bench.db, [], NOW.toISOString(), 'policy', { need: 'decision', text: WAIT_TEXT, card: CARD, command: cardDecisionCommand(CARD), lift: { on: ['decision', 'amend'] }, ...(question === undefined ? {} : { question }) })
  reduce(bench.db, 'pending', projectionsOnTheFake())
  return { busPath: bench.busPath, handoff }
}

function boardWith(question?: Question): (format: BoardFormat) => string {
  const { busPath, handoff } = busWith(question)
  return (format) => {
    const printed: string[] = []
    expect(printBoardOnTheFake(busPath, NOW, text => printed.push(text), handoff, format)).toBe(0)
    return printed.join('')
  }
}

async function constructBoard(question?: Question): Promise<string> {
  const { busPath, handoff } = busWith(question)
  vi.stubEnv(BUS_DB_VARIABLE, busPath)
  const printed: string[] = []
  vi.spyOn(process.stdout, 'write').mockImplementation((text) => {
    printed.push(String(text))
    return true
  })
  await runCommand(createMain(() => BOARD_BUS, { questionLines }), { rawArgs: ['board', '--all', '--plain', '--dir', path.dirname(handoff)] })
  vi.mocked(process.stdout.write).mockRestore()
  return printed.join('')
}

function waitWith(question?: unknown): OwnerWait {
  return { id: 'Q1', need: 'decision', text: WAIT_TEXT, command: null, card: CARD, pr: null, since: NOW.toISOString(), lifter: 'owner', decision: null, ...(question === undefined ? {} : { question }) }
}

function waitsIn(json: string): unknown[] {
  return (JSON.parse(json) as { waits: unknown[] }).waits
}

describe('the board shows the options of a question', () => {
  it('a wait with a question shows each option with its number and the command that gives it', () => {
    const printed = boardWith(QUESTION)('text')
    expect(printed).toContain(LINES.join('\n'))
    expect(printed).not.toContain('construct-answer Q1 <option> [comment]')
  })

  it('the page and the terminal board print the same options', () => {
    const board = boardWith(QUESTION)
    expect(board('text')).toContain(LINES.join('\n'))
    const page = board('html')
    expect(page).toContain(LINES.map(escaped).join('<br>'))
    expect(page).not.toContain('<the tail>')
  })

  it('construct board prints the same options as pnpm board', async () => {
    const printed = await constructBoard(QUESTION)
    expect(printed).toContain(LINES.join('\n'))
    expect(printed).not.toContain('construct-answer Q1 <option> [comment]')
  })

  it('construct board shows a wait without a question with its text and the option command', async () => {
    const printed = await constructBoard()
    expect(printed).toContain(`Q1 decision #${CARD} (${WAIT_TEXT} · owner runs: construct-answer Q1 <option> [comment])`)
    expect(printed).not.toContain('who decides')
  })

  it('the json carries the question as it is stored, beside the fields it had', () => {
    const [asked] = waitsIn(boardWith(QUESTION)('json')) as OwnerWait[]
    const [silent] = waitsIn(boardWith()('json')) as OwnerWait[]
    expect(asked).toEqual({ ...silent, question: QUESTION })
    expect(silent).not.toHaveProperty('question')
  })

  it('a wait without a question is shown with its text and the option command', () => {
    const board = boardWith()
    const shown = `${WAIT_TEXT} · owner runs: construct-answer Q1 <option> [comment]`
    expect(board('text')).toContain(`Q1 decision #${CARD} (${shown})`)
    expect(board('html')).toContain(escaped(`Q1 #${CARD} — ${shown}`))
    expect(questionLines(waitWith(), PLAIN_LORE)).toBeNull()
  })

  it('the owner decides an owner kind and an R1 path, the window the rest', () => {
    const decider = (change: Partial<Question>): string | undefined => questionLines(waitWith({ ...QUESTION, ...change }), PLAIN_LORE)?.at(-1)
    expect(decider({})).toBe('  who decides: the window')
    expect(decider({ kind: 'owner-path' })).toBe('  who decides: the owner')
    expect(decider({ paths: ['.github/workflows/release.yml'] })).toBe('  who decides: the owner')
  })

  it('a stored question the contract refuses keeps the text of the wait and names the reason', () => {
    const lines = questionLines(waitWith({ ...QUESTION, recommended: 9 }), PLAIN_LORE)
    expect(lines).toHaveLength(1)
    expect(lines![0]).toContain(`Q1 #${CARD} — ${WAIT_TEXT} · its question cannot be read, so no answer is taken: `)
    expect(lines![0]).toContain('question.recommended')
  })

  it('the stopped-bus board shows the options of the last snapshot', () => {
    const down = { at: NOW.toISOString(), stoppedAt: null, error: 'gone', handoffStatus: null, snapshot: { written: NOW.toISOString(), tickMs: null, pulse: null, waits: [waitWith(QUESTION)] } }
    expect(busDownText(down)).toContain(LINES.join('\n'))
    expect(renderBusDown(down)).toContain(LINES.map(escaped).join('<br>'))
  })

  it('the lore words carry the same numbers and commands', () => {
    const lines = questionLines(waitWith(QUESTION), LORE)!
    expect(lines).toHaveLength(LINES.length)
    for (const number of [1, 2])
      expect(lines[number]).toContain(`construct-answer Q1 ${number}`)
  })
})
