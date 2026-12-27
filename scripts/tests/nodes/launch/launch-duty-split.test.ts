import { readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'

const NODE_DIR = path.resolve(import.meta.dirname, '../../../nodes/launch')
const DUTY = 'launch-worker.ts'
const PARTS = ['launch-duty-contract.ts', 'running-sessions.ts', 'ended-session.ts', 'ended-with-questions.ts', 'session-publication.ts']
const INTERNAL_IMPORTS_BELOW = 30
const INTERNAL_IMPORT = /^import\s(?:[^\x27\x22]*\sfrom\s+)?[\x27\x22](\.{1,2}\/[^\x27\x22]+)[\x27\x22]/gm
const RE_EXPORT = /^export\s+(?:type\s+)?(?:\{|\*)/m

const sourceOf = (file: string): string => readFileSync(path.join(NODE_DIR, file), 'utf8')
const internalImportsOf = (file: string): string[] => [...sourceOf(file).matchAll(INTERNAL_IMPORT)].map(([, target]) => target!)
const partsImportedBy = (file: string): string[] => internalImportsOf(file).map(target => path.basename(target).replace(/\.js$/, '.ts')).filter(target => PARTS.includes(target))

function reachedFrom(file: string, reached = new Set<string>()): Set<string> {
  for (const next of partsImportedBy(file)) {
    if (!reached.has(next)) {
      reached.add(next)
      reachedFrom(next, reached)
    }
  }
  return reached
}

describe('the launch duty is split by duty', () => {
  it('the launch duty and every part split from it have fewer than 30 internal imports', () => {
    for (const file of [DUTY, ...PARTS]) {
      expect(internalImportsOf(file).length, file).toBeGreaterThan(0)
      expect(internalImportsOf(file).length, file).toBeLessThan(INTERNAL_IMPORTS_BELOW)
    }
  })

  it('no part split from the launch duty imports the launch worker, and the launch worker re-exports nothing', () => {
    for (const part of PARTS)
      expect(sourceOf(part), part).not.toMatch(/launch-worker\.js/)
    expect(sourceOf(DUTY)).not.toMatch(RE_EXPORT)
  })

  it('the launch duty wires every part, and no part reaches itself through the others', () => {
    expect(new Set(partsImportedBy(DUTY))).toEqual(new Set(PARTS))
    for (const part of PARTS)
      expect(reachedFrom(part).has(part), part).toBe(false)
  })
})
