import { readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'

const ROOT = path.resolve(import.meta.dirname, '../../../..')
const REMAINING_SEAMS = [
  'scripts/nodes/answer/card-tree.ts',
  'scripts/ports/netwatch.ts',
  'scripts/ladder/task-start.ts',
  'scripts/intake/bus-intake.ts',
  'scripts/intake/intake.ts',
  'scripts/intake/import.ts',
  'scripts/cli/card.ts',
  'scripts/cli/card-chain.ts',
  'scripts/cli/mutate.ts',
  'scripts/cli/task-start.ts',
  'scripts/core/pr/pr-status.ts',
  'scripts/core/pr/pr-live-verdict.ts',
  'scripts/contract/factory/bus.ts',
  'scripts/contract/factory/nodes.ts',
  'scripts/policy/decisions/add.ts',
  'scripts/conveyor/measures.ts',
  'scripts/release/evidence.ts',
  'scripts/scratch/vitest-bus.ts',
]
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

function busImportsOf(file: string, source: string, busPaths: readonly string[]): string[] {
  return [...source.matchAll(SPECIFIER)]
    .map(match => match[1] ?? match[2] ?? match[3] ?? '')
    .filter(specifier => specifier.startsWith('.'))
    .map(specifier => resolved(file, specifier))
    .filter(target => busPaths.includes(target))
}

describe('the port seams outside the nodes and the supervisor stand off the bus', () => {
  const busPaths = busOwnedPaths(read(MODULE_OWNS))

  it('the reader sees a type import, a value import, a re-export and a dynamic import of a bus file', () => {
    expect(busImportsOf('scripts/core/pr/pr-status.ts', [
      `import type { EventRow } from '../events-query.js'`,
      `import {\n  moveCursor,\n} from '../node.js'`,
      `export { cardTree } from '../../ports/worktree-home.js'`,
      `const db = await import('../db.js')`,
      `import { objectOrEmpty } from '../events/stored-event.js'`,
    ].join('\n'), busPaths)).toEqual(['scripts/core/events-query.ts', 'scripts/core/node.ts', 'scripts/ports/worktree-home.ts', 'scripts/core/db.ts'])
  })

  it('the remaining seams reach the bus only through a port', () => {
    expect(REMAINING_SEAMS.flatMap(file => busImportsOf(file, read(file), busPaths).map(target => `${file} -> ${target}`))).toEqual([])
  })
})
