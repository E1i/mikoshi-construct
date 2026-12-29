/* eslint-disable test/prefer-lowercase-title -- card #3575 asks each title to be the id of its mutation */
import type { OwnerWait } from '../../../src/commands/board/index.js'
import type { BusDown } from '../../cli/board-page/bus-panel.js'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import process from 'node:process'
import { pathToFileURL } from 'node:url'
import vm from 'node:vm'
import { afterEach, expect, it } from 'vitest'
import { busDownText, pageHead, renderBusDown } from '../../cli/board-page/bus-panel.js'
import { BUS_PICKER_ATTRIBUTES, BUS_PICKER_SCRIPT } from '../../cli/board-page/bus-picker.js'
import { BOARD_ICON } from '../../cli/board-page/constants.js'

const REPO_ROOT = path.resolve(import.meta.dirname, '../../..')
const BOARD_BUS = pathToFileURL(path.join(REPO_ROOT, 'scripts/cli/board-page/board-bus.ts')).href
const PROGRAM_LIMIT_MS = 60_000
const TEST_LIMIT_MS = 90_000
const AT = '2026-12-30T10:00:00.000Z'
const OLDER_CARD = 7
const NEWER_CARD = 9
const HANDOFF_STATUS = 'OWNER: answer the open question'
const roots: string[] = []

afterEach(() => roots.splice(0).forEach(root => rmSync(root, { recursive: true, force: true })))

function printedOnABenchBus(steps: string): unknown {
  const root = mkdtempSync(path.join(tmpdir(), 'board-3575-'))
  roots.push(root)
  const script = `
    const { DatabaseSync } = await import('node:sqlite')
    const { BENCH_BUS, BOARD_PAGE_BUS } = await import(${JSON.stringify(BOARD_BUS)})
    const busPath = ${JSON.stringify(path.join(root, 'bus.db'))}
    const bus = BENCH_BUS.open(busPath)
    const touch = card => bus.touch({ ts: ${JSON.stringify(AT)}, type: 'bench.touched', actor: 'policy', card, dedupeKey: 'bench.touched:' + card, payload: {} })
    const print = value => console.log(JSON.stringify(value))
    ${steps}
    bus.close()
  `
  const { status, stdout, stderr } = spawnSync(process.execPath, ['--disable-warning=ExperimentalWarning', '--import', 'tsx', '--input-type=module', '--eval', script], { cwd: REPO_ROOT, encoding: 'utf8', timeout: PROGRAM_LIMIT_MS })
  return status === 0 ? JSON.parse(stdout) : `${stdout}${stderr}`
}

function newestCardAfter(steps: string): unknown {
  return printedOnABenchBus(`${steps}
    print(bus.newestCard())`)
}

function waitOf(changes: Partial<OwnerWait> = {}): OwnerWait {
  return { id: 'Q1', need: 'decision', text: 'the card waits for a word', command: null, card: OLDER_CARD, pr: null, since: AT, lifter: 'owner', decision: null, ...changes }
}

function busDownWith({ waits = [], handoffStatus = null }: { waits?: OwnerWait[], handoffStatus?: string | null }): BusDown {
  return { at: AT, stoppedAt: AT, error: 'no such file', snapshot: { written: AT, tickMs: null, pulse: null, waits }, handoffStatus }
}

function iconOfThePage(alarmed: boolean): string | undefined {
  return /<link rel="icon"[^>]* href="([^"]*)">/.exec(pageHead('title', '<body>', alarmed).join('\n'))?.[1]
}

interface PickerElement {
  dataset: Record<string, string>
  textContent: string
  getAttribute: (name: string) => string | null
  setAttribute: (name: string, value: string) => void
  closest: (selector: string) => PickerElement | null
  focus: () => void
}

function pickerRowFocusedAfter(key: string, names: readonly string[]): string | null {
  let focused: string | null = null
  const elementOf = (name: string, attributes: Record<string, string>): PickerElement => {
    const held = new Map(Object.entries(attributes))
    const element: PickerElement = {
      dataset: { folded: 'folded', unfolded: 'unfolded' },
      textContent: '',
      getAttribute: attribute => held.get(attribute) ?? null,
      setAttribute: (attribute, value) => void held.set(attribute, value),
      closest: selector => held.has(selector.slice(1, -1)) ? element : null,
      focus: () => {
        focused = name
      },
    }
    return element
  }
  const opener = elementOf('opener', { [BUS_PICKER_ATTRIBUTES.open]: '' })
  const rows = names.map((name, index) => elementOf(name, { [BUS_PICKER_ATTRIBUTES.row]: name, 'aria-checked': String(index === 0) }))
  const tree = { hidden: true, querySelectorAll: () => rows }
  const listeners = new Map<string, (event: object) => void>()
  const document = {
    querySelector: () => opener,
    getElementById: () => tree,
    addEventListener: (type: string, listener: (event: object) => void) => listeners.set(type, listener),
  }
  vm.runInNewContext(BUS_PICKER_SCRIPT, { document, window: {} })
  listeners.get('click')!({ target: opener })
  listeners.get('keydown')!({ target: rows[0], key, preventDefault: () => {} })
  return focused
}

it('Mb66f56c59c3692413f6136b1d0f77f7ea2bc8147825255a4407575c4d9fcf688', { timeout: TEST_LIMIT_MS }, () => {
  expect(printedOnABenchBus(`
    const reader = BOARD_PAGE_BUS.openReadOnly(busPath)
    try {
      reader.exec('DELETE FROM events')
      print('written')
    }
    catch (error) {
      print(error.message)
    }
    reader.close()
  `)).toBe('attempt to write a readonly database')
})

it('M08d2a4d6b3cf1b46ab1be229f04f2199aa1f9f3481d45136cb3d7492fe3bbae3', { timeout: TEST_LIMIT_MS }, () => {
  expect(printedOnABenchBus(`
    touch(${OLDER_CARD})
    const reader = BOARD_PAGE_BUS.openReadOnly(busPath)
    print(reader.prepare('SELECT card_id, legacy FROM events').all())
    reader.close()
  `)).toEqual([{ card_id: OLDER_CARD, legacy: 0 }])
})

it('M0634fddb73b58f145bd273c29748b2bf161c230b5b27ff4c8ddde723cd4451d5', { timeout: TEST_LIMIT_MS }, () => {
  expect(newestCardAfter(`touch(${OLDER_CARD}); touch(null)`)).toBe(OLDER_CARD)
})

it('M516b38a2dcb83ed1e696ea0a2a5054b30f37641b7b8a94cb1a1c07a04eb97596', { timeout: TEST_LIMIT_MS }, () => {
  expect(newestCardAfter(`touch(${OLDER_CARD})`)).toBe(OLDER_CARD)
})

it('M6ad8b6be53aa7533f21cef181ba35731de1a16cd35860c07e1db793b6a6a21c9', { timeout: TEST_LIMIT_MS }, () => {
  expect(newestCardAfter(`touch(${OLDER_CARD}); touch(${NEWER_CARD})`)).toBe(NEWER_CARD)
})

it('Mca845ce2d726866b0e2f8939b60edf301a8afbaad95a0605c38a7125c12c6fec', { timeout: TEST_LIMIT_MS }, () => {
  expect(newestCardAfter(`touch(${OLDER_CARD}); touch(${NEWER_CARD})`)).toBe(NEWER_CARD)
})

it('Md06ea74edb17df8c41876123062b5abc42a427c400f77020fa7d54771d1d5224', { timeout: TEST_LIMIT_MS }, () => {
  const anOlderEventNoReaderCanTakeIn = `
    const writer = new DatabaseSync(busPath)
    writer.exec("INSERT INTO events (ts, type, actor, card_id, pr, dedupe_key, payload) VALUES ('${AT}', 'bench.touched', 'policy', ${OLDER_CARD}, 9223372036854775807, 'older', '{}')")
    writer.close()
  `
  expect(newestCardAfter(`${anOlderEventNoReaderCanTakeIn}; touch(${NEWER_CARD})`)).toBe(NEWER_CARD)
})

it('M88d2130e57efffd0b40cc29b981f0d68128d233841e567df2f7076137dbb17ad', () => {
  expect(renderBusDown(busDownWith({ waits: [waitOf()] }))).toContain('<span class="ask" data-static><span class="kind">D</span>')
})

it('M7435fad95b04d04eeccc54a813b4be2ca1fc7c60177511df9b922af314f0cb93', () => {
  expect(iconOfThePage(false)).toBe(BOARD_ICON.calm)
})

it('Md14145b150e4c74f8795f60a7e5a458882ebc974831ee48b9359fafbdb9b63b9', () => {
  expect(iconOfThePage(true)).toBe(BOARD_ICON.alarm)
})

it('M17a9e4cd8b148a879efa26c635670c0805b818e56c6f107122678ce4d3bbd2e2', () => {
  expect(busDownText(busDownWith({}))).toContain('\nno open owner wait in the last snapshot or the handoff\n')
})

it('M1de377dc3e8d1b00ac2110fdae91ab5e3358cd9b478136a68365f9917f172b3b', () => {
  expect(busDownText(busDownWith({ handoffStatus: HANDOFF_STATUS }))).toContain(`\nwaits for you: handoff STATUS: ${HANDOFF_STATUS}\n`)
})

it('M47a3b54b3daae290b987946cb8ee14c9c2ff2ef511f24b61c836247f358fa196', () => {
  expect(busDownText(busDownWith({ waits: [waitOf({ need: 'merge' })] }))).toContain('\nwaits for you: M Q1 ')
})

it('M9ed21cbbdf40af92c227d4508aa88672ab54079ca416cf3da5bc26968cee767f', () => {
  const waitsOf = (handoffStatus: string | null): string[] => busDownText(busDownWith({ handoffStatus })).split('\n').filter(line => line.startsWith('waits for you: '))
  expect([waitsOf(null), waitsOf(HANDOFF_STATUS)]).toEqual([[], [`waits for you: handoff STATUS: ${HANDOFF_STATUS}`]])
})

it('M359a473b1787327dd7026adb648d958b4a575d3177b827bea84861b321434b20', () => {
  expect(pickerRowFocusedAfter('ArrowRight', ['first', 'second', 'third'])).toBe('second')
})
