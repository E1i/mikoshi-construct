import { readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'

const ROOT = path.resolve(import.meta.dirname, '../../../..')
const POLICY_FILES = ['widening.ts', 'policy.ts', 'witness-denial.ts', 'round-limit-decision.ts'].map(name => `scripts/policy/${name}`)
const FOLDERS_ABOVE = ['src/commands/', 'scripts/ci/']
const MODULE_SPECIFIER = /\b(?:from|import)[\s(]*['"](\.[^'"]+)['"]/g

function importedPaths(file: string, text: string): string[] {
  return [...text.matchAll(MODULE_SPECIFIER)].map(match => path.posix.join(path.posix.dirname(file), match[1]!))
}

function importsAbove(file: string, text: string): string[] {
  return importedPaths(file, text).filter(imported => FOLDERS_ABOVE.some(folder => imported.startsWith(folder)))
}

describe('the low folder scripts/policy', () => {
  it('the four policy files import no command and no ci file', () => {
    const above = POLICY_FILES.flatMap(file => importsAbove(file, readFileSync(path.join(ROOT, file), 'utf8')).map(imported => `${file} -> ${imported}`))
    expect(above).toEqual([])
  })

  it.each(POLICY_FILES)('%s has import lines the reader sees', (file) => {
    expect(importedPaths(file, readFileSync(path.join(ROOT, file), 'utf8'))).not.toEqual([])
  })

  it.each([
    ['a named import of a command', 'import { a } from \'../../src/commands/intake/check.js\'', ['src/commands/intake/check.js']],
    ['a type import of a ci file', 'import type { A } from \'../ci/weights-law.js\'', ['scripts/ci/weights-law.js']],
    ['an import over several lines', 'import {\n  a,\n} from \'../ci/shard.js\'', ['scripts/ci/shard.js']],
    ['a re-export', 'export { a } from \'../ci/shard.js\'', ['scripts/ci/shard.js']],
    ['an import of the card module', 'import { a } from \'../../src/card/owner-paths.js\'', []],
  ])('%s is read', (_name, text, expected) => {
    expect(importsAbove('scripts/policy/widening.ts', text)).toEqual(expected)
  })
})
