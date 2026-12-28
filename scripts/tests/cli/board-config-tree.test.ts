import type { ConfigNow, ConfigReading, ConfigSources, LimitChangeRow, LimitChangesAfter, LimitEventsFrom } from '../../cli/board-page/config-tree.js'
import type { MachineLimits } from '../../core/quality/machine-sessions.js'
import { mkdirSync, mkdtempSync, readdirSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { LORE } from '../../../src/ui/lore/index.js'
import { BoardMemory } from '../../cli/board-page/board-memory.js'
import { busLimitChanges, busyBySupervisor, CONFIG_COMMAND, configCell, ConfigTreeReader, limitFileSources, liveBySupervisor, reviewOverrideOf, supervisorRecorded } from '../../cli/board-page/config-tree.js'
import { daemonsCell, TERMINAL_SCRIPT } from '../../cli/board-page/miko-panel.js'
import { MACHINE_LIMIT_CHANGED } from '../../core/events/events.js'
import { MACHINE_LIMIT_FILE, MachineSessions } from '../../core/quality/machine-sessions.js'
import { StoredProcessTable } from '../../ports/process-table.js'

const WORDS = LORE.boardConfigTree
const NO_TABLE = new StoredProcessTable({ read: () => null, freshMs: 0 })
const NOW: ConfigNow = { cores: 16, live: 2, busy: 1, load: 4.5, override: null }
const CHANGE: LimitChangeRow = { id: 7, at: '2026-12-09T10:04:00.000Z', who: 'owner', key: 'sessions', was: 2, became: 3 }

function reading(limits: MachineLimits, changes: readonly LimitChangeRow[] = [], now: ConfigNow = NOW): ConfigReading {
  return { ...limits, changes, now }
}

function rowOf(html: string, key: string): string {
  return new RegExp(`<li class="cfg" data-config-key="${key}"[^>]*>.*?</li>`).exec(html)?.[0] ?? ''
}

describe('the CONFIG tree', () => {
  it('renders the four rows with value and caption, each carrying its construct-intake limit command', () => {
    const html = configCell(reading({ present: true, values: { sessions: 3, workers: 4, loadPerCore: 1.5, reviewModel: 'claude-sonnet-5-5' } }), WORDS)
    expect(html).toContain('<details open><summary class="daemons-head"><span class="head-d">CONFIG</span></summary>')
    expect(rowOf(html, 'sessions')).toContain(`${CONFIG_COMMAND}="construct-intake limit --sessions 3"`)
    expect(rowOf(html, 'sessions')).toContain('<span class="cfg-k">sessions</span><b class="cfg-v">3</b><span class="cfg-why">2 live now</span><span class="cfg-edit">edit › terminal</span>')
    expect(rowOf(html, 'workers')).toContain('<b class="cfg-v">4</b><span class="cfg-why">1 busy now</span>')
    expect(rowOf(html, 'workers')).toContain('construct-intake limit --workers 4')
    expect(rowOf(html, 'loadPerCore')).toContain('<span class="cfg-k">load / core</span><b class="cfg-v">1.5</b><span class="cfg-why">load 4.5 on 16 cores now</span>')
    expect(rowOf(html, 'loadPerCore')).toContain('construct-intake limit --load-per-core 1.5')
    expect(rowOf(html, 'reviewModel')).toContain('<span class="cfg-k">review model</span><b class="cfg-v">claude-sonnet-5-5</b>')
    expect(rowOf(html, 'reviewModel')).toContain('construct-intake limit --review-model claude-sonnet-5-5')
    expect(html).not.toContain('data-default')
    expect(html).not.toMatch(/<input|<button|class="step"/)
  })

  it('a change of a limit stands with who made it and the time, the newest first', () => {
    const later: LimitChangeRow = { id: 9, at: '2026-12-09T11:30:00.000Z', who: 'miko', key: 'reviewModel', was: null, became: 'opus' }
    const html = configCell(reading({ present: true, values: { sessions: 3 } }, [CHANGE, later]), WORDS)
    expect(html.indexOf('review model default → opus')).toBeLessThan(html.indexOf('sessions 2 → 3'))
    expect(html).toContain('owner · 10:04')
    expect(html).toContain('miko · 11:30')
  })

  it('of five limit changes the last three are shown and two stand behind the counter', () => {
    const changes = [1, 2, 3, 4, 5].map((became): LimitChangeRow => ({ ...CHANGE, id: became, was: became - 1, became }))
    const shiftsIn = (html: string): string[] => [...html.matchAll(/sessions (\d → \d)/g)].map(match => match[1]!)
    const html = configCell(reading({ present: true, values: { sessions: 5 } }, changes), WORDS)
    const [shown, folded] = html.split('<li class="cfg-changes"><details><summary>')
    expect(shiftsIn(shown!)).toEqual(['4 → 5', '3 → 4', '2 → 3'])
    expect(folded).toMatch(/^<span class="d">OLDER CHANGES · 2<\/span><\/summary>/)
    expect(shiftsIn(folded!)).toEqual(['1 → 2', '0 → 1'])

    const three = configCell(reading({ present: true, values: { sessions: 3 } }, changes.slice(0, 3)), WORDS)
    expect(shiftsIn(three)).toEqual(['2 → 3', '1 → 2', '0 → 1'])
    expect(three).not.toContain('cfg-changes')
  })

  it('without limit.json shows the dashed NO limit.json · DEFAULTS chip, every value the default and no CHANGES', () => {
    const html = configCell(reading({ present: false, values: {} }, [CHANGE], { ...NOW, live: null, busy: null, load: null }), WORDS)
    expect(html).toContain('<span class="none-chip cfg-nofile">NO limit.json · DEFAULTS</span>')
    expect(html.match(/<li class="cfg" [^>]*data-default/g)).toHaveLength(4)
    expect(rowOf(html, 'sessions')).toContain('<b class="cfg-v">4</b><span class="cfg-why">default · 16 cores / 4</span>')
    expect(rowOf(html, 'loadPerCore')).toContain('<b class="cfg-v">1</b><span class="cfg-why">default · DEFAULT_LOAD_PER_CORE</span>')
    expect(rowOf(html, 'workers')).toContain('default · no cap')
    expect(rowOf(html, 'reviewModel')).toContain('default · the client picks')
    expect(html).not.toContain('cfg-change')
  })

  it('shows CONSTRUCT_REVIEW_MODEL as an override over limit.json', () => {
    const override = reviewOverrideOf({ CONSTRUCT_REVIEW_MODEL: 'claude-opus-5-5' })
    expect(reviewOverrideOf({ CONSTRUCT_REVIEW_MODEL: ' ' })).toBeNull()
    const html = configCell(reading({ present: true, values: { reviewModel: 'claude-sonnet-5-5' } }, [], { ...NOW, override }), WORDS)
    expect(rowOf(html, 'reviewModel')).toContain('<b class="cfg-v">claude-opus-5-5</b><span class="cfg-why">CONSTRUCT_REVIEW_MODEL overrides limit.json</span>')
  })

  it('mounts under DAEMONS, and a click hands the row command to the terminal prompt without a newline', () => {
    const config = configCell(reading({ present: false, values: {} }), WORDS)
    const html = daemonsCell({ daemons: [], reader: 'r', loadedIn: 'l' }, LORE, config)
    expect(html.indexOf('DAEMONS')).toBeLessThan(html.indexOf('CONFIG'))
    expect(html).toContain(`</details>${config}</div>`)
    expect(TERMINAL_SCRIPT).toContain(`tab.socket.send(row.getAttribute('${CONFIG_COMMAND}'))`)
    expect(TERMINAL_SCRIPT).not.toMatch(/getAttribute\('data-config-command'\) \+/)
  })
})

describe('the CONFIG reader', () => {
  function counted(mtimes: (number | null)[], batches: LimitChangeRow[][]) {
    const calls = { limits: 0, watermarks: [] as number[] }
    const sources: ConfigSources = {
      mtime: () => mtimes.shift() ?? null,
      limits: () => {
        calls.limits += 1
        return { present: true, values: { sessions: calls.limits } }
      },
      now: () => NOW,
    }
    const changesAfter: LimitChangesAfter = (watermark) => {
      calls.watermarks.push(watermark)
      return batches.shift() ?? []
    }
    const reader = new ConfigTreeReader(sources)
    return { calls, read: () => reader.read(changesAfter) }
  }

  it('reads limit.json once per mtime and CHANGES past the watermark only', () => {
    const second: LimitChangeRow = { ...CHANGE, id: 12, was: 3, became: 4 }
    const { calls, read } = counted([100, 100, 200, null], [[CHANGE], [], [second]])
    expect(read().values).toEqual({ sessions: 1 })
    expect(read().values).toEqual({ sessions: 1 })
    expect(calls.limits).toBe(1)
    const third = read()
    expect(third.values).toEqual({ sessions: 2 })
    expect(third.changes).toEqual([CHANGE, second])
    expect(calls.watermarks).toEqual([0, 7, 7])
    expect(read()).toMatchObject({ present: false, values: {} })
    expect(calls.limits).toBe(2)
  })

  it('reads CHANGES from the machine.limit events of the bus past the watermark', () => {
    const stored = [
      { id: 7, ts: CHANGE.at, actor: 'construct', card: null, pr: null, head: null, fields: { who: 'owner', key: 'sessions', was: 2, became: 3 } },
      { id: 12, ts: '2026-12-09T11:30:00.000Z', actor: 'window:s1', card: null, pr: null, head: null, fields: { who: 'miko', key: 'reviewModel', became: 'opus' } },
    ]
    const asked: { type: string, from: number }[] = []
    const eventsFrom: LimitEventsFrom = (from, type) => {
      asked.push({ type, from })
      return stored.filter(row => row.id >= from)
    }
    const changes = busLimitChanges(eventsFrom)
    expect(changes(0)).toEqual([CHANGE, { id: 12, at: '2026-12-09T11:30:00.000Z', who: 'miko', key: 'reviewModel', was: null, became: 'opus' }])
    expect(changes(7)).toHaveLength(1)
    expect(asked).toEqual([{ type: MACHINE_LIMIT_CHANGED, from: 1 }, { type: MACHINE_LIMIT_CHANGED, from: 8 }])
    const dir = mkdtempSync(path.join(tmpdir(), 'config-tree-bus-'))
    writeFileSync(path.join(dir, MACHINE_LIMIT_FILE), JSON.stringify({ sessions: 3 }))
    const memory = new BoardMemory(NO_TABLE, dir)
    expect(memory.config(changes).changes.map(change => change.id)).toEqual([7, 12])
    expect(memory.config(changes).changes.map(change => change.id)).toEqual([7, 12])
  })

  it('keeps one reader of the machine directory in one memory', () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'config-tree-machine-'))
    const memory = new BoardMemory(NO_TABLE, dir)
    expect(memory.config()).toMatchObject({ present: false, values: {}, changes: [] })
    writeFileSync(path.join(dir, MACHINE_LIMIT_FILE), JSON.stringify({ workers: 2 }))
    expect(memory.config().values).toEqual({ workers: 2 })
  })

  it('reads the real file by its mtime', () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'config-tree-'))
    const reader = new ConfigTreeReader(limitFileSources(dir, () => NOW))
    expect(reader.read()).toMatchObject({ present: false, values: {} })
    const file = path.join(dir, MACHINE_LIMIT_FILE)
    writeFileSync(file, JSON.stringify({ sessions: 5, quiet: true }))
    utimesSync(file, 1000, 1000)
    expect(reader.read()).toMatchObject({ present: true, values: { sessions: 5 } })
    writeFileSync(file, JSON.stringify({ sessions: 6 }))
    utimesSync(file, 1000, 1000)
    expect(reader.read().values).toEqual({ sessions: 5 })
    utimesSync(file, 2000, 2000)
    expect(reader.read().values).toEqual({ sessions: 6 })
  })
})

describe('the live count of the CONFIG tree', () => {
  const at = new Date('2026-12-09T10:00:00.000Z')
  const row = (pid: number) => ({ pid, ppid: 1, pgid: pid, lstart: 'Wed Dec  9 10:00:00 2026', args: 'node session.js' })
  const table = (stored: unknown) => new StoredProcessTable({ read: () => stored, freshMs: 60_000 }, undefined, () => at.getTime())

  function machineWithClaims(...pids: number[]): string {
    const dir = mkdtempSync(path.join(tmpdir(), 'config-tree-live-'))
    const sessions = new MachineSessions(dir, () => true, 16)
    pids.forEach((pid, at) => sessions.started({ bus: 'b', role: 'launch', cardId: at + 1 }, { pid, pgid: pid }))
    return dir
  }

  it('counts the claims whose process the supervisor recorded, and judges no pid itself', () => {
    const dir = machineWithClaims(101, 202, 303)
    expect(liveBySupervisor(dir, 16, supervisorRecorded(table({ at: at.toISOString(), rows: [row(101), row(303), row(999)] })))).toBe(2)
  })

  it('counts the test workers granted to runs whose process the supervisor recorded', () => {
    const lock = mkdtempSync(path.join(tmpdir(), 'config-tree-busy-'))
    const sessions = path.join(lock, 'sessions')
    mkdirSync(sessions)
    writeFileSync(path.join(sessions, 'a-101.json'), JSON.stringify({ tree: '/t/a', pid: 101, workers: 3 }))
    writeFileSync(path.join(sessions, 'b-202.json'), JSON.stringify({ tree: '/t/b', pid: 202, workers: 5 }))
    writeFileSync(path.join(sessions, 'c-303.json'), JSON.stringify({ tree: '/t/c', pid: 303 }))
    const recorded = supervisorRecorded(table({ at: at.toISOString(), rows: [row(101), row(303)] }))
    expect(busyBySupervisor([lock], recorded)).toBe(3)
    expect(busyBySupervisor([lock], null)).toBeNull()
    const html = configCell(reading({ present: true, values: { workers: 4 } }, [], { ...NOW, busy: busyBySupervisor([lock], recorded) }), WORDS)
    expect(rowOf(html, 'workers')).toContain('<b class="cfg-v">4</b><span class="cfg-why">3 busy now</span>')
  })

  it('counts neither a claim nor a run whose number the supervisor recorded for another process', () => {
    const claims = machineWithClaims(101, 202)
    for (const name of readdirSync(claims))
      utimesSync(path.join(claims, name), at, at)
    const local = (ms: number) => new Date(at.getTime() + ms).toString()
    const snapshot = table({ at: at.toISOString(), rows: [{ ...row(101), lstart: local(-60_000) }, { ...row(202), lstart: local(60_000) }, { ...row(303), lstart: local(0) }] })
    expect(liveBySupervisor(claims, 16, supervisorRecorded(snapshot))).toBe(1)
    const lock = mkdtempSync(path.join(tmpdir(), 'config-tree-reused-'))
    const sessions = path.join(lock, 'sessions')
    mkdirSync(sessions)
    writeFileSync(path.join(sessions, 'a-101.json'), JSON.stringify({ tree: '/t/a', pid: 101, workers: 3, started: new Date(at.getTime() - 59_500).toISOString() }))
    writeFileSync(path.join(sessions, 'c-303.json'), JSON.stringify({ tree: '/t/c', pid: 303, workers: 7, started: new Date(at.getTime() - 60_000).toISOString() }))
    expect(busyBySupervisor([lock], supervisorRecorded(snapshot))).toBe(3)
  })

  it('reads no live count when the supervisor wrote no fresh process table', () => {
    const dir = machineWithClaims(101)
    expect(liveBySupervisor(dir, 16, supervisorRecorded(table(null)))).toBeNull()
    expect(liveBySupervisor(dir, 16, supervisorRecorded(table({ at: '2026-12-09T09:00:00.000Z', rows: [row(101)] })))).toBeNull()
  })
})
