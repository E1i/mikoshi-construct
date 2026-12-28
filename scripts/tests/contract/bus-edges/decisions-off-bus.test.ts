import { readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'

const ROOT = path.resolve(import.meta.dirname, '../../../..')
const MODULE_OWNS = 'scripts/contract/factory/module-owns.ts'
const DB = 'scripts/core/db.ts'
const CARD_DECISIONS = 'scripts/core/decisions/card-decisions.ts'
const READERS = [CARD_DECISIONS, 'scripts/policy/decisions/index.ts', 'scripts/policy/decisions/read.ts', 'scripts/policy/decisions/projection.ts']
const FACTORY_ROOT_TEMPLATE = ['$', '{FACTORY_ROOT}/'].join('')
const FACTORY_ROOT = 'scripts/'
const SPECIFIER = /\b(?:import|export)\s[^;'"]*from\s*['"]([^'"]+)['"]|\bimport\s*\(\s*['"]([^'"]+)['"]|\bimport\s+['"]([^'"]+)['"]/g
const BUS_BLOCK = /'bus':\s*\[([^\]]*)\]/
const OWNED_PATH = /[`'"]([^`'"]+)[`'"]/g
const JS_SUFFIX = /\.js$/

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
  return specifiers(source)
    .filter(specifier => specifier.startsWith('.'))
    .map(specifier => resolved(file, specifier))
    .filter(target => busPaths.some(owned => owned === target || (owned.endsWith('/') && target.startsWith(owned))))
}

describe('the decisions readers stand off the bus', () => {
  const busPaths = busOwnedPaths(read(MODULE_OWNS))

  it('the reader flags a value import, a type import and a re-export of a bus file', () => {
    const sample = [
      `import type { BusEvent } from '../db.js'`,
      `import { existsSync } from 'node:fs'`,
      `import { DECISION_RECORDED } from '../events/events.js'`,
      `export { openBus } from '../db.js'`,
    ].join('\n')
    expect(busPaths).toContain(DB)
    expect(busImportsOf(CARD_DECISIONS, sample, busPaths)).toEqual([DB, DB])
  })

  it('the decisions readers import no bus-owned file', () => {
    expect(READERS.flatMap(file => busImportsOf(file, read(file), busPaths).map(target => `${file} -> ${target}`))).toEqual([])
  })
})
