import type { Site } from '../../contract/factory/overlaps.js'
import type { DecisionRow } from '../../policy/decisions/decisions.js'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, describe, expect, it } from 'vitest'
import { ownerAllowed } from '../../../src/commands/intake/admit.js'
import { CONCEPTS } from '../../contract/factory/concepts.js'
import { findSites } from '../../contract/factory/overlaps.js'
import { Rejection } from '../../core/events/stored-event.js'
import { parseDecisions, projectDecisions } from '../../policy/decisions/decisions.js'
import { busOnFakeStore, decisionEventReadsOnFakeStore } from '../bus/bus-fake.js'
import { BusDecisions, decisionsSettler, recordDecision } from '../bus/decisions-on.js'
import { projectionsOnTheFake } from '../bus/merge-bench.js'

const DECISION_EVENT_READS = decisionEventReadsOnFakeStore(DatabaseSync, Rejection)
const { openBus, reduce } = busOnFakeStore(DatabaseSync, Rejection)

const REPO_ROOT = path.join(import.meta.dirname, '..', '..', '..')
const CONCEPT = CONCEPTS.find(concept => concept.id === 'owner-decisions')!

interface Carrier {
  path: string
  reason: string
}

const CARRIERS: readonly Carrier[] = []

const roots: string[] = []

afterEach(() => {
  for (const root of roots.splice(0))
    rmSync(root, { recursive: true, force: true })
})

function tempRoot(): string {
  const root = mkdtempSync(path.join(tmpdir(), 'decisions-seal-'))
  roots.push(root)
  return root
}

function sealOf(sites: readonly Site[], carriers: readonly Carrier[]): { outside: string[], stale: string[] } {
  const files = [...new Set(sites.map(site => site.file))]
  return {
    outside: files.filter(file => !carriers.some(carrier => carrier.path === file)),
    stale: carriers.filter(carrier => !files.includes(carrier.path)).map(carrier => carrier.path),
  }
}

function planted(files: Record<string, string>): string {
  const root = tempRoot()
  for (const tree of ['scripts', 'src'])
    mkdirSync(path.join(root, tree), { recursive: true })
  for (const [file, text] of Object.entries(files)) {
    mkdirSync(path.dirname(path.join(root, file)), { recursive: true })
    writeFileSync(path.join(root, file), text)
  }
  return root
}

const A_READ = 'const decisions = parseDecisions(readFileSync(decisionsFileOf(bus), \'utf8\'))\n'
const ALLOWANCE = 'разрешить понижение свидетеля #80 W1'
const WITNESS = 'the board renders the decisions'
const AT = new Date('2026-11-11T09:00:00.000Z')

describe('the decisions seal', () => {
  it('a read of the decisions outside policy/decisions is red', () => {
    expect(CONCEPT.owner).toBe('scripts/policy/decisions/')
    const root = planted({ 'scripts/nodes/planted.ts': A_READ, 'src/commands/planted.ts': 'db.prepare(\'SELECT text FROM decisions\')\n', 'scripts/policy/decisions/held.ts': A_READ })
    expect(sealOf(findSites(root, [CONCEPT]), []).outside).toEqual(['scripts/nodes/planted.ts', 'src/commands/planted.ts'])
    const real = sealOf(findSites(REPO_ROOT, [CONCEPT]), CARRIERS)
    expect(real.outside).toEqual([])
    expect(real.stale).toEqual([])
    expect(CARRIERS.filter(carrier => carrier.reason.trim() === '')).toEqual([])
  })

  it('a hand-added line in the markdown grants no witness downgrade', () => {
    const root = tempRoot()
    const bus = path.join(root, 'bus.db')
    const file = path.join(root, 'owner-decisions.md')
    writeFileSync(file, `# Owner decisions\n\n- D-7 · 2026-11-11 — [owner] ${ALLOWANCE} · card #80 · decisions:add\n`)
    const db = openBus(bus)
    try {
      decisionsSettler(db, file, () => AT, projectionsOnTheFake(), DECISION_EVENT_READS)()
      const decisions = new BusDecisions(db)
      expect(decisions.inForce()).toEqual([])
      expect(ownerAllowed(decisions, 80, [WITNESS], [WITNESS])).toBe(false)
      recordDecision(db, { ts: AT.toISOString(), decisionId: 8, text: `[owner] ${ALLOWANCE}`, cards: [80] }, DECISION_EVENT_READS)
      reduce(db, 'pending', projectionsOnTheFake())
      expect(ownerAllowed(decisions, 80, [WITNESS], [WITNESS])).toBe(true)
    }
    finally {
      db.close()
    }
  })

  it('a rebuild writes the line of a row once, and a line whose words the table does not hold is replaced', () => {
    const line = '- D-342 · 2026-11-01 — [owner] keep the duplicate out · decisions:add'
    const row: DecisionRow = { number: 342, text: '[owner] keep the duplicate out', cards: [], release: null, standing: false, until: null, written: true, recordedAt: '2026-11-01T00:00:00.000Z' }
    const older = '- D-342 · 2026-09-01 — [owner] an older word under a reused number · decisions:add'
    const spent = '- D-7 · 2026-10-01 — [owner] a spent word · decisions:add'
    for (const held of [[line], [spent, line], [spent, older]]) {
      const projected = projectDecisions([row], `# Owner decisions\n\n${held.join('\n')}\n`)
      expect(projected.refusals).toEqual([])
      expect(parseDecisions(projected.file).decisions.map(decision => [decision.number, decision.body])).toEqual([[342, '[owner] keep the duplicate out']])
    }
  })
})
