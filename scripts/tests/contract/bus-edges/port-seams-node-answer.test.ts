import { readdirSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'

const ROOT = path.resolve(import.meta.dirname, '../../../..')
const ANSWER_NODE = 'scripts/nodes/answer'
const EXECUTOR = `${ANSWER_NODE}/answer-executor.ts`
const DUTY = `${ANSWER_NODE}/duties/outcomes.ts`
const LEASE = 'scripts/core/lease.ts'
const QUEUE = 'scripts/core/queue.ts'
const DB = 'scripts/core/db.ts'
const BUS_READ = 'scripts/core/bus-read/index.ts'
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

function sourcesUnder(dir: string): string[] {
  return readdirSync(path.join(ROOT, dir), { recursive: true, encoding: 'utf8' }).filter(file => file.endsWith('.ts')).map(file => path.posix.join(dir, file)).sort()
}

function resolved(file: string, specifier: string): string {
  return path.posix.normalize(path.posix.join(path.posix.dirname(file), specifier)).replace(JS_SUFFIX, '.ts')
}

function busOwnedPaths(moduleOwns: string): string[] {
  const block = BUS_BLOCK.exec(moduleOwns)?.[1] ?? ''
  return [...block.matchAll(OWNED_PATH)].map(match => match[1]!.replace(FACTORY_ROOT_TEMPLATE, FACTORY_ROOT))
}

function busImportsOf(file: string, source: string, busPaths: readonly string[]): string[] {
  return [...source.matchAll(SPECIFIER)]
    .map(match => match[1] ?? match[2] ?? match[3] ?? '')
    .filter(specifier => specifier.startsWith('.'))
    .map(specifier => resolved(file, specifier))
    .filter(target => busPaths.includes(target))
}

describe('the answer node stands off the bus', () => {
  const busPaths = busOwnedPaths(read(MODULE_OWNS))
  const sources = sourcesUnder(ANSWER_NODE)

  it('the reader sees a type import, a value import, a re-export and a dynamic import of a bus file', () => {
    expect(busPaths).toEqual(expect.arrayContaining([LEASE, QUEUE, DB, BUS_READ]))
    expect(busImportsOf(EXECUTOR, [
      `import type { Lease } from '../../core/lease.js'`,
      `import {\n  keyOf,\n} from '../../core/queue.js'`,
      `const db = await import('../../core/db.js')`,
      `import type { BusContract } from '../../core/ports/bus-contract.js'`,
    ].join('\n'), busPaths)).toEqual([LEASE, QUEUE, DB])
    expect(busImportsOf(DUTY, `export { BusRead } from '../../../core/bus-read/index.js'`, busPaths)).toEqual([BUS_READ])
  })

  it('the answer node reaches the bus only through a port', () => {
    expect(sources).toEqual(expect.arrayContaining([EXECUTOR, DUTY]))
    expect(sources.flatMap(file => busImportsOf(file, read(file), busPaths).map(target => `${file} -> ${target}`))).toEqual([])
  })
})
