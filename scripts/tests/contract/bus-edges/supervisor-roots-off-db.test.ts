import { readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import * as flags from '../../../ports/bus-process-flags.js'

const ROOT = path.resolve(import.meta.dirname, '../../../..')
const ROOTS = ['scripts/supervisor/bg.ts', 'scripts/supervisor/start-root.ts', 'scripts/supervisor/supervisor.ts', 'scripts/supervisor/supervisor-root.ts', 'scripts/supervisor/workers.ts']
const LEAF = 'scripts/ports/bus-process-flags.ts'
const DB = 'scripts/core/db.ts'
const NODE = 'scripts/core/node.ts'
const HANDOVER = 'scripts/core/handover.ts'
const MODULE_OWNS = 'scripts/contract/factory/module-owns.ts'
const FACTORY_ROOT_TEMPLATE = ['$', '{FACTORY_ROOT}/'].join('')
const FACTORY_ROOT = 'scripts/'
const SPECIFIER = /\b(?:import|export)\s[^;'"]*from\s*['"]([^'"]+)['"]|\bimport\s*\(\s*['"]([^'"]+)['"]|\bimport\s+['"]([^'"]+)['"]/g
const BUS_BLOCK = /'bus':\s*\[([^\]]*)\]/
const OWNED_PATH = /[`'"]([^`'"]+)[`'"]/g
const JS_SUFFIX = /\.js$/
const NODE_BUILTIN = /^node:/
const LEAF_RE_EXPORT = /export\s*\{[^}]*\}\s*from\s*'\.\.\/ports\/bus-process-flags\.js'/
const PORT_FILE = /^scripts\/ports\/[\w-]+\.ts$/

function read(file: string): string {
  return readFileSync(path.join(ROOT, file), 'utf8')
}

function specifiers(source: string): string[] {
  return [...source.matchAll(SPECIFIER)].map(match => match[1] ?? match[2] ?? match[3] ?? '')
}

function resolved(file: string, specifier: string): string {
  return path.posix.normalize(path.posix.join(path.posix.dirname(file), specifier)).replace(JS_SUFFIX, '.ts')
}

function busOwnedPaths(moduleOwns: string): string[] {
  const block = BUS_BLOCK.exec(moduleOwns)?.[1] ?? ''
  return [...block.matchAll(OWNED_PATH)].map(match => match[1]!.replace(FACTORY_ROOT_TEMPLATE, FACTORY_ROOT))
}

function busImportsOf(file: string, source: string, busPaths: readonly string[]): string[] {
  return specifiers(source).filter(specifier => specifier.startsWith('.')).map(specifier => resolved(file, specifier)).filter(target => busPaths.includes(target))
}

function foreignImportsOf(file: string, source: string, busPaths: readonly string[]): string[] {
  return specifiers(source).flatMap((specifier) => {
    if (NODE_BUILTIN.test(specifier))
      return []
    if (!specifier.startsWith('.'))
      return [specifier]
    const target = resolved(file, specifier)
    return PORT_FILE.test(target) && !busPaths.includes(target) ? [] : [target]
  })
}

describe('the supervisor roots are off the bus core', () => {
  const busPaths = busOwnedPaths(read(MODULE_OWNS))

  it('the bus list read from module-owns holds db.ts and node.ts', () => {
    expect(busPaths).toEqual(expect.arrayContaining([DB, NODE]))
  })

  it('the reader sees a type-only import, a re-export and a value import of a bus file', () => {
    const sample = [
      `import type { DatabaseSync } from '../core/db.js'`,
      `export { LIVE_FLAG } from '../core/node.js'`,
      `import {\n  openBus,\n} from '../core/db.js'`,
      `import { LIVE_FLAG } from '../ports/bus-process-flags.js'`,
    ].join('\n')
    expect(busImportsOf(ROOTS[0]!, sample, busPaths)).toEqual([DB, NODE, DB])
  })

  it('the supervisor roots import neither core/db nor core/node', () => {
    for (const root of ROOTS)
      expect(busImportsOf(root, read(root), busPaths), root).toEqual([])
  })

  it('the process flags leaf imports no bus file and nothing but builtins and ports', () => {
    expect(foreignImportsOf(LEAF, read(LEAF), busPaths)).toEqual([])
  })

  it('the flags keep their values', () => {
    expect({ ...flags }).toEqual({ SWITCH_FLAG: '--on', LIVE_FLAG: '--live', INSTANCE_VARIABLE: 'BUS_INSTANCE', GENERATION_VARIABLE: 'BUS_GENERATION', UNHANDED: 'unhanded' })
  })

  it('core/node and core/handover re-export the flags from the leaf and define none of them', () => {
    for (const [file, names] of [[NODE, Object.keys(flags)], [HANDOVER, ['GENERATION_VARIABLE', 'INSTANCE_VARIABLE', 'UNHANDED']]] as const) {
      const source = read(file)
      const reExported = LEAF_RE_EXPORT.exec(source)?.[0] ?? ''
      for (const name of names) {
        expect(reExported, `${file} ${name}`).toMatch(new RegExp(`\\b${name}\\b`))
        expect(source, `${file} ${name}`).not.toMatch(new RegExp(`export\\s+const\\s+${name}\\b`))
      }
    }
  })
})
