import { readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'

const REPO_ROOT = path.resolve(import.meta.dirname, '../../../..')
const MODULE_FILES = JSON.parse(readFileSync(path.join(REPO_ROOT, 'contract/module-files.json'), 'utf8')) as Record<string, string[]>
const RELATIVE_IMPORT = /from '(\.{1,2}\/[^']+)'/g

const DECISIONS_INDEX = 'scripts/policy/decisions/index.ts'
const SHARDS = 'scripts/policy/shards.ts'
const UNDECIDED_READERS = [DECISIONS_INDEX, SHARDS]
const OWNERS_ABOVE_THE_UNDECIDED = ['pr']

function sourceOfImport(file: string, specifier: string): string {
  return path.posix.join(path.posix.dirname(file), specifier).replace(/\.js$/, '.ts')
}

function importsOf(file: string): string[] {
  const text = readFileSync(path.join(REPO_ROOT, file), 'utf8')
  return [...text.matchAll(RELATIVE_IMPORT)].map(match => sourceOfImport(file, match[1]!))
}

function noneOf(files: readonly string[]): Record<string, string[]> {
  return Object.fromEntries(files.map(file => [file, []]))
}

describe('decisions index and shards stay below pr', () => {
  it('neither decisions index nor shards imports a file of pr', () => {
    const above = new Set(OWNERS_ABOVE_THE_UNDECIDED.flatMap(owner => MODULE_FILES[owner] ?? []))
    expect(Object.fromEntries(UNDECIDED_READERS.map(file => [file, importsOf(file).filter(imported => above.has(imported))]))).toEqual(noneOf(UNDECIDED_READERS))
  })

  it('the shard fragments composition binds into merge candidates are the bus\'s, not the rules\'', () => {
    const shards = readFileSync(path.join(REPO_ROOT, SHARDS), 'utf8')
    expect(shards).not.toMatch(/export (?:const|function) (?:WINDOW_SHARDS_LIVE_AT|unspentShardsOf)\b/)
    expect(importsOf('scripts/supervisor/composition.ts')).toContain('scripts/core/events-query.ts')
  })
})
