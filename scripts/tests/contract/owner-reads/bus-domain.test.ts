import { readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'

const REPO_ROOT = path.resolve(import.meta.dirname, '../../../..')
const MODULE_FILES = JSON.parse(readFileSync(path.join(REPO_ROOT, 'contract/module-files.json'), 'utf8')) as Record<string, string[]>
const RELATIVE_IMPORT = /from '(\.{1,2}\/[^']+)'/g

const BUS_READING_FILES = ['scripts/core/lease.ts', 'scripts/core/observations.ts', 'scripts/core/dependency-wait.ts', 'scripts/core/db.ts', 'scripts/core/bus-readings.ts']
const OWNERS_ABOVE_THE_BUS = ['card', 'pr']

function sourceOfImport(file: string, specifier: string): string {
  return path.posix.join(path.posix.dirname(file), specifier).replace(/\.js$/, '.ts')
}

function importsOf(file: string): string[] {
  const text = readFileSync(path.join(REPO_ROOT, file), 'utf8')
  return [...text.matchAll(RELATIVE_IMPORT)].map(match => sourceOfImport(file, match[1]!))
}

describe('the bus reads prs and owner_waits only as values its composition passes', () => {
  it('none of lease, observations, dependency-wait, db and bus-readings imports a file of card or pr', () => {
    const above = new Set(OWNERS_ABOVE_THE_BUS.flatMap(owner => MODULE_FILES[owner] ?? []))
    expect(Object.fromEntries(BUS_READING_FILES.map(file => [file, importsOf(file).filter(imported => above.has(imported))]))).toEqual(Object.fromEntries(BUS_READING_FILES.map(file => [file, []])))
  })

  it('the open owner waits are read by card, not by the bus', () => {
    expect(MODULE_FILES.card).toContain('scripts/core/card/card-reads.ts')
    expect(readFileSync(path.join(REPO_ROOT, 'scripts/core/card/card-reads.ts'), 'utf8')).toContain('openOwnerWaits')
    expect(readFileSync(path.join(REPO_ROOT, 'scripts/core/bus-readings.ts'), 'utf8')).not.toContain('openOwnerWaits')
  })
})
