import type { AdmitResult, JournalledIntake } from '../../../src/commands/intake/admit.js'
import type { CardEventPort } from '../../../src/commands/intake/index.js'
import type { LiveCard, SettledTouches } from '../../../src/commands/intake/settle-touches.js'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { CARD_ADMITTED } from '../../../scripts/core/events.js'
import { GENERATED_FILES } from '../../../scripts/core/factory-paths.js'
import { CONCEPT_RULES, conceptWidening } from '../../../scripts/nodes/launch/tree-pr.js'
import { importersOf } from '../../../src/card/covering-tests.js'
import { runAdmit } from '../../../src/commands/intake/admit.js'
import { DirectoryFacts } from '../../../src/commands/intake/facts.js'
import { areaOf, IMPORTER_REASON, importsOf, MODULE_FILES_REASON, NAMED_TARGET_REASON, retiredWideningOf, SEAM_AREAS, seamRefusal, settleTouches, SHARED_REASON, TEST_SUPPORT_REASON } from '../../../src/commands/intake/settle-touches.js'

const roots: string[] = []

afterEach(() => {
  for (const root of roots.splice(0))
    rmSync(root, { recursive: true, force: true })
})

interface StopFixture {
  card: number
  tree: Record<string, string>
  touches: string[]
  creates?: string[]
  body?: string
  gets: string[]
  launch?: string[]
  reasons?: string[]
  cut?: string[]
  live?: LiveCard[]
  shared?: Record<string, string>
  left?: string
}

const SLICE_BODY = 'This slice: move every import, type-only included, of scripts/core/card-readings.ts out of the source files in the touches onto the module contract the cli/board slice adds (`busCardReads(db): CardReads`, types in scripts/core/card-reads.ts).'
const CARD_READINGS_IMPORT = 'import { cardContract } from \'../core/card-readings.js\'\n'
const CARD_READS_TREE = { 'scripts/core/card-readings.ts': '', 'scripts/core/card-reads.ts': '', 'scripts/core/bus-readings.ts': '' }

const TOUCH_STOPS: Record<number, StopFixture> = {
  16537229: {
    card: 2526,
    tree: {
      'scripts/nodes/launch/launch-worker.ts': '',
      'scripts/nodes/launch/continuation.ts': '',
      'scripts/nodes/launch/overlap.ts': '',
      'scripts/nodes/launch/launch-candidates.ts': '',
      'scripts/nodes/launch/header.md': '',
      'scripts/nodes/launch/launch-root.ts': 'import type { LaunchNodeParts } from \'./launch-worker.js\'\nimport { builtHandoff } from \'./continuation.js\'\n',
      'scripts/nodes/launch/launch-starter.ts': 'import type { NextCardDecision } from \'./overlap.js\'\n',
      'scripts/core/order/overlap.ts': '',
      'scripts/ports/client/claude/adapter.ts': '',
    },
    touches: ['scripts/nodes/launch/launch-worker.ts', 'scripts/nodes/launch/continuation.ts', 'scripts/nodes/launch/launch-candidates.ts', 'scripts/nodes/launch/overlap.ts', 'scripts/nodes/launch/header.md', 'scripts/core/order/overlap.ts'],
    gets: [],
    launch: ['scripts/nodes/launch/launch-root.ts', 'scripts/nodes/launch/launch-starter.ts'],
    left: 'the client adapter imports no touched file and the composition model is always high: those stay the window\'s and the owner\'s',
  },
  16537257: {
    card: 2603,
    tree: {
      'src/commands/board/goal.ts': '',
      'src/commands/cost/bus.ts': '',
      'scripts/intake/bus-intake.ts': '',
      'scripts/supervisor/heartbeat.ts': '',
      'scripts/window/board.ts': '',
      'scripts/nodes/close/close-executor.ts': '',
      'scripts/policy/decisions/read.ts': '',
      'scripts/core/card-readings.ts': '',
    },
    touches: ['src/commands/board/goal.ts', 'src/commands/cost/bus.ts', 'scripts/intake/bus-intake.ts', 'scripts/supervisor/heartbeat.ts', 'scripts/window/board.ts', 'scripts/nodes/close/close-executor.ts', 'scripts/policy/decisions/read.ts', 'scripts/core/card-readings.ts'],
    gets: [],
    cut: ['src/commands/board', 'src/commands/cost', 'scripts/intake', 'scripts/supervisor', 'scripts/window', 'scripts/nodes', 'scripts/policy', 'scripts/core'],
  },
  16540926: {
    card: 2637,
    tree: {
      'src/commands/board/goal.ts': '',
      'src/commands/board/index.ts': '',
      'src/commands/board/bus.ts': 'import type { Goal } from \'./goal.js\'\nimport { goalOf } from \'./goal.js\'\n',
    },
    touches: ['src/commands/board/goal.ts', 'src/commands/board/index.ts'],
    gets: [],
    launch: ['src/commands/board/bus.ts'],
    left: 'declarations/may-use/commands.json is a may_use edge, an architecture declaration nothing in the tree implies',
  },
  16569567: {
    card: 2638,
    tree: {
      'src/commands/cost/bus.ts': '',
      'src/commands/cost/ledger.ts': '',
      'tests/cost-cheap.test.ts': 'import { readBusTasks } from \'../src/commands/cost/bus.js\'\nimport { busCard, writeBus } from \'./cost-bus.js\'\n',
      'tests/cost-bus.ts': 'export function busCard() {}\n',
    },
    touches: ['src/commands/cost/bus.ts', 'src/commands/cost/ledger.ts'],
    gets: [],
    launch: ['tests/cost-bus.ts'],
  },
  16578711: {
    card: 2640,
    tree: { ...CARD_READS_TREE, 'scripts/supervisor/heartbeat.ts': CARD_READINGS_IMPORT },
    touches: ['scripts/supervisor/heartbeat.ts'],
    body: SLICE_BODY,
    live: [{ id: 2637, touches: ['scripts/core/card-reads.ts', 'src/commands/board/goal.ts'] }, { id: 2603, touches: ['scripts/core/card-readings.ts'] }],
    gets: ['scripts/core/card-reads.ts'],
    reasons: [NAMED_TARGET_REASON],
    shared: { 'scripts/core/card-reads.ts': '#2637' },
  },
  16579226: {
    card: 2641,
    tree: { ...CARD_READS_TREE, 'scripts/window/board.ts': CARD_READINGS_IMPORT },
    touches: ['scripts/window/board.ts'],
    body: SLICE_BODY,
    gets: ['scripts/core/card-reads.ts'],
    reasons: [NAMED_TARGET_REASON],
    left: 'scripts/core/bus-readings.ts is neither named nor an importer: its new reads are a design choice of the slice',
  },
  16586533: {
    card: 2642,
    tree: { ...CARD_READS_TREE, 'scripts/nodes/close/close-executor.ts': CARD_READINGS_IMPORT.replace('../core', '../../core') },
    touches: ['scripts/nodes/close/close-executor.ts'],
    body: SLICE_BODY,
    gets: ['scripts/core/card-reads.ts'],
    reasons: [NAMED_TARGET_REASON],
  },
  16581373: {
    card: 2643,
    tree: {
      'scripts/policy/decisions/index.ts': '',
      'scripts/policy/decisions/read.ts': '',
      'scripts/policy/decisions/wait-folds.ts': 'import type { DecisionEventReads } from \'./index.js\'\nimport { waitsTheDecisionNames } from \'./index.js\'\n',
      'scripts/supervisor/composition.ts': 'import { recordDecision } from \'../policy/decisions/index.js\'\n',
    },
    touches: ['scripts/policy/decisions/read.ts', 'scripts/policy/decisions/index.ts'],
    gets: [],
    launch: ['scripts/policy/decisions/wait-folds.ts'],
    left: 'scripts/supervisor/composition.ts imports index.ts from another area; widening across the seam stays the window\'s call (D-441)',
  },
}

const OTHER_STOPS: Record<number, string> = {
  16537050: '#2604 asks to be closed as folded into another batch: no touch is missing',
  16549125: '#2637 boundary lists in .dependency-cruiser.mjs and tests/delivery-boundary.test.ts: the classifier refused an oversight edit',
  16550275: '#2637 the same boundary lists: the owner\'s word, not a touch',
  16550421: '#2637 the same boundary lists',
  16550588: '#2637 the same boundary lists',
  16550704: '#2637 the same boundary lists',
  16550768: '#2526 an amend dropped the touches the first admission held; the window chose them',
  16550863: '#2637 the same boundary lists',
  16551076: '#2637 a ratchet row would grow; the bus answers it from D-1019',
  16562404: '#2637 where the card-table SQL lives: a design question',
  16571922: '#2639 importers of cardContract across eleven files in four areas: the cross-area widening is the window\'s',
  16582169: '#2526 a ratchet row would grow; the bus answers it from D-1019',
  16601846: '#2673 a ratchet row would grow; the bus answers it from D-1019',
  16602101: '#2673 which witness files carry the proof: a contract choice',
}

const TODAYS_QUESTION_AGENT_STOPS = [16537050, 16537229, 16537257, 16540926, 16549125, 16550275, 16550421, 16550588, 16550704, 16550768, 16550863, 16551076, 16562404, 16569567, 16571922, 16578711, 16579226, 16581373, 16582169, 16586533, 16601846, 16602101]

function treeOf(files: Record<string, string>): DirectoryFacts {
  const root = mkdtempSync(path.join(tmpdir(), 'settle-touches-'))
  roots.push(root)
  for (const [file, text] of Object.entries(files)) {
    mkdirSync(path.dirname(path.join(root, file)), { recursive: true })
    writeFileSync(path.join(root, file), text)
  }
  return new DirectoryFacts(root, '')
}

function settled(fixture: StopFixture): SettledTouches {
  return settleTouches({ touches: fixture.touches, creates: fixture.creates ?? [], body: fixture.body ?? '' }, treeOf(fixture.tree), fixture.live)
}

describe('intake settles the touches of today\'s question.agent stops before launch', () => {
  it('has one row for every question.agent stop of 2026-12-02, in one table only', () => {
    const rows = [...Object.keys(TOUCH_STOPS), ...Object.keys(OTHER_STOPS)].map(Number).sort((a, b) => a - b)
    expect(rows).toEqual(TODAYS_QUESTION_AGENT_STOPS)
  })

  for (const [stop, fixture] of Object.entries(TOUCH_STOPS)) {
    it(`stop ${stop} of #${fixture.card} gets the touches or the cut it lacked`, () => {
      const result = settled(fixture)
      for (const file of fixture.gets)
        expect(result.touches).toContain(file)
      expect(result.widened.map(entry => entry.now).sort()).toEqual([...fixture.gets].sort())
      expect([...new Set(result.widened.map(entry => entry.reason))]).toEqual(fixture.reasons ?? [])
      expect(Object.fromEntries(result.shared.map(entry => [entry.now, entry.reason]))).toEqual(Object.fromEntries(Object.entries(fixture.shared ?? {}).map(([file, cards]) => [file, `shared with ${cards}: ${SHARED_REASON}`])))
      const refusal = seamRefusal(fixture.card, result)
      if (fixture.cut === undefined) {
        expect(refusal).toBeNull()
      }
      else {
        expect([...result.slices.keys()].sort()).toEqual([...fixture.cut].sort())
        expect(refusal).toContain(`#${fixture.card} crosses the seam`)
      }
    })
  }

  it('an importer and a test helper that intake leaves out are widened by launch when the change edits them', () => {
    const left = Object.entries(TOUCH_STOPS).filter(([, fixture]) => fixture.launch !== undefined)
    expect(left.map(([stop]) => Number(stop)).sort((a, b) => a - b)).toEqual([16537229, 16540926, 16569567, 16581373])
    for (const [, fixture] of left) {
      const edited = fixture.launch!
      expect(settled(fixture).touches.filter(file => edited.includes(file))).toEqual([])
      const importers = importersOf(Object.keys(fixture.tree), file => fixture.tree[file] ?? null)
      const concept = { touches: fixture.touches, creates: fixture.creates ?? [], ownerPath: () => false }
      expect(conceptWidening(edited, concept, CONCEPT_RULES, { importers: () => importers, added: () => new Set() })).toEqual({ widened: edited, outside: [] })
    }
  })
})

describe('settleTouches', () => {
  it('adds the module registry when the card creates a file, and not for a changeset alone', () => {
    const registry = GENERATED_FILES.moduleFiles.path
    const tree = treeOf({ [registry]: '{}', 'src/a.ts': '' })
    const created = settleTouches({ touches: ['src/a.ts'], creates: ['src/b.ts'], body: '' }, tree)
    expect(created.widened).toEqual([{ field: 'touches', was: '(absent)', now: registry, reason: MODULE_FILES_REASON }])
    const changeset = settleTouches({ touches: ['src/a.ts'], creates: ['.changeset/x.md'], body: '' }, tree)
    expect(changeset.widened).toEqual([])
  })

  it('adds no file that imports a touched file, beside it or under a prefix touch', () => {
    const tree = treeOf({ 'src/x/a.ts': '', 'src/x/b.ts': 'import { a } from \'./a.js\'\n', 'src/x/a.test.ts': 'import { a } from \'./a.js\'\n' })
    expect(settleTouches({ touches: ['src/x/**', 'src/x/a.ts'], creates: [], body: '' }, tree).widened).toEqual([])
    expect(settleTouches({ touches: ['src/x/a.ts'], creates: [], body: '' }, tree)).toMatchObject({ touches: ['src/x/a.ts'], widened: [] })
  })

  it('takes out a touch a retired widening line added, and the path of no other line', () => {
    const tree = treeOf({ 'src/x/a.ts': '', 'src/x/b.ts': '', 'tests/h.ts': '', 'src/x/c.ts': '', 'src/x/d.ts': '' })
    const body = [
      'Do the thing.',
      `corrected: touches — (absent) → src/x/b.ts — ${IMPORTER_REASON}`,
      `corrected: touches — (absent) → tests/h.ts — ${TEST_SUPPORT_REASON}`,
      `A person quotes corrected: touches — (absent) → src/x/c.ts — ${IMPORTER_REASON}`,
      `corrected: touches — (absent) → src/x/d.ts — ${TEST_SUPPORT_REASON} and more`,
    ].join('\n')
    const result = settleTouches({ touches: ['src/x/a.ts', 'src/x/b.ts', 'tests/h.ts', 'src/x/c.ts', 'src/x/d.ts'], creates: [], body }, tree)
    expect(result.touches).toEqual(['src/x/a.ts', 'src/x/c.ts', 'src/x/d.ts'])
    expect([...result.slices.values()].flat()).toEqual(['src/x/a.ts', 'src/x/c.ts', 'src/x/d.ts'])
  })

  it('names no retired path as shared, though a live card touches it', () => {
    const tree = treeOf({ 'src/x/a.ts': '', 'src/x/b.ts': '' })
    const body = `corrected: touches — (absent) → src/x/b.ts — ${IMPORTER_REASON}`
    const live = [{ id: 9, touches: ['src/x/a.ts', 'src/x/b.ts'] }]
    expect(settleTouches({ touches: ['src/x/a.ts', 'src/x/b.ts'], creates: [], body }, tree, live).shared.map(entry => entry.now)).toEqual(['src/x/a.ts'])
  })

  it('still widens to a target named after onto that only a retired touch imports', () => {
    const tree = treeOf({ 'src/x/a.ts': '', 'src/x/b.ts': 'import { t } from \'../t.js\'\n', 'src/t.ts': '' })
    const body = `Move the reads onto src/t.ts.\ncorrected: touches — (absent) → src/x/b.ts — ${IMPORTER_REASON}`
    expect(settleTouches({ touches: ['src/x/a.ts', 'src/x/b.ts'], creates: [], body }, tree)).toMatchObject({ touches: ['src/x/a.ts', 'src/t.ts'], widened: [{ field: 'touches', was: '(absent)', now: 'src/t.ts', reason: NAMED_TARGET_REASON }] })
  })

  it('reads a retired widening only from a whole line with one path and one of the two retired reasons', () => {
    expect(retiredWideningOf(`corrected: touches — (absent) → src/b.ts — ${IMPORTER_REASON}`)).toBe('src/b.ts')
    expect(retiredWideningOf(`corrected: touches — (absent) → tests/h.ts — ${TEST_SUPPORT_REASON}`)).toBe('tests/h.ts')
    expect(retiredWideningOf(`corrected: touches — (absent) → src/b.ts — ${NAMED_TARGET_REASON}`)).toBeNull()
    expect(retiredWideningOf(`corrected: touches — src/a.ts → src/b.ts — ${IMPORTER_REASON}`)).toBeNull()
    expect(retiredWideningOf(`corrected: touches — (absent) → src/b.ts and src/c.ts — ${IMPORTER_REASON}`)).toBeNull()
    expect(retiredWideningOf(`corrected: touches — (absent) →  — ${IMPORTER_REASON}`)).toBeNull()
    expect(retiredWideningOf(` corrected: touches — (absent) → src/b.ts — ${IMPORTER_REASON}`)).toBeNull()
    expect(retiredWideningOf(`corrected: touches — (absent) → src/b.ts — ${IMPORTER_REASON} `)).toBeNull()
  })

  it('widens to a file the text names as the target the change moves onto, and to nothing it names for context', () => {
    const tree = treeOf({ 'src/a.ts': '', 'src/b/target.ts': '', 'src/c/pattern.ts': '' })
    const body = 'Follow the pattern in src/c/pattern.ts. Move the reads onto the contract in src/b/target.ts.\nLater src/c/pattern.ts again.'
    expect(settleTouches({ touches: ['src/a.ts'], creates: [], body }, tree).widened.map(entry => entry.now)).toEqual(['src/b/target.ts'])
  })

  it('does not widen to a target the card creates, a test, or a path that is absent, even when the text moves onto them', () => {
    const tree = treeOf({ 'src/a.ts': '', 'src/new.ts': '', 'scripts/tests/t.test.ts': '' })
    const body = 'Move onto src/new.ts, scripts/tests/t.test.ts and src/gone.ts.'
    expect(settleTouches({ touches: ['src/a.ts'], creates: ['src/new.ts'], body }, tree).widened.map(entry => entry.now)).toEqual([])
    expect(settleTouches({ touches: ['src/a.ts'], creates: [], body }, tree).widened.map(entry => entry.now)).toEqual(['src/new.ts'])
  })

  it('adds no importer from a nested directory or a declaration file', () => {
    const tree = treeOf({ 'src/x/a.ts': '', 'src/x/sub/c.ts': 'import { a } from \'../a.js\'\n', 'src/x/types.d.ts': 'import type { A } from \'./a.js\'\n' })
    expect(settleTouches({ touches: ['src/x/a.ts'], creates: [], body: '' }, tree).widened).toEqual([])
  })

  it('reads no importers for a touch that does not exist yet', () => {
    const tree = treeOf({ 'src/x/b.ts': 'import { n } from \'./new.js\'\n' })
    expect(settleTouches({ touches: ['src/x/new.ts'], creates: [], body: '' }, tree).widened).toEqual([])
  })

  it('never adds a test file a covering test imports', () => {
    const tree = treeOf({ 'src/a.ts': '', 'tests/a.test.ts': 'import { a } from \'../src/a.js\'\nimport { b } from \'./b.test.js\'\n', 'tests/b.test.ts': '' })
    expect(settleTouches({ touches: ['src/a.ts'], creates: [], body: '' }, tree).widened).toEqual([])
  })

  it('names a file a live card holds, under a prefix too, and no contract, declaration or changeset touch', () => {
    const tree = treeOf({ 'src/x/a.ts': '' })
    const touches = ['contract/ratchet.json', '.changeset/**', 'declarations/modules/x.json', 'src/x/a.ts']
    const live = [{ id: 9, touches: ['src/x/**'] }, { id: 3, touches }, { id: 4, touches: ['src/y.ts'] }]
    expect(settleTouches({ touches, creates: [], body: '' }, tree, live).shared).toEqual([{ field: 'touches', was: 'src/x/a.ts', now: 'src/x/a.ts', reason: `shared with #9, #3: ${SHARED_REASON}` }])
  })

  it('names a file a live card holds exactly under the card\'s own prefix touch', () => {
    const tree = treeOf({ 'src/x/a.ts': '' })
    expect(settleTouches({ touches: ['src/x/**'], creates: [], body: '' }, tree, [{ id: 7, touches: ['src/x/a.ts'] }]).shared).toEqual([{ field: 'touches', was: 'src/x/**', now: 'src/x/**', reason: `shared with #7: ${SHARED_REASON}` }])
  })

  it('ends the onto-sentence at its period, so a context path later on the same line is not widened', () => {
    const tree = treeOf({ 'src/a.ts': '', 'src/b/t.ts': '', 'src/c/p.ts': '' })
    const body = 'Move onto src/b/t.ts. See src/c/p.ts for the pattern.'
    expect(settleTouches({ touches: ['src/a.ts'], creates: [], body }, tree).widened.map(entry => entry.now)).toEqual(['src/b/t.ts'])
  })

  it('ends the onto-sentence at the end of its line, so a context path on the next line is not widened', () => {
    const tree = treeOf({ 'src/a.ts': '', 'src/b/t.ts': '', 'src/c/p.ts': '' })
    const body = 'Move the reads onto src/b/t.ts\nSee src/c/p.ts.'
    expect(settleTouches({ touches: ['src/a.ts'], creates: [], body }, tree).widened.map(entry => entry.now)).toEqual(['src/b/t.ts'])
  })

  it('counts the seam on the card\'s own touches, not on the files it was widened with', () => {
    const tree = treeOf({ 'src/a/x.ts': '', 'src/b/t.ts': '', 'src/c/t.ts': '', 'src/d/t.ts': '', 'src/e/t.ts': '' })
    const body = 'Move onto src/b/t.ts, src/c/t.ts, src/d/t.ts and src/e/t.ts.'
    const result = settleTouches({ touches: ['src/a/x.ts'], creates: [], body }, tree)
    expect(result.widened).toHaveLength(4)
    expect(seamRefusal(1, result)).toBeNull()
  })

  it('adds no helper of a covering test, and never the test itself', () => {
    const tree = treeOf({ 'src/a.ts': '', 'tests/a.test.ts': 'import { a } from \'../src/a.js\'\nimport { h } from \'./helper.js\'\n', 'tests/b.test.ts': 'import { a } from \'../src/a.js\'\nimport { h } from \'./helper.js\'\n', 'tests/helper.ts': '' })
    expect(settleTouches({ touches: ['src/a.ts'], creates: [], body: '' }, tree).widened).toEqual([])
  })

  it('cuts only past the seam limit', () => {
    const areas = ['src/a/x.ts', 'src/b/x.ts', 'scripts/c/x.ts', 'scripts/d/x.ts', 'scripts/e/x.ts']
    const tree = treeOf(Object.fromEntries(areas.map(file => [file, ''])))
    expect(seamRefusal(1, settleTouches({ touches: areas.slice(0, SEAM_AREAS), creates: [], body: '' }, tree))).toBeNull()
    expect(seamRefusal(1, settleTouches({ touches: areas, creates: [], body: '' }, tree))).toBe(`#1 crosses the seam: its touches reach 5 code areas, more than ${SEAM_AREAS} one session holds; cut it at the seam into one card per area, each with its own tests and changeset: (1) src/a: src/a/x.ts; (2) src/b: src/b/x.ts; (3) scripts/c: scripts/c/x.ts; (4) scripts/d: scripts/d/x.ts; (5) scripts/e: scripts/e/x.ts. Nothing was admitted.`)
  })
})

const LIVE = '#95 live-card [implement/runner/S/cheap/owner] · depends — · blocks —'
const SHARING = '#80 sharing-card [implement/runner/S/cheap/owner] · depends — · blocks —'
const SHARING_WAITING = '#82 sharing-waiting-card [implement/runner/S/cheap/owner] · depends #81 · blocks —'
const UNMERGED = '#81 unmerged-card [implement/runner/S/cheap/owner] · depends — · blocks —'

function parkedText(card: string, touches: string): string {
  return `card: ${card}\nbranch: feat/card-${card.slice(1, 3)}\ntouches: ${touches}\ncontinue: stop\nwho: shift\n\nDo the thing.\n`
}

interface SharingWorld { repo: string, parking: string, journal: Map<number, JournalledIntake>, admitted: Record<string, unknown>[], cards: Map<string, string> }

function sharingWorld(): SharingWorld {
  const root = mkdtempSync(path.join(tmpdir(), 'settle-admit-'))
  roots.push(root)
  const repo = path.join(root, 'repo')
  mkdirSync(path.join(repo, 'src', 'board'), { recursive: true })
  writeFileSync(path.join(repo, 'src', 'board', 'run.ts'), '')
  const journal = new Map<number, JournalledIntake>([[95, { card: LIVE, bodySha: undefined, ts: '2026-12-01T00:00:00.000Z', confirmation: 'none', source: 'admit', text: parkedText(LIVE, 'src/board/run.ts'), event: 1 }]])
  return { repo, parking: path.join(root, 'parking'), journal, admitted: [], cards: new Map([['95', 'queued']]) }
}

function parkIn(w: SharingWorld, card: string): string {
  mkdirSync(w.parking, { recursive: true })
  const file = path.join(w.parking, `${card.slice(1, 3)}.md`)
  writeFileSync(file, parkedText(card, 'src/board/run.ts'))
  return file
}

function admitIn(w: SharingWorld, file: string): AdmitResult {
  const events: CardEventPort = (event) => {
    if (event.type !== CARD_ADMITTED)
      return
    w.admitted.push(event.payload)
    w.journal.set(event.cardId, { ...event.payload, ts: event.ts, event: w.journal.size + 1 } as JournalledIntake)
  }
  return runAdmit({ file, dir: w.repo, dryRun: false, autoConfirm: false, parkingRoot: w.parking, events, admissions: id => w.journal.get(id) ?? null, cardStates: () => w.cards }, () => new Date('2026-12-02T00:00:00.000Z'))
}

describe('a shared-with note at admission', () => {
  it('replays a recorded card whose confirmation is missing at confirmation none, not behind a token', () => {
    const w = sharingWorld()
    const file = parkIn(w, SHARING)
    expect(admitIn(w, file).status).toBe('admitted')
    expect(w.admitted.at(-1)).toMatchObject({ confirmation: 'none', corrections: [expect.stringContaining(`shared with #95: ${SHARED_REASON}`)] })
    const { confirmation: _dropped, ...withoutConfirmation } = w.journal.get(80)!
    w.journal.set(80, withoutConfirmation as JournalledIntake)
    expect(admitIn(w, file).status).toBe('alreadyAdmitted')
    expect(w.admitted).toHaveLength(2)
    expect(w.admitted.at(-1)).toMatchObject({ confirmation: 'none' })
  })

  it('admits a card with an unmerged depends that only shares a file with a live card, and does not return it as waiting', () => {
    const w = sharingWorld()
    parkIn(w, UNMERGED)
    w.cards.set('81', 'queued')
    const result = admitIn(w, parkIn(w, SHARING_WAITING))
    expect(result.status).toBe('admitted')
    expect(w.admitted.at(-1)).toMatchObject({ confirmation: 'none', corrections: [expect.stringContaining(`shared with #95: ${SHARED_REASON}`)] })
  })
})

describe('the pieces of a settlement', () => {
  it('reads the area of a touch', () => {
    expect(areaOf('src/commands/intake/admit.ts')).toBe('src/commands/intake')
    expect(areaOf('src/commands/board/**')).toBe('src/commands/board')
    expect(areaOf('src/card/grammar.ts')).toBe('src/card')
    expect(areaOf('scripts/nodes/launch/launch-root.ts')).toBe('scripts/nodes')
    expect(areaOf('scripts/tests/intake/x.test.ts')).toBeNull()
    expect(areaOf('tests/cost-bus.ts')).toBeNull()
    expect(areaOf('src/x.test.ts')).toBeNull()
    expect(areaOf('contract/module-files.json')).toBeNull()
  })

  it('resolves relative imports, static and dynamic, to their source files', () => {
    const text = 'import a from \'./a.js\'\nimport type { B } from "../b/b.js"\nexport { c } from \'./c.mjs\'\nawait import(\'./d.js\')\nimport \'node:fs\'\n'
    expect(importsOf('src/x/y.ts', text)).toEqual(['src/x/a.ts', 'src/b/b.ts', 'src/x/c.mts', 'src/x/d.ts'])
  })
})
