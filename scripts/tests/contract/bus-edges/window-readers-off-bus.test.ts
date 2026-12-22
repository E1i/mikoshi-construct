import { readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'

const ROOT = path.resolve(import.meta.dirname, '../../../..')
const ENTRIES = ['scripts/window/card-measure-root.ts', 'scripts/window/handoff-write-root.ts', 'scripts/window/window-subagents-root.ts']
const LIBRARIES = ['scripts/window/card-measure.ts', 'scripts/window/handoff-write.ts', 'scripts/window/window-subagents.ts', 'scripts/window/board.ts', 'scripts/window/operator-work.ts', 'scripts/window/plan-export.ts', 'scripts/window/tab.ts', 'scripts/window/window-agents.ts', 'scripts/window/window-prs.ts']
const READERS = [...ENTRIES, ...LIBRARIES]
const DB = 'scripts/core/db.ts'
const EVENTS_QUERY = 'scripts/core/events-query.ts'
const LEASE = 'scripts/core/lease.ts'
const WATERMARK = 'scripts/core/watermark.ts'
const WORKTREE_HOME = 'scripts/ports/worktree-home.ts'
const COMPOSITION = 'scripts/supervisor/composition.ts'
const MODULE_OWNS = 'scripts/contract/factory/module-owns.ts'
const FACTORY_ROOT_TEMPLATE = ['$', '{FACTORY_ROOT}/'].join('')
const FACTORY_ROOT = 'scripts/'
const SPECIFIER = /\b(?:import|export)\s[^;'"]*from\s*['"]([^'"]+)['"]|\bimport\s*\(\s*['"]([^'"]+)['"]|\bimport\s+['"]([^'"]+)['"]/g
const BUS_BLOCK = /'bus':\s*\[([^\]]*)\]/
const OWNED_PATH = /[`'"]([^`'"]+)[`'"]/g
const JS_SUFFIX = /\.js$/

function read(file: string): string {
  return readFileSync(path.join(ROOT, file), 'utf8')
}

function resolved(file: string, specifier: string): string {
  return path.posix.normalize(path.posix.join(path.posix.dirname(file), specifier)).replace(JS_SUFFIX, '.ts')
}

function busOwnedPaths(moduleOwns: string): string[] {
  const block = BUS_BLOCK.exec(moduleOwns)?.[1] ?? ''
  return [...block.matchAll(OWNED_PATH)].map(match => match[1]!.replace(FACTORY_ROOT_TEMPLATE, FACTORY_ROOT))
}

function relativeImportsOf(file: string, source: string): string[] {
  return [...source.matchAll(SPECIFIER)]
    .map(match => match[1] ?? match[2] ?? match[3] ?? '')
    .filter(specifier => specifier.startsWith('.'))
    .map(specifier => resolved(file, specifier))
}

function busImportsOf(file: string, source: string, busPaths: readonly string[]): string[] {
  return relativeImportsOf(file, source).filter(target => busPaths.includes(target))
}

describe('the window readers stand off the bus', () => {
  const busPaths = busOwnedPaths(read(MODULE_OWNS))

  it('the bus list read from module-owns holds the files the readers used to import', () => {
    expect(busPaths).toEqual(expect.arrayContaining([DB, EVENTS_QUERY, LEASE, WATERMARK, WORKTREE_HOME]))
  })

  it('the reader sees a type-only import, a re-export, a value import and a dynamic import of a bus file', () => {
    const sample = [
      `import type { LeaseOrder } from '../core/lease.js'`,
      `export { lastEventId } from '../core/watermark.js'`,
      `import {\n  events,\n} from '../core/events-query.js'`,
      `const db = await import('../core/db.js')`,
      `import { cardBodyLanes } from '../core/card-reads.js'`,
    ].join('\n')
    expect(busImportsOf(READERS[0]!, sample, busPaths)).toEqual([LEASE, WATERMARK, EVENTS_QUERY, DB])
  })

  it('the window readers slice imports no bus-owned file', () => {
    expect(READERS.flatMap(file => busImportsOf(file, read(file), busPaths).map(target => `${file} -> ${target}`))).toEqual([])
  })

  it('only the process entries of the slice take the bus from the composition root', () => {
    expect(READERS.filter(file => relativeImportsOf(file, read(file)).includes(COMPOSITION))).toEqual(ENTRIES)
  })
})
