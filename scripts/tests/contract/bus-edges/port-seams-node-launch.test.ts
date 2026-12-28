import { readdirSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'

const ROOT = path.resolve(import.meta.dirname, '../../../..')
const LAUNCH = 'scripts/nodes/launch'
const LAUNCH_ROOT = `${LAUNCH}/launch-root.ts`
const TREE_PR_ROOT = `${LAUNCH}/tree-pr-cli.ts`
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

function launchFiles(): string[] {
  return readdirSync(path.join(ROOT, LAUNCH), { recursive: true, encoding: 'utf8' }).filter(file => file.endsWith('.ts')).map(file => `${LAUNCH}/${file}`).sort()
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

describe('the launch node', () => {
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
      `import { LAUNCH_BUS } from '../../supervisor/composition.js'`,
    ].join('\n')
    expect(busImportsOf(LAUNCH_ROOT, sample, busPaths)).toEqual([NODE, DB, EVENTS_QUERY, QUEUE])
  })

  it('the launch node reaches the bus only through a port', () => {
    const files = launchFiles()
    expect(files).toContain(LAUNCH_ROOT)
    expect(files.flatMap(file => busImportsOf(file, read(file), busPaths).map(target => `${file} -> ${target}`))).toEqual([])
  })

  it('only the launch roots, the node and the tree-pr process, take the port from the composition module, so every other launch file is handed it', () => {
    expect(launchFiles().filter(file => relativeImportsOf(file, read(file)).includes(COMPOSITION))).toEqual([LAUNCH_ROOT, TREE_PR_ROOT])
  })
})
