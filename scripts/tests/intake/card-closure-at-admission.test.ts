import type { ClosureRepository } from '../../intake/card-closure.js'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { parkingFileText } from '../../../src/card/parking.js'
import { GENERATED_FILES, GENERATED_ROWS, RATCHET_FILE, UNREGISTERED_TWINS } from '../../core/layout/generated-files.js'
import { admittedWithClosure, cardClosure, closureReaches, closureTheAnswerFollows, NEVER_IN_A_CLOSURE, recordedClosureOf, repositoryAt, RepositoryIndex, riskPathsOf, scopeOfBody, twinsOf } from '../../intake/card-closure.js'

function repositoryOf(texts: Record<string, string>): ClosureRepository {
  return { files: () => Object.keys(texts), read: file => texts[file] ?? null }
}

const TREE = repositoryOf({
  'scripts/window/beat/rule.ts': 'export const RULE = 1\n',
  'scripts/window/beat/beat-reader.ts': 'import { RULE } from \'./rule.js\'\nexport const READER = RULE\n',
  'scripts/window/beat/beat-view.ts': 'import { READER } from \'./beat-reader.js\'\nexport const VIEW = READER\n',
  'scripts/tests/window/beat/view.test.ts': 'import { VIEW } from \'../../../window/beat/beat-view.js\'\n',
  'scripts/tests/nodes/close/unrelated.test.ts': 'export {}\n',
  'scripts/window/far-away.ts': 'export const FAR = 1\n',
  'scripts/cli/board-page/live-cards.ts': 'export const LIVE = 1\n',
  'scripts/cli/board-page/ui-version.json': '{}\n',
  'src/commands/board/index.ts': 'export const BOARD = 1\n',
  'templates/ai/claude/scripts/construct/eddies-measure.mjs': 'export {}\n',
  '.claude/hooks/eddies-measure.mjs': 'export {}\n',
  'scripts/construct/eddies-measure.mjs': 'export {}\n',
  'scripts/nodes/merge/merge-executor.ts': 'export const PREFIX = \'\'\n',
  'scripts/contract/ratchet.ts': 'export {}\n',
  [RATCHET_FILE.path]: '{}\n',
})

const ONLY_THE_REGISTRY: readonly never[] = []

describe('the closure of a card\'s touches, computed at admission', () => {
  it('brings the generated twins whose sources the touches reach: contract/factory.json for scripts, the surface and the cli-help fixtures for src/commands, ui-version.json for the board page', () => {
    const scripts = cardClosure({ touches: ['scripts/window/beat/rule.ts'], creates: [], risk: null }, TREE).closure
    expect(scripts).toContain(GENERATED_FILES.factory.path)
    expect(scripts).not.toContain(GENERATED_FILES.surface.path)
    const board = cardClosure({ touches: ['src/commands/board/index.ts', 'scripts/cli/board-page/live-cards.ts'], creates: [], risk: null }, TREE).closure
    expect(board).toEqual(expect.arrayContaining([GENERATED_FILES.surface.path, 'tests/fixtures/cli-help/**', 'scripts/cli/board-page/ui-version.json']))
  })

  it('brings the module-files registry when the card creates a file, and not otherwise', () => {
    expect(cardClosure({ touches: ['scripts/window/far-away.ts'], creates: ['scripts/window/near.ts'], risk: null }, TREE).closure).toContain(GENERATED_FILES.moduleFiles.path)
    expect(cardClosure({ touches: ['scripts/window/far-away.ts'], creates: [], risk: null }, TREE).closure).not.toContain(GENERATED_FILES.moduleFiles.path)
  })

  it('brings the direct importers of a touched file, whose surface follows it, and not the importers of those', () => {
    const { closure } = cardClosure({ touches: ['scripts/window/beat/rule.ts'], creates: [], risk: null }, TREE)
    expect(closure).toContain('scripts/window/beat/beat-reader.ts')
    expect(closure).not.toContain('scripts/window/beat/beat-view.ts')
    expect(closure).not.toContain('scripts/window/far-away.ts')
  })

  it('brings every test that covers a touched file through its imports, and no other test', () => {
    const { closure } = cardClosure({ touches: ['scripts/window/beat/rule.ts'], creates: [], risk: null }, TREE)
    expect(closure).toContain('scripts/tests/window/beat/view.test.ts')
    expect(closure).not.toContain('scripts/tests/nodes/close/unrelated.test.ts')
  })

  it('brings the changeset, and leaves out what the touches already hold', () => {
    const { closure } = cardClosure({ touches: ['scripts/window/beat/rule.ts', 'scripts/window/beat/beat-reader.ts'], creates: [], risk: null }, TREE)
    expect(closure).toContain('.changeset/**')
    expect(closure).not.toContain('scripts/window/beat/beat-reader.ts')
    expect(cardClosure({ touches: ['scripts/window/far-away.ts', '.changeset/**'], creates: [], risk: null }, TREE).closure).not.toContain('.changeset/**')
  })

  it('brings the parity pair of a template file, and marks its .claude/hooks half as an owner-applied patch, outside the closure', () => {
    const { closure, ownerPlan } = cardClosure({ touches: ['templates/ai/claude/scripts/construct/eddies-measure.mjs'], creates: [], risk: null }, TREE)
    expect(ownerPlan).toContainEqual({ path: '.claude/hooks/eddies-measure.mjs', plan: 'owner-patch' })
    expect(closure).not.toContain('.claude/hooks/eddies-measure.mjs')
    expect(ownerPlan.map(entry => entry.path)).toContain('scripts/construct/eddies-measure.mjs')
  })

  it('marks the path an R1 risk line names as an owner merge, and keeps it out of the closure', () => {
    const risk = 'R1 — critical: a person decides it and a review reads it before it merges — the mechanism that reads the beat: scripts/window/beat/rule.ts'
    expect(riskPathsOf(risk)).toEqual(['scripts/window/beat/rule.ts'])
    expect(riskPathsOf(risk.replace('R1', 'R2'))).toEqual([])
    const { closure, ownerPlan } = cardClosure({ touches: ['scripts/window/beat/rule.ts'], creates: [], risk }, TREE)
    expect(ownerPlan).toEqual([{ path: 'scripts/window/beat/rule.ts', plan: 'owner-merge' }])
    expect(closure).not.toContain('scripts/window/beat/rule.ts')
    expect(cardClosure({ touches: ['scripts/window/beat/rule.ts'], creates: [], risk: null }, TREE).ownerPlan).toEqual([])
  })

  it('marks a path the owner boundary already holds as an owner merge, with no risk line needed', () => {
    expect(cardClosure({ touches: ['scripts/nodes/merge/merge-executor.ts'], creates: [], risk: null }, TREE).ownerPlan).toEqual([{ path: 'scripts/nodes/merge/merge-executor.ts', plan: 'owner-merge' }])
  })

  it('keeps every contract/ratchet.json row out of the closure, even where a twin would name the file', () => {
    const naming = [...twinsOf(ONLY_THE_REGISTRY), { path: RATCHET_FILE.path, sources: ['scripts/contract'] }, { path: GENERATED_FILES.knownViolations.path, sources: ['scripts'] }]
    const { closure, ownerPlan } = cardClosure({ touches: ['scripts/contract/ratchet.ts'], creates: [], risk: null }, TREE, naming)
    expect(closure).not.toContain(RATCHET_FILE.path)
    expect(closure).not.toContain(GENERATED_FILES.knownViolations.path)
    expect(ownerPlan.map(entry => entry.path)).not.toContain(RATCHET_FILE.path)
    expect(NEVER_IN_A_CLOSURE).toEqual([RATCHET_FILE.path, GENERATED_FILES.knownViolations.path])
  })

  it('reads its twins from every row of declarations/generated/ and the unregistered twins, one list', () => {
    expect(twinsOf(GENERATED_ROWS).map(twin => twin.path)).toEqual([...GENERATED_ROWS.map(row => row.path), ...UNREGISTERED_TWINS.map(twin => twin.path)])
  })

  it('answers whether a path lies inside a recorded closure, prefix entries included', () => {
    expect(closureReaches(['tests/fixtures/cli-help/**', 'contract/factory.json'], 'tests/fixtures/cli-help/board.txt')).toBe(true)
    expect(closureReaches(['contract/factory.json'], 'contract/surface.json')).toBe(false)
  })

  it('records the closure and the owner plan on the card.admitted of a parsed body, and leaves any other event as it is', () => {
    const text = parkingFileText({
      card: '#9001 closure-recorded [implement/construct/S/cheap/auto] · depends — · blocks —',
      branch: 'feat/closure-recorded',
      touches: ['scripts/window/beat/rule.ts'],
      continue: 'stop',
      who: 'shift',
      priority: 'p1',
      body: 'Read the beat.\n\nrisk: R1 — critical: the mechanism that reads the beat: scripts/window/beat/rule.ts',
    })
    const scope = scopeOfBody('9001.md', text)
    const index = new RepositoryIndex(TREE)
    const admitted = admittedWithClosure({ type: 'card.admitted', cardId: 9001, ts: '2026-12-11T00:00:00Z', dedupeKey: 'card.admitted:9001', payload: { text } }, () => index)
    expect(scope).not.toBeNull()
    expect(admitted.payload).toMatchObject(cardClosure(scope!, index))
    expect(admitted.payload.closure).toContain('scripts/window/beat/beat-reader.ts')
    expect(admitted.payload.ownerPlan).toEqual([{ path: 'scripts/window/beat/rule.ts', plan: 'owner-merge' }])
    const moved = { type: 'card.moved' as const, cardId: 9001, ts: '2026-12-11T00:00:00Z', dedupeKey: 'card.moved:9001', payload: { text } }
    expect(admittedWithClosure(moved, () => index)).toBe(moved)
    const unparsed = { type: 'card.admitted' as const, cardId: 9001, ts: '2026-12-11T00:00:00Z', dedupeKey: 'card.admitted:9001', payload: { text: 'no card here' } }
    expect(admittedWithClosure(unparsed, () => index)).toBe(unparsed)
  })

  it('reads a recorded closure back for the answer, which follows every path in it but a registered derived file, and an unreadable record as none', () => {
    const recorded = recordedClosureOf([GENERATED_FILES.factory.path, 'scripts/window/beat/beat-reader.ts'], [{ path: '.claude/hooks/eddies.mjs', plan: 'owner-patch' }])
    expect(recorded).toEqual({ closure: [GENERATED_FILES.factory.path, 'scripts/window/beat/beat-reader.ts'], ownerPlan: [{ path: '.claude/hooks/eddies.mjs', plan: 'owner-patch' }] })
    expect(closureTheAnswerFollows(recorded)).toEqual(['scripts/window/beat/beat-reader.ts'])
    expect(recordedClosureOf(undefined, [])).toBeNull()
    expect(recordedClosureOf(['a.ts'], [{ path: 'b.ts', plan: 'owner-wave' }])).toBeNull()
    expect(recordedClosureOf(['a.ts', 7], [])).toBeNull()
    expect(closureTheAnswerFollows(null)).toEqual([])
  })
  it('a root git cannot list reads as an empty listing, so admission there records a closure of only what follows the touches by name', () => {
    const root = mkdtempSync(path.join(tmpdir(), 'closure-no-git-'))
    try {
      writeFileSync(path.join(root, 'rule.ts'), 'export const RULE = 1\n')
      const repository = repositoryAt(root)
      expect(repository.files()).toEqual([])
      expect(repository.read('rule.ts')).toBe('export const RULE = 1\n')
      expect(repository.read('missing.ts')).toBeNull()
    }
    finally {
      rmSync(root, { recursive: true, force: true })
    }
  })
})
