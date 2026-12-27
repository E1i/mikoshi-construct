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
import { boardMemory, boardOnTheFake } from '../bus/board-on-fake.js'

const LAB = path.resolve(import.meta.dirname, '../../construct/browser-lab.mjs')
const LAB_CACHE = path.join(homedir(), '.construct', 'browser-lab', 'npm-cache')
const LAB_RUNS = process.env.BROWSER_LAB === '1' || (existsSync(LAB_CACHE) && process.env.SANDBOX_RUNTIME === undefined)
const LAB_RUN_MS = 90_000
const NOW = new Date()
const TICK_MS = 10_000
const CARD = 5200
const DRILL_DOWN_ONLY = 'a line only the drill-down of this card shows'
const HANDOFF_PROSE = `Working on #${CARD}, linked from the handoff.`
const HANDOFF_BUTTON = 'button[data-open="handoff"]'
const CARD_LINK_IN_THE_HANDOFF = `#drill-content button.cid[data-open="card-${CARD}"]`
const FROM_CLOSE_TO_THE_CARD_LINK = 'Tab Enter'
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
  writeFileSync(handoff, `${HANDOFF_PROSE}\n`)
  const read = new DatabaseSync(busPath, { readOnly: true })
  try {
    boardProjection(boardOnTheFake(read), boardMemory(), busPath, TICK_MS, DISK_FILES, handoff).project(NOW)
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
    expect(readFileSync(dialogFileOf(dir, 'handoff'), 'utf8')).toContain(`class=\\"cid\\" data-open=\\"card-${CARD}\\"`)
    const url = pathToFileURL(path.join(dir, BOARD_FILE)).href
    const profile = path.join(dir, 'profile')

    const runs = [
      await lab('page', url, '--profile', profile, '--wait', HANDOFF_BUTTON, '--press', 'h', '--for', SETTLE_MS),
      await lab('page', url, '--profile', profile, '--wait', CARD_LINK_IN_THE_HANDOFF, '--press', FROM_CLOSE_TO_THE_CARD_LINK, '--for', SETTLE_MS),
      await lab('page', url, '--profile', profile, '--wait', `#drill-content:has-text("${DRILL_DOWN_ONLY}")`, '--for', SETTLE_MS),
    ]
    for (const run of runs) {
      expect(run.stderr).toBe('')
      expect(run.status).toBe(0)
      expect(run.json.errors).toEqual([])
    }
  }, 3 * LAB_RUN_MS)
})
