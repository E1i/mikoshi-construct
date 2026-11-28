import { spawn } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import path from 'node:path'
import process from 'node:process'
import { DatabaseSync } from 'node:sqlite'
import { pathToFileURL } from 'node:url'
import { afterAll, describe, expect, it } from 'vitest'
import { writeBus } from '../../../tests/board/bus-fixture.js'
import { BOARD_DATA_FILE, boardProjection, DISK_FILES } from '../../cli/board-page.js'
import { dialogFileOf } from '../../cli/board-page/sections.js'
import { BOARD_FILE } from '../../window/board.js'

const LAB = path.resolve(import.meta.dirname, '../../construct/browser-lab.mjs')
const LAB_CACHE = path.join(homedir(), '.construct', 'browser-lab', 'npm-cache')
const LAB_RUNS = process.env.BROWSER_LAB === '1' || (existsSync(LAB_CACHE) && process.env.SANDBOX_RUNTIME === undefined)
const LAB_RUN_MS = 90_000
const NOW = new Date()
const TICK_MS = 10_000
const CARD = 5200
const DRILL_DOWN_ONLY = 'a line only the drill-down of this card shows'
const LAST_ROW_FROM_THE_END = 'Shift+Tab Shift+Tab Shift+Tab Enter'
const SETTLE_MS = '2000'
const roots: string[] = []

afterAll(() => {
  for (const root of roots.splice(0))
    rmSync(root, { recursive: true, force: true })
})

interface LabRun { status: number | null, json: { errors?: string[], text?: string }, stderr: string }

async function lab(...argv: string[]): Promise<LabRun> {
  const child = spawn(process.execPath, [LAB, ...argv], { timeout: LAB_RUN_MS - 5000 })
  child.stdout.setEncoding('utf8')
  child.stderr.setEncoding('utf8')
  let [stdout, stderr] = ['', '']
  child.stdout.on('data', (chunk: string) => {
    stdout += chunk
  })
  child.stderr.on('data', (chunk: string) => {
    stderr += chunk
  })
  const status = await new Promise<number | null>(resolve => child.once('close', resolve))
  return { status, json: stdout.trim() === '' ? {} : JSON.parse(stdout) as LabRun['json'], stderr }
}

function projectedBoard(): string {
  const root = mkdtempSync(path.join(tmpdir(), 'board-dialog-file-url-'))
  roots.push(root)
  const busPath = path.join(root, 'bus.db')
  const text = [`card: #${CARD} file-url [implement/construct/S/cheap/auto] · depends — · blocks —`, `branch: feat/${CARD}`, `touches: scripts/${CARD}/**`, 'who: shift', '', DRILL_DOWN_ONLY].join('\n')
  writeBus(busPath, { cards: [{ id: CARD, state: 'queued', lane: 'lane-1', line: `#${CARD} file-url`, since: new Date(NOW.getTime() - 60_000).toISOString(), text }] })
  const db = new DatabaseSync(busPath)
  db.exec('ALTER TABLE card_bodies ADD COLUMN admission_event_id INTEGER; ALTER TABLE card_bodies ADD COLUMN text_sha TEXT NOT NULL DEFAULT \'\'')
  db.close()
  const handoff = path.join(root, 'miko.md')
  writeFileSync(handoff, `current card: #${CARD}\n`)
  const read = new DatabaseSync(busPath, { readOnly: true })
  try {
    boardProjection(read, busPath, TICK_MS, DISK_FILES, handoff).project(NOW)
  }
  finally {
    read.close()
  }
  return root
}

describe.runIf(LAB_RUNS)('the drill-down of a board opened from file://', () => {
  it('opens a card\'s drill-down in a real Chrome and shows its content from the injected dialog script, with no blocked request in the console', async () => {
    const dir = projectedBoard()
    expect(readFileSync(path.join(dir, BOARD_DATA_FILE), 'utf8')).not.toContain(DRILL_DOWN_ONLY)
    expect(readFileSync(dialogFileOf(dir, `card-${CARD}`), 'utf8')).toContain(DRILL_DOWN_ONLY)
    const url = pathToFileURL(path.join(dir, BOARD_FILE)).href
    const profile = path.join(dir, 'profile')

    const opened = await lab('page', url, '--profile', profile, '--wait', `tr[data-card="${CARD}"]`, '--press', LAST_ROW_FROM_THE_END, '--for', SETTLE_MS)
    expect(opened.stderr).toBe('')
    expect(opened.status).toBe(0)
    expect(opened.json.errors).toEqual([])

    const restored = await lab('page', url, '--profile', profile, '--wait', `#drill-content:has-text("${DRILL_DOWN_ONLY}")`, '--for', SETTLE_MS)
    expect(restored.stderr).toBe('')
    expect(restored.status).toBe(0)
    expect(restored.json.errors).toEqual([])
  }, 2 * LAB_RUN_MS)
})
