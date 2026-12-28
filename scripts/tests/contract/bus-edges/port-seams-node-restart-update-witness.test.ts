import { readdirSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'

const ROOT = path.resolve(import.meta.dirname, '../../../..')
const NODES = ['scripts/nodes/restart', 'scripts/nodes/update', 'scripts/nodes/witness']
const RESTART_ROOT = 'scripts/nodes/restart/restart-root.ts'
const UPDATE_ROOT = 'scripts/nodes/update/update-root.ts'
const WITNESS_ROOT = 'scripts/nodes/witness/witness-root.ts'
const NODE_ROOTS = [RESTART_ROOT, UPDATE_ROOT, WITNESS_ROOT]
const COMPOSITION = 'scripts/supervisor/composition.ts'
const DB = 'scripts/core/db.ts'
const LEASE = 'scripts/core/lease.ts'
const NODE = 'scripts/core/node.ts'
const SQLITE = 'scripts/core/sqlite.ts'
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

function nodeFiles(): string[] {
  return NODES.flatMap(node => readdirSync(path.join(ROOT, node), { recursive: true, encoding: 'utf8' }).filter(file => file.endsWith('.ts')).map(file => `${node}/${file}`)).sort()
}

function resolved(file: string, specifier: string): string {
  return path.posix.normalize(path.posix.join(path.posix.dirname(file), specifier)).replace(JS_SUFFIX, '.ts')
}

function busOwnedPaths(moduleOwns: string): string[] {
  const block = BUS_BLOCK.exec(moduleOwns)?.[1] ?? ''
  return [...block.matchAll(OWNED_PATH)].map(match => match[1]!.replace(FACTORY_ROOT_TEMPLATE, FACTORY_ROOT))
}

function importsOf(file: string, source: string): string[] {
  return [...source.matchAll(SPECIFIER)]
    .map(match => match[1] ?? match[2] ?? match[3] ?? '')
    .filter(specifier => specifier.startsWith('.'))
    .map(specifier => resolved(file, specifier))
}

describe('the restart, update and witness nodes take the bus as a port', () => {
  const busPaths = busOwnedPaths(read(MODULE_OWNS))

  it('the bus list read from module-owns holds the files the three nodes used to import', () => {
    expect(busPaths).toEqual(expect.arrayContaining([DB, LEASE, NODE, SQLITE]))
  })

  it('the reader sees a type-only import, a re-export, a value import and a dynamic import of a bus file', () => {
    const sample = [
      `import type { Lease } from '../../core/lease.js'`,
      `export { SWITCH_FLAG } from '../../core/node.js'`,
      `import {\n  openBus,\n} from '../../core/db.js'`,
      `const sqlite = await import('../../core/sqlite.js')`,
      `import { CARD_ADMITTED } from '../../core/events/events.js'`,
    ].join('\n')
    expect(importsOf(RESTART_ROOT, sample).filter(target => busPaths.includes(target))).toEqual([LEASE, NODE, DB, SQLITE])
  })

  it('the restart, update and witness nodes reach the bus only through a port', () => {
    const files = nodeFiles()
    expect(files).toEqual(expect.arrayContaining(NODE_ROOTS))
    expect(files.flatMap(file => importsOf(file, read(file)).filter(target => busPaths.includes(target)).map(target => `${file} -> ${target}`))).toEqual([])
  })

  it('only the three node roots take the bus the composition root binds', () => {
    expect(nodeFiles().filter(file => importsOf(file, read(file)).includes(COMPOSITION))).toEqual(NODE_ROOTS)
  })
})
