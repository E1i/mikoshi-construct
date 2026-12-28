import { readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'

const ROOT = path.resolve(import.meta.dirname, '../../../..')
const MODULE_OWNS = 'scripts/contract/factory/module-owns.ts'
const EVENTS_QUERY = 'scripts/core/events-query.ts'
const POLICY = 'scripts/policy/policy.ts'
const SHARD = 'scripts/policy/shard.ts'
const SHARD_ROOT = 'scripts/cli/shard-root.ts'
const RULES = [POLICY, 'scripts/policy/witness-denial.ts', 'scripts/policy/shards.ts', SHARD, 'scripts/policy/round-limit-decision.ts']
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

describe('the policy rules stand off the bus', () => {
  const busPaths = busOwnedPaths(read(MODULE_OWNS))

  it('the reader flags a value import, a type import and a re-export of a bus file', () => {
    const sample = [
      `import type { EventQuery } from '../core/events-query.js'`,
      `import { readFileSync } from 'node:fs'`,
      `import { CARD_ADMITTED } from '../core/events/events.js'`,
      `import { ofCard } from '../core/events-query.js'`,
      `export { MERGE_RECORD } from '../core/events-query.js'`,
    ].join('\n')
    expect(busPaths).toContain(EVENTS_QUERY)
    expect(busImportsOf(POLICY, sample, busPaths)).toEqual([EVENTS_QUERY, EVENTS_QUERY, EVENTS_QUERY])
  })

  it('the policy rules import no bus-owned file', () => {
    expect(RULES.flatMap(file => busImportsOf(file, read(file), busPaths).map(target => `${file} -> ${target}`))).toEqual([])
  })

  it('pnpm shard starts through the root that binds the bus', () => {
    const { scripts } = JSON.parse(read('package.json')) as { scripts: Record<string, string> }
    expect(scripts.shard).toContain(SHARD_ROOT)
    expect(busImportsOf(SHARD_ROOT, read(SHARD_ROOT), busPaths)).toContain(EVENTS_QUERY)
  })
})
