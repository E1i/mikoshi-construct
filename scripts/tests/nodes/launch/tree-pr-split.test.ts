import type { CardConcept } from '../../../nodes/launch/tree-pr-widening.js'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { riskReading } from '../../../../src/card/risk.js'
import { FACTORY_FORMER_FOLDERS } from '../../../core/layout/factory-paths.js'
import { matrixCountLineOf, unselectedGap } from '../../../nodes/launch/tree-pr-format.js'
import { CONCEPT_RULES, conceptWidening, widenedPaths } from '../../../nodes/launch/tree-pr-widening.js'

const REPO_ROOT = path.resolve(import.meta.dirname, '../../../..')
const LAUNCH = 'scripts/nodes/launch'
const PARTS = ['tree-pr.ts', 'tree-pr-widening.ts', 'tree-pr-format.ts']
const MOST_LINES = 700
const RE_EXPORT = /^export (?:type )?(?:\{|\*)/m

const TOUCH = 'scripts/core/touched.ts'
const IMPORTED = 'scripts/core/imported.ts'
const OWNED = 'scripts/core/owned.ts'
const CONCEPT: CardConcept = { touches: [TOUCH], creates: [], ownerPath: file => file === OWNED }

function sourceOf(part: string): string {
  return readFileSync(path.join(REPO_ROOT, LAUNCH, part), 'utf8')
}

describe('the making of a pull request from a tree is split by duty', () => {
  it('the tree pull request and the parts split from it have at most 700 lines each', () => {
    for (const part of PARTS)
      expect(sourceOf(part).trimEnd().split('\n').length, part).toBeLessThanOrEqual(MOST_LINES)
  })

  it('the tree pull request re-exports nothing of its parts', () => {
    expect(sourceOf('tree-pr.ts')).not.toMatch(RE_EXPORT)
  })

  it('every part is rated as the factory mechanism, as the tree pull request is', () => {
    for (const file of PARTS.map(part => `${LAUNCH}/${part}`)) {
      expect(riskReading([file], false).level, file).toBe('R2')
      expect(FACTORY_FORMER_FOLDERS.shift, file).toContain(file)
    }
  })

  it('the widened paths of a card are found without making a pull request', () => {
    const { widened, outside } = conceptWidening([IMPORTED, OWNED], CONCEPT, CONCEPT_RULES)

    expect(outside).toEqual([OWNED])
    expect(widenedPaths(widened, CONCEPT, CONCEPT_RULES, () => new Map([[IMPORTED, [TOUCH]]]))).toEqual([{ path: IMPORTED, reason: `imported by the touched ${TOUCH}` }])
  })

  it('the gaps of the form are read without making a pull request', () => {
    expect(matrixCountLineOf(null)).toBeUndefined()
    expect(matrixCountLineOf('# report\n\n■ 3 □ 2 · 1\n')).toBe('■ 3 □ 2 · 1')
    expect(unselectedGap([{ id: 'W1', test: 'a title', file: 'scripts/tests/x.test.ts', declared: null }])).toMatchObject({ reason: 'witness-unselected', paths: ['scripts/tests/x.test.ts'] })
  })
})
