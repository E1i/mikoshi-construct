import { readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'

const ROOT = path.resolve(import.meta.dirname, '../../../..')
const BACKFILL = 'scripts/core/card/backfill-source.ts'
const IDENTIFIERS = 'scripts/core/identifiers.ts'
const MODULE_OWNS = 'scripts/contract/factory/module-owns.ts'
const FACTORY_ROOT_TEMPLATE = ['$', '{FACTORY_ROOT}/'].join('')
const FACTORY_ROOT = 'scripts/'
const SPECIFIER = /\b(?:import|export)\s[^;'"]*from\s*['"]([^'"]+)['"]|\bimport\s*\(\s*['"]([^'"]+)['"]|\bimport\s+['"]([^'"]+)['"]/g
const BUS_BLOCK = /'bus':\s*\[([^\]]*)\]/
const OWNED_PATH = /[`'"]([^`'"]+)[`'"]/g
const JS_SUFFIX = /\.js$/
const DEFINES_BACKFILL_SOURCE = /\bexport\s+const\s+BACKFILL_SOURCE\b/

function read(file: string): string {
  return readFileSync(path.join(ROOT, file), 'utf8')
}

function resolvedImports(file: string, source: string): string[] {
  return [...source.matchAll(SPECIFIER)].flatMap((match) => {
    const specifier = match[1] ?? match[2] ?? match[3] ?? ''
    if (!specifier.startsWith('.'))
      return []
    return [path.posix.normalize(path.posix.join(path.posix.dirname(file), specifier)).replace(JS_SUFFIX, '.ts')]
  })
}

function busOwnedPaths(moduleOwns: string): string[] {
  const block = BUS_BLOCK.exec(moduleOwns)?.[1] ?? ''
  return [...block.matchAll(OWNED_PATH)].map(match => match[1]!.replace(FACTORY_ROOT_TEMPLATE, FACTORY_ROOT))
}

function busImportsOf(file: string, source: string, busPaths: readonly string[]): string[] {
  return resolvedImports(file, source).filter(target => busPaths.includes(target))
}

describe('backfill-source is off the bus identifiers', () => {
  const busPaths = busOwnedPaths(read(MODULE_OWNS))

  it('the bus list read from module-owns holds identifiers.ts and queue.ts', () => {
    expect(busPaths).toEqual(expect.arrayContaining([IDENTIFIERS, 'scripts/core/queue.ts']))
  })

  it('the reader sees a type-only import, a re-export and a value import of a bus file', () => {
    const sample = [
      `import type { Queue } from '../identifiers.js'`,
      `export { BACKFILL_SOURCE } from '../identifiers.js'`,
      `import {\n  QUEUES,\n} from '../queue.js'`,
      `import { BACKFILL_SOURCE } from '../../ports/identifier-shapes.js'`,
    ].join('\n')
    expect(busImportsOf(BACKFILL, sample, busPaths)).toHaveLength(3)
  })

  it('backfill-source reads BACKFILL_SOURCE from no bus file', () => {
    expect(busImportsOf(BACKFILL, read(BACKFILL), busPaths)).toEqual([])
    expect(read(IDENTIFIERS)).not.toMatch(DEFINES_BACKFILL_SOURCE)
  })
})
