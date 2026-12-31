/* eslint-disable test/prefer-lowercase-title -- card #3623 asks each title to be the id of its mutation */
import type { DaemonObjectCost } from '../../../src/commands/cost/daemon.js'
import type { EddiesSummary } from '../../../src/commands/cost/eddies.js'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { expect, it, vi } from 'vitest'
import { readDaemonObjects } from '../../../src/commands/cost/daemon.js'
import { EDDIES_JOURNAL_FILE, EDDIES_STATE_DIR } from '../../../src/commands/cost/eddies.js'
import { printCost } from '../../../src/commands/cost/report.js'
import { labelledAgentCost, labelledAgentTokens } from '../../../src/commands/cost/source.js'
import { createUi } from '../../../src/ui/console.js'
import { PLAIN_LORE } from '../../../src/ui/lore/plain.js'
import { resolveTheme } from '../../../src/ui/theme.js'

vi.mock('../../../src/commands/cost/source.js', { spy: true })

type RecordedEddies = Extract<EddiesSummary, { status: 'recorded' }>

const RUN = 'run-1'
const OBJECT = 'alpha'
const OBJECT_WITHOUT_AGENT: DaemonObjectCost = { run: RUN, object: OBJECT, verdict: 'unobserved', agent: null, tokens: null, steps: [] }
const LABELS_WITHOUT_AGENT = ['prepare', 'verdict', 'unobserved', 'triage'].map(step => `${step}:${RUN}:${OBJECT}`)
const SESSION = { session: 'sess-a', spent: 2400000, limit: 3000000, at: '2026-12-29T10:00:00.000Z' }
const NOTHING_UNREAD: RecordedEddies = { status: 'recorded', measured: null, unreadStates: 0, sessions: [], malformed: [] }

function objectsOfAnEvidenceWithoutAgent(): DaemonObjectCost[] {
  const root = mkdtempSync(path.join(tmpdir(), 'construct-cost-3623-'))
  try {
    const evidence = path.join(root, '.construct', 'daemon', RUN, OBJECT)
    mkdirSync(evidence, { recursive: true })
    writeFileSync(path.join(evidence, 'evidence.json'), JSON.stringify({ verdict: 'unobserved', agent: null }))
    vi.mocked(labelledAgentCost).mockClear()
    vi.mocked(labelledAgentTokens).mockClear()
    return readDaemonObjects(root, path.join(root, 'projects'))
  }
  finally {
    rmSync(root, { recursive: true, force: true })
  }
}

function printedLines(eddies: RecordedEddies): string[] {
  const out: string[] = []
  const ui = createUi(resolveTheme({ plain: true }), chunk => out.push(chunk))
  printCost(ui, { status: 'ok', runtime: 'claude-code', version: '0', turns: { status: 'not recorded' }, eddies }, false)
  return out.join('').split('\n')
}

function warningsIn(eddies: RecordedEddies): string[] {
  return printedLines(eddies).filter(line => line.startsWith('[warn]'))
}

function expectOnlyTheMalformedLineWarned(): void {
  const eddies = { ...NOTHING_UNREAD, malformed: [{ line: 4, reason: 'not JSON' }] }
  expect(warningsIn(eddies)).toEqual([expect.stringContaining(PLAIN_LORE.eddiesMalformed(1))])
}

function expectOnlyTheUnreadStateWarned(): void {
  const eddies = { ...NOTHING_UNREAD, unreadStates: 1 }
  expect(warningsIn(eddies)).toEqual([expect.stringContaining(PLAIN_LORE.eddiesUnreadStates(1, EDDIES_STATE_DIR))])
}

it('Mbaab7d65129e9b4674c5bf7d92937d9177d717aef8e109b3cf6aa08e7a68918b', () => {
  expect(objectsOfAnEvidenceWithoutAgent()).toEqual([OBJECT_WITHOUT_AGENT])
  expect(vi.mocked(labelledAgentCost).mock.calls.map(([, label]) => label)).toEqual(LABELS_WITHOUT_AGENT)
})

it('M2e6d86aab07e6380c683afb43083d781c6a036d6aefc4d907b9bafa7c4cc6a5e', () => {
  expect(objectsOfAnEvidenceWithoutAgent()).toEqual([OBJECT_WITHOUT_AGENT])
  expect(labelledAgentTokens).not.toHaveBeenCalled()
})

it('M225d9d8593dda5866baf1f7cacb3c4ead30c660fe2848b242908e73d6228b324', () => {
  const lines = printedLines({ ...NOTHING_UNREAD, sessions: [SESSION] })
  expect(lines).toContain(PLAIN_LORE.eddiesSessions(1))
  expect(lines).not.toContain(PLAIN_LORE.eddiesNoSessions(EDDIES_JOURNAL_FILE))
})

it('M08dff1cea6c25cdaff809d9bd24cf855063a7a282a086ec07913fb5c9822205f', () => {
  expectOnlyTheMalformedLineWarned()
})

it('M7a21054890fcf36d658ce69b308e12a73838d9fcde115d26c6a3f9803639c4bf', () => {
  expectOnlyTheMalformedLineWarned()
})

it('M18d1eb8c5a89bd12371c3ef63c915790705e482f06bf767397b5cef9d0b6627c', () => {
  expectOnlyTheUnreadStateWarned()
})

it('M6a70a1d6e68495f9e4cd0e1aa8fcf82986a0ec8f0662661c326dd04ffc454a97', () => {
  expectOnlyTheUnreadStateWarned()
})
