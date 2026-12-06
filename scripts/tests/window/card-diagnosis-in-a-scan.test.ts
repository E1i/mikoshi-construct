import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { BUS_FILE, SNAPSHOT_FILE } from '../../core/bus-path.js'
import { BUS_COPY_USAGE, copyBusSnapshot, runBusCopy } from '../../window/bus-copy.js'

const REPO = path.resolve(import.meta.dirname, '../../..')
const read = (file: string): string => readFileSync(path.join(REPO, file), 'utf8')
const BUS_COPY_RUN = 'pnpm bus:copy <dir>'
const SNAPSHOT_BYTES = 'the snapshot the supervisor wrote'
const LIVE_BYTES = 'the live bus, never read'

const scratch: string[] = []

function tempDir(): string {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'bus-copy-'))
  scratch.push(dir)
  return dir
}

function busHome(): { busPath: string, snapshot: string } {
  const home = path.join(tempDir(), 'repo-home')
  mkdirSync(home)
  return { busPath: path.join(home, BUS_FILE), snapshot: path.join(home, SNAPSHOT_FILE) }
}

function recipeRowsWithoutALine(): string[] {
  return read('.claude/skills/window-recipes/SKILL.md').split('\n').filter(line => line.startsWith('|') && /no (?:row|recipe line)/.test(line))
}

afterEach(() => {
  for (const dir of scratch.splice(0))
    rmSync(dir, { recursive: true, force: true })
})

describe('a card\'s dead end is read by a scan agent on a copy of the bus, and the window gets only the cause and the move', () => {
  it('the window procedure for a card with no launch line routes the diagnosis to a scan agent on a bus copy', () => {
    const window = read('architecture/window.md')
    expect(window).toContain('is diagnosed\nby a `scan` agent on a copy of the bus, not in the window')
    expect(window).toContain(`The scan agent runs \`${BUS_COPY_RUN}\``)
    expect(window).toContain('returns only the cause and the move; the window runs the move')
    expect(read('architecture/window-core.md')).toContain('A card\'s dead end with no recipe line is a `scan` agent\'s on `pnpm bus:copy`')

    const rows = recipeRowsWithoutALine()
    expect(rows, 'window-recipes has a row for a dead end no other row names').toHaveLength(1)
    const cells = rows[0]!.split('|').map(cell => cell.trim()).filter(Boolean)
    expect(cells.at(-1)).toBe('scan')
    expect(cells.at(-2)).toContain('pnpm bus:copy')

    expect(read('.claude/agents/scan.md')).toContain('pnpm bus:copy')
    const allowed = (JSON.parse(read('.claude/settings.json')) as { permissions?: { allow?: string[] } }).permissions?.allow ?? []
    expect(allowed).toContain('Bash(pnpm bus:copy:*)')
    expect((JSON.parse(read('package.json')) as { scripts: Record<string, string> }).scripts['bus:copy']).toMatch(/ scripts\/window\/bus-copy\.ts$/)
  })

  it('bus:copy writes a copy of bus.snapshot.db into the given directory and never opens bus.db', () => {
    const { busPath, snapshot } = busHome()
    writeFileSync(snapshot, SNAPSHOT_BYTES)
    const agent = path.join(tempDir(), 'scan', 'nested')

    const copy = copyBusSnapshot(busPath, agent)

    expect(copy).toEqual({ kind: 'copied', file: path.join(agent, SNAPSHOT_FILE) })
    expect(readFileSync(path.join(agent, SNAPSHOT_FILE), 'utf8')).toBe(SNAPSHOT_BYTES)
    expect(existsSync(busPath)).toBe(false)
    expect(existsSync(path.join(agent, BUS_FILE))).toBe(false)
  })

  it('leaves the live bus.db as it found it beside the snapshot it copies', () => {
    const { busPath, snapshot } = busHome()
    writeFileSync(busPath, LIVE_BYTES)
    writeFileSync(snapshot, SNAPSHOT_BYTES)
    const before = statSync(busPath)

    expect(copyBusSnapshot(busPath, tempDir()).kind).toBe('copied')

    expect(readFileSync(busPath, 'utf8')).toBe(LIVE_BYTES)
    expect(statSync(busPath).mtimeMs).toBe(before.mtimeMs)
  })

  it('with no snapshot it refuses and never copies the live bus.db in its place', () => {
    const { busPath } = busHome()
    writeFileSync(busPath, LIVE_BYTES)
    const agent = tempDir()

    const copy = copyBusSnapshot(busPath, agent)

    expect(copy.kind).toBe('refused')
    expect(copy.kind === 'refused' && copy.reason).toContain(SNAPSHOT_FILE)
    expect(existsSync(path.join(agent, SNAPSHOT_FILE))).toBe(false)
    expect(existsSync(path.join(agent, BUS_FILE))).toBe(false)
  })

  it('refuses the bus\'s own directory, so the copy never lands on the snapshot it reads', () => {
    const { busPath, snapshot } = busHome()
    writeFileSync(snapshot, SNAPSHOT_BYTES)

    expect(copyBusSnapshot(busPath, path.dirname(busPath)).kind).toBe('refused')
    expect(readFileSync(snapshot, 'utf8')).toBe(SNAPSHOT_BYTES)
  })

  it('the command prints the copy\'s path and exits 0, a refusal exits 1, and a call without one directory prints the usage and exits 2', () => {
    const { busPath, snapshot } = busHome()
    const lines: string[] = []
    const write = (line: string): void => {
      lines.push(line)
    }

    expect(runBusCopy([], busPath, write)).toBe(2)
    expect(runBusCopy(['a', 'b'], busPath, write)).toBe(2)
    expect(lines).toEqual([BUS_COPY_USAGE, BUS_COPY_USAGE])

    const agent = tempDir()
    expect(runBusCopy([agent], busPath, write)).toBe(1)
    expect(lines.at(-1)).toMatch(/^refused: no bus\.snapshot\.db/)

    writeFileSync(snapshot, SNAPSHOT_BYTES)
    expect(runBusCopy(['--', agent], busPath, write)).toBe(0)
    expect(lines.at(-1)).toBe(path.join(agent, SNAPSHOT_FILE))
  })
})
