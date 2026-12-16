import type { BusGlance } from '../../core/bus-path.js'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import vm from 'node:vm'
import { afterEach, describe, expect, it } from 'vitest'
import { BUS_PICKER_MARK, LORE, PLAIN_LORE } from '../../../src/ui/lore/index.js'
import { BUS_LIST_ID, BUS_PICKER_ATTRIBUTES, BUS_PICKER_SCRIPT, busChoiceOf, subtitleSlot } from '../../cli/board-page/bus-picker.js'
import { escaped } from '../../cli/board-page/session-card.js'
import { BUS_FILE, BUS_FOLDER_FILE, BUS_LIVE_MS, HOME_BUS_ID, machineBuses, machineBusPath, OWNER_AGENT_FILE, repoHome } from '../../core/bus-path.js'

const VERSION = '1.2.3'
const NOW = Date.parse('2026-12-11T12:00:00.000Z')
const HOUR = 60 * 60 * 1000
const ALPHA = 'own--alpha'
const BETA = 'own--beta'
const STALE = 'own--stale'
const roots: string[] = []

function home(ids: readonly string[]): string {
  const root = mkdtempSync(path.join(tmpdir(), 'board-picker-'))
  roots.push(root)
  const at = path.join(root, 'home')
  mkdirSync(path.join(at, '.construct', 'audit'), { recursive: true })
  writeFileSync(machineBusPath(at), '')
  for (const id of ids) {
    mkdirSync(repoHome(at, id), { recursive: true })
    writeFileSync(path.join(repoHome(at, id), BUS_FILE), '')
  }
  return at
}

function glances(table: Record<string, BusGlance>, at: string): (busPath: string) => BusGlance {
  return (busPath) => {
    const id = busPath === machineBusPath(at) ? HOME_BUS_ID : path.basename(path.dirname(busPath))
    return table[id] ?? { lastAtMs: null, waits: 0 }
  }
}

afterEach(() => {
  roots.splice(0).forEach(root => rmSync(root, { recursive: true, force: true }))
})

describe('the board header picks the bus it shows', () => {
  it('keeps the subtitle unchanged with one live bus', () => {
    const slot = subtitleSlot(VERSION, { current: ALPHA, rows: [{ id: ALPHA, label: 'own/alpha', waits: 2 }], folderKnown: true })
    expect(slot).toBe(escaped(LORE.subtitle(VERSION)))
    expect(slot).toBe('--- CONSTRUCT ENGINE v1.2.3 // ARASAKA SUB-NET ---')
    expect(slot).not.toContain(BUS_PICKER_MARK)
  })

  it('puts [v] into the subtitle with two live buses, and a native list with each bus\'s open owner waits', () => {
    const slot = subtitleSlot(VERSION, { current: BETA, rows: [{ id: ALPHA, label: 'own/alpha', waits: 0 }, { id: BETA, label: 'own/beta', waits: 3 }], folderKnown: true })
    expect(LORE.subtitle(VERSION, true)).toBe('--- CONSTRUCT ENGINE v1.2.3 // [v] ARASAKA SUB-NET ---')
    expect(slot).toContain(`--- CONSTRUCT ENGINE v1.2.3 // <button type="button" class="bus-open" ${BUS_PICKER_ATTRIBUTES.open}`)
    expect(slot).toContain(`>${BUS_PICKER_MARK}</button> ARASAKA SUB-NET ---`)
    expect(slot).toContain(`<select class="bus-list" id="${BUS_LIST_ID}" ${BUS_PICKER_ATTRIBUTES.list} size="2"`)
    expect(slot).toContain(`<option value="${ALPHA}">${escaped(PLAIN_LORE.boardBusPicker.row('own/alpha', 0, false))}</option>`)
    expect(slot).toContain(`<option value="${BETA}" class="bus-waits" selected>${escaped(PLAIN_LORE.boardBusPicker.row('own/beta', 3, true))}</option>`)
    expect(PLAIN_LORE.boardBusPicker.row('own/beta', 3, true)).toContain('3 owner waits')
  })

  it('says so in the header when the folder of the shown repository is not known', () => {
    const slot = subtitleSlot(VERSION, { current: ALPHA, rows: [{ id: ALPHA, label: 'own/alpha', waits: 0 }], folderKnown: false })
    expect(slot).toContain(escaped(PLAIN_LORE.boardBusPicker.folderUnknown('own/alpha')))
  })

  it('lists only buses with an event in the last 24 h, plus the current one, labelled owner/repo', () => {
    const at = home([ALPHA, BETA, STALE])
    const table = { [HOME_BUS_ID]: { lastAtMs: NOW - HOUR, waits: 1 }, [ALPHA]: { lastAtMs: NOW - BUS_LIVE_MS - HOUR, waits: 4 }, [BETA]: { lastAtMs: NOW - HOUR, waits: 0 }, [STALE]: { lastAtMs: null, waits: 9 } }
    const rows = machineBuses(at, glances(table, at), NOW, { id: ALPHA, waits: 5 })
    expect(rows.map(row => [row.id, row.label, row.waits])).toEqual([[HOME_BUS_ID, '~/.construct', 1], [ALPHA, 'own/alpha', 5], [BETA, 'own/beta', 0]])
  })

  it('labels the home bus owner/repo once its folder is recorded', () => {
    const at = home([])
    const folder = path.join(path.dirname(at), 'checkout')
    mkdirSync(path.join(folder, '.git'), { recursive: true })
    writeFileSync(path.join(folder, '.git', 'config'), '[remote "origin"]\n\turl = https://github.com/own/home-repo.git\n')
    mkdirSync(path.join(folder, path.dirname(OWNER_AGENT_FILE)), { recursive: true })
    writeFileSync(path.join(folder, OWNER_AGENT_FILE), '')
    writeFileSync(path.join(path.dirname(machineBusPath(at)), BUS_FOLDER_FILE), `${folder}\n`)
    const rows = machineBuses(at, () => ({ lastAtMs: NOW, waits: 0 }), NOW, { id: HOME_BUS_ID, waits: 0 })
    expect(rows.map(row => row.label)).toEqual(['own/home-repo'])
  })

  it('reads no machine bus for a bus outside ~/.construct', () => {
    const at = home([ALPHA])
    let glanced = 0
    expect(busChoiceOf(path.join(path.dirname(at), 'elsewhere', BUS_FILE), 0, NOW, () => {
      glanced += 1
      return { lastAtMs: NOW, waits: 0 }
    }, at)).toBeUndefined()
    expect(glanced).toBe(0)
    expect(busChoiceOf(path.join(repoHome(at, ALPHA), BUS_FILE), 7, NOW, () => ({ lastAtMs: NOW, waits: 1 }), at)).toEqual({ current: ALPHA, rows: [{ id: HOME_BUS_ID, label: '~/.construct', busPath: machineBusPath(at), waits: 1 }, { id: ALPHA, label: 'own/alpha', busPath: path.join(repoHome(at, ALPHA), BUS_FILE), waits: 7 }], folderKnown: false })
  })

  it('glances every other bus once and never the bus the board already reads in full', () => {
    const at = home([ALPHA, BETA])
    const glanced: string[] = []
    const rows = busChoiceOf(path.join(repoHome(at, ALPHA), BUS_FILE), 2, NOW, (busPath) => {
      glanced.push(busPath)
      return { lastAtMs: NOW, waits: 0 }
    }, at)?.rows
    expect(glanced).toEqual([machineBusPath(at), path.join(repoHome(at, BETA), BUS_FILE)])
    expect(rows?.find(row => row.id === ALPHA)?.waits).toBe(2)
  })

  it('[v] shows and hides the list, and a pick keeps every other address parameter and sets ?repo', () => {
    const listeners = new Map<string, (event: { target: unknown }) => void>()
    const list = { hidden: true, value: BETA, focused: 0, focus() {
      this.focused += 1
    }, closest: (selector: string) => selector === `[${BUS_PICKER_ATTRIBUTES.list}]` ? list : null }
    const button = { getAttribute: () => BUS_LIST_ID, closest: (selector: string) => selector === `[${BUS_PICKER_ATTRIBUTES.open}]` ? button : null }
    const location = { search: '?token=t&repo=own--alpha' }
    const document = { getElementById: (id: string) => id === BUS_LIST_ID ? list : null, addEventListener: (type: string, listener: (event: { target: unknown }) => void) => listeners.set(type, listener) }
    vm.runInNewContext(BUS_PICKER_SCRIPT, { document, location, URLSearchParams })
    listeners.get('click')!({ target: button })
    expect([list.hidden, list.focused]).toEqual([false, 1])
    listeners.get('click')!({ target: button })
    expect(list.hidden).toBe(true)
    listeners.get('change')!({ target: list })
    expect(location.search).toBe(`?token=t&repo=${BETA}`)
  })
})
