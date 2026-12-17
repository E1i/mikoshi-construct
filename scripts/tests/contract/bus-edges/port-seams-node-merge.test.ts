import { readdirSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'

const ROOT = path.resolve(import.meta.dirname, '../../../..')
const MERGE = 'scripts/nodes/merge'
const MERGE_ROOT = `${MERGE}/merge-worker.ts`
const COMPOSITION = 'scripts/supervisor/composition.ts'
const MODULE_OWNS = 'scripts/contract/factory/module-owns.ts'
const DB = 'scripts/core/db.ts'
const EVENTS_QUERY = 'scripts/core/events-query.ts'
const NODE = 'scripts/core/node.ts'
const QUEUE = 'scripts/core/queue.ts'
const FACTORY_ROOT_TEMPLATE = ['$', '{FACTORY_ROOT}/'].join('')
const FACTORY_ROOT = 'scripts/'
const SPECIFIER = /\b(?:import|export)\s[^;'"]*from\s*['"]([^'"]+)['"]|\bimport\s*\(\s*['"]([^'"]+)['"]|\bimport\s+['"]([^'"]+)['"]/g
const BUS_BLOCK = /'bus':\s*\[([^\]]*)\]/
const OWNED_PATH = /[`'"]([^`'"]+)[`'"]/g
const JS_SUFFIX = /\.js$/

function read(file: string): string {
  return readFileSync(path.join(ROOT, file), 'utf8')
}

function mergeFiles(): string[] {
  return readdirSync(path.join(ROOT, MERGE), { recursive: true, encoding: 'utf8' }).filter(file => file.endsWith('.ts')).map(file => `${MERGE}/${file}`).sort()
}

function busOwnedPaths(moduleOwns: string): string[] {
  const block = BUS_BLOCK.exec(moduleOwns)?.[1] ?? ''
  return [...block.matchAll(OWNED_PATH)].map(match => match[1]!.replace(FACTORY_ROOT_TEMPLATE, FACTORY_ROOT))
}

function relativeImportsOf(file: string, source: string): string[] {
  return [...source.matchAll(SPECIFIER)]
    .map(match => match[1] ?? match[2] ?? match[3] ?? '')
    .filter(specifier => specifier.startsWith('.'))
    .map(specifier => path.posix.normalize(path.posix.join(path.posix.dirname(file), specifier)).replace(JS_SUFFIX, '.ts'))
}

function busImportsOf(file: string, source: string, busPaths: readonly string[]): string[] {
  return relativeImportsOf(file, source).filter(target => busPaths.includes(target))
}

describe('the merge node', () => {
  const busPaths = busOwnedPaths(read(MODULE_OWNS))

  it('the bus list read from module-owns holds the files the node used to import', () => {
    expect(busPaths).toEqual(expect.arrayContaining([DB, EVENTS_QUERY, NODE, QUEUE]))
  })

  it('the reader sees a type-only import, a re-export, a value import and a dynamic import of a bus file', () => {
    const sample = [
      `import type { NodeParts } from '../../core/node.js'`,
      `export { openBus } from '../../core/db.js'`,
      `import {\n  events,\n} from '../../core/events-query.js'`,
      `const queue = await import('../../core/queue.js')`,
      `import { MERGE_BUS } from '../../supervisor/composition.js'`,
    ].join('\n')
    expect(busImportsOf(MERGE_ROOT, sample, busPaths)).toEqual([NODE, DB, EVENTS_QUERY, QUEUE])
  })

  it('the merge node reaches the bus only through a port', () => {
    const files = mergeFiles()
    expect(files).toContain(MERGE_ROOT)
    expect(files.flatMap(file => busImportsOf(file, read(file), busPaths).map(target => `${file} -> ${target}`))).toEqual([])
  })

  it('only the merge worker takes the port from the composition module, so every other merge file is handed it', () => {
    expect(mergeFiles().filter(file => relativeImportsOf(file, read(file)).includes(COMPOSITION))).toEqual([MERGE_ROOT])
  })
})
