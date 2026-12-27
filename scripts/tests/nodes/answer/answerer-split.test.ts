import { readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'

const ANSWER_DIR = path.resolve(import.meta.dirname, '../../../nodes/answer')
const ANSWERER = 'answerer.ts'
const PARTS = ['answerer-contract.ts', 'round-timer.ts', 'finding-proofs.ts', 'answer-prompts.ts', 'answer-publication.ts', 'answer-tree-scope.ts', 'answer-thresholds.ts', 'answerer-tools.ts']
const INTERNAL_IMPORT_LIMIT = 30
const INTERNAL_IMPORT = /^import\s(?:[^\x27\x22]*\sfrom\s)?[\x27\x22](\.[^\x27\x22]+)[\x27\x22]/gm
const RE_EXPORT = /^export\s(?:type\s)?(?:\*|\{)/gm

function sourceOf(part: string): string {
  return readFileSync(path.join(ANSWER_DIR, part), 'utf8')
}

function internalImportsOf(source: string): string[] {
  return [...source.matchAll(INTERNAL_IMPORT)].map(([, from]) => from!)
}

describe('the answerer is split by duty', () => {
  it('the readers see every form of an internal import and of a re-export', () => {
    const sample = [`import type { A } from './a.js'`, `import {\n  b,\n} from '../b.js'`, `import './c.js'`, `import path from 'node:path'`, `export { d } from './d.js'`, `export * from './e.js'`, `export type { F } from './f.js'`, `export const g = 1`].join('\n')

    expect(internalImportsOf(sample)).toEqual(['./a.js', '../b.js', './c.js'])
    expect(sample.match(RE_EXPORT)).toHaveLength(3)
  })

  it('the answerer and every part split from it have fewer than 30 internal imports', () => {
    for (const part of [ANSWERER, ...PARTS])
      expect(internalImportsOf(sourceOf(part)).length, part).toBeLessThan(INTERNAL_IMPORT_LIMIT)
  })

  it('no part split from the answerer imports the answerer, and the answerer re-exports nothing', () => {
    for (const part of PARTS)
      expect(sourceOf(part), part).not.toMatch(/[\x27\x22][^\x27\x22]*\/answerer\.js[\x27\x22]/)
    expect(sourceOf(ANSWERER).match(RE_EXPORT)).toBeNull()
  })
})
