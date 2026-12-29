/* eslint-disable test/prefer-lowercase-title -- card #3579 asks each title to be the id of its mutation */
import type { LedgerFacts } from '../../cli/board-page/ledger.js'
import type { Focus } from '../cli/page-dom.js'
import { mkdtempSync, readdirSync, readFileSync, rmSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import vm from 'node:vm'
import { expect, it } from 'vitest'
import { PLAIN_LORE } from '../../../src/ui/lore/index.js'
import { CONFIG_COMMAND, liveBySupervisor } from '../../cli/board-page/config-tree.js'
import { BACKLOG_TABLE, GAPS_TABLE } from '../../cli/board-page/constants.js'
import { ledgerSection } from '../../cli/board-page/ledger.js'
import { TERMINAL_SCRIPT } from '../../cli/board-page/miko-panel.js'
import { MachineSessions } from '../../core/quality/machine-sessions.js'
import { Tag, Words } from '../cli/page-dom.js'

type LedgerCard = NonNullable<NonNullable<LedgerFacts['overhead']>['ledger']>['cards'][number]

const TABLE_VIEW = readFileSync(path.join(import.meta.dirname, '../../cli/board-page/table-view.js'), 'utf8')
const MINUTE_MS = 60_000
const PLAN_MINUTES = 30
const CORES = 16
const PID = 101
const CLAIMED_AT = new Date('2026-12-09T10:00:00.000Z')
const PROCESS_STARTED_AT = new Date('2026-12-09T11:00:00.000Z')
const WAITED_AT = new Date('2026-12-09T12:00:00.000Z')

function hiddenAmongEqualRows(spec: typeof BACKLOG_TABLE | typeof GAPS_TABLE): string[] {
  const focused: Focus = { active: null }
  const body = new Tag('body', focused)
  const columns = Object.keys(spec.columns)
  const row = `<tr ${spec.row}="1">${columns.map(column => `<td data-col="${column}">1</td>`).join('')}</tr>`
  body.innerHTML = `<table id="${spec.table}"><tbody>${row}${row}</tbody></table>`
  const document = {
    activeElement: null,
    getElementById: (id: string) => body.descendants().find(node => node.id === id) ?? null,
    createElement: (tag: string) => new Tag(tag, focused),
    createTextNode: (text: string) => new Words(text),
    addEventListener: () => {},
  }
  const window: { BOARD_TABLES?: (specs: object, states: object, save: () => void) => { show: () => void } } = {}
  vm.runInNewContext(TABLE_VIEW, { document, window })
  window.BOARD_TABLES!({ view: spec }, {}, () => {}).show()
  return columns.filter(column => body.querySelector(`[data-col="${column}"]`)!.hasAttribute('hidden'))
}

function liveOfAReusedPid(besides: (dir: string, claim: string) => void): number | null {
  const dir = mkdtempSync(path.join(tmpdir(), 'board-3579-'))
  try {
    new MachineSessions(dir, () => true, CORES).started({ bus: 'b', role: 'launch', cardId: 1 }, { pid: PID, pgid: PID })
    const [claim] = readdirSync(dir)
    utimesSync(path.join(dir, claim!), CLAIMED_AT, CLAIMED_AT)
    besides(dir, claim!)
    return liveBySupervisor(dir, CORES, new Map([[PID, PROCESS_STARTED_AT.toISOString()]]))
  }
  finally {
    rmSync(dir, { recursive: true, force: true })
  }
}

function timed(card: number, fact: number, work: number, wait: number): LedgerCard {
  const factMs = fact * MINUTE_MS
  return { card, endedAt: '2026-12-05T12:00:00.000Z', shape: 'implement/construct/S/cheap/auto', planMs: PLAN_MINUTES * MINUTE_MS, factMs, sessions: [], workMs: work * MINUTE_MS, gatesMs: 0, reviewMs: 0, answerMs: 0, waitMs: wait * MINUTE_MS, ciMs: 0, pipelineMs: 0, totalMs: factMs }
}

function ledgerOf(...cards: LedgerCard[]): string {
  return ledgerSection({ cards: [], overhead: { ledger: { day: '2026-12-05', through: 1, cards, eddies: [] } } })
}

function pressedOnAConfigRow(key: string): { clicks: number, prevented: number } {
  const seen = { clicks: 0, prevented: 0 }
  const listeners: ((event: object) => void)[] = []
  const document = {
    addEventListener: (type: string, listener: (event: object) => void) => type === 'keydown' && listeners.push(listener),
    querySelectorAll: () => [],
    getElementById: () => null,
  }
  vm.runInNewContext(TERMINAL_SCRIPT, { document, window: { BOARD_NAMES: {} }, location: { protocol: 'file:' } })
  const row = { click: () => (seen.clicks += 1) }
  const target = { closest: (selector: string) => selector === `[${CONFIG_COMMAND}]` ? row : null }
  listeners.forEach(listener => listener({ key, target, preventDefault: () => (seen.prevented += 1) }))
  return seen
}

it('M3fcacbce77b267d6685aa251c48898db574eeb59a1966d1ec2ed9666ff1a7115', () => {
  expect(liveOfAReusedPid((dir, claim) => {
    const wait = path.join(dir, claim.replace(/^claim-/, 'wait-'))
    writeFileSync(wait, readFileSync(path.join(dir, claim)))
    utimesSync(wait, WAITED_AT, WAITED_AT)
  })).toBe(0)
})

it('Md584caa04bd37feecc26ee94b352a423cdf7d7663f8af4a05a019e0b9b98cb55', () => {
  expect(liveOfAReusedPid(dir => writeFileSync(path.join(dir, 'claim-half-written.json'), '{'))).toBe(0)
})

it('M31964141f3969a339ade878833eb737536e06cb46e3081c503d49f3a67fdd81f', () => {
  expect(hiddenAmongEqualRows(BACKLOG_TABLE)).not.toContain('card')
})

it('Mf566b21cee516f6df7bd01ce34a8fdb79391d8bed8e660846276592ae7a29a97', () => {
  expect(hiddenAmongEqualRows(GAPS_TABLE)).not.toContain('contour')
})

it('Mb632f56e10d29127e61543fe5cb6c7788484bfa9284d6c9921abd26dec63811f', () => {
  expect(hiddenAmongEqualRows(GAPS_TABLE)).not.toContain('open')
})

it('Md62a7888919cb0c55328faba3c0b8d944c5c7cc78834c5a966381d268d76bd02', () => {
  expect(hiddenAmongEqualRows(GAPS_TABLE)).not.toContain('pack')
})

it('M025a355c81ab55b2c35d3a90928a85d6c2676f5ebd24cf1dc57b2a59a692c88e', () => {
  expect(hiddenAmongEqualRows(GAPS_TABLE)).not.toContain('unchecked')
})

it('Md5ef5123ea2ec18c6102df34131d1a0fff3e21451b21fedfa58961c7a22a7ad1', () => {
  expect(hiddenAmongEqualRows(GAPS_TABLE)).not.toContain('closed')
})

it('Mca29de9f9c144a5c62dfa4ad182c1b265d97d8a7aebc8849f551214ed69cf5a6', () => {
  expect(ledgerOf(timed(1, 60, 20, 24), timed(2, 90, 30, 57), timed(3, 40, 40, 0))).toContain(`>${PLAIN_LORE.boardLedger.sizeParts.idle('3m')}<`)
})

it('Mdb9e4b5b6a36ac9d7d77b28d5289d9833ec6b7494eb340ac9ff2eccbc012f5df', () => {
  expect(ledgerOf(timed(1, 60, 20, 40))).not.toContain(PLAIN_LORE.boardLedger.overrun)
})

it('Mb92bcf769564ca56c3a4fec78b3a085a30832e8973c4c9d8d2c6169c919b1831', () => {
  expect(pressedOnAConfigRow(' ').clicks).toBe(1)
})

it('Mc8b650d98a86b0839e89b16b6b59ea5bb365020face4226e6edfddfb8303f15f', () => {
  expect(pressedOnAConfigRow('Enter').prevented).toBe(1)
})
