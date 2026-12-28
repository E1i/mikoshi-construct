import { existsSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'

const ROOT = path.resolve(import.meta.dirname, '../../../..')
const CI_STATE = 'src/ci-state.ts'
const FORMER_CI_STATE = 'src/commands/ci/state.ts'
const PORTS = ['ci-reading.ts', 'snapshot.ts', 'gh.ts'].map(name => `scripts/ports/${name}`)
const FOLDERS_ABOVE = ['src/commands/', 'scripts/ci/']
const MODULE_SPECIFIER = /\b(?:from|import)[\s(]*['"](\.[^'"]+)['"]/g

function textOf(file: string): string {
  return readFileSync(path.join(ROOT, file), 'utf8')
}

function importedPaths(file: string, text: string): string[] {
  return [...text.matchAll(MODULE_SPECIFIER)].map(match => path.posix.join(path.posix.dirname(file), match[1]!))
}

function importsAbove(file: string, text: string): string[] {
  return importedPaths(file, text).filter(imported => FOLDERS_ABOVE.some(folder => imported.startsWith(folder)))
}

describe('the ci state under scripts/ports', () => {
  it('the ci state is a low module, and the three ports import no command and no ci file', () => {
    expect(existsSync(path.join(ROOT, CI_STATE))).toBe(true)
    expect(existsSync(path.join(ROOT, FORMER_CI_STATE))).toBe(false)
    expect(importedPaths(CI_STATE, textOf(CI_STATE))).toEqual([])
    expect(PORTS.flatMap(file => importsAbove(file, textOf(file)).map(imported => `${file} -> ${imported}`))).toEqual([])
  })

  it.each(PORTS)('%s takes the ci state from the low module', (file) => {
    expect(importedPaths(file, textOf(file))).toContain('src/ci-state.js')
  })

  it.each([
    ['a type import of a command', 'import type { A } from \'../../src/commands/ci/state.js\'', ['src/commands/ci/state.js']],
    ['a re-export of a command', 'export { a } from \'../../src/commands/ci/state.js\'', ['src/commands/ci/state.js']],
    ['an import of a ci file over several lines', 'import {\n  a,\n} from \'../ci/required.js\'', ['scripts/ci/required.js']],
    ['an import of the low module', 'import { a } from \'../../src/ci-state.js\'', []],
  ])('%s is read', (_name, text, expected) => {
    expect(importsAbove('scripts/ports/snapshot.ts', text)).toEqual(expected)
  })
})
