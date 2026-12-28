import { readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'

const REPO_ROOT = path.resolve(import.meta.dirname, '../../../..')
const MODULE_FILES = JSON.parse(readFileSync(path.join(REPO_ROOT, 'contract/module-files.json'), 'utf8')) as Record<string, string[]>
const RELATIVE_IMPORT = /from '(\.{1,2}\/[^']+)'/g

const DECISIONS_FILES = ['scripts/core/decisions/inbox.ts', 'scripts/core/decisions/card-decisions.ts']
const OWNERS_ABOVE_DECISIONS = ['pr']

function sourceOfImport(file: string, specifier: string): string {
  return path.posix.join(path.posix.dirname(file), specifier).replace(/\.js$/, '.ts')
}

function importsOf(file: string): string[] {
  const text = readFileSync(path.join(REPO_ROOT, file), 'utf8')
  return [...text.matchAll(RELATIVE_IMPORT)].map(match => sourceOfImport(file, match[1]!))
}

describe('inbox and card-decisions take the values of pull requests from the composition', () => {
  it('neither imports a file of pr: the values of pull requests come in from the composition', () => {
    const above = new Set(OWNERS_ABOVE_DECISIONS.flatMap(owner => MODULE_FILES[owner] ?? []))
    expect(Object.fromEntries(DECISIONS_FILES.map(file => [file, importsOf(file).filter(imported => above.has(imported))]))).toEqual(Object.fromEntries(DECISIONS_FILES.map(file => [file, []])))
  })
})
