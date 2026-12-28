import { readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'

const ROOT = path.resolve(import.meta.dirname, '../../../..')
const SLICE = ['watch', 'watch-store', 'turn-watch', 'loop', 'window-heartbeat', 'window-session-end', 'compact-start', 'pre-compact', 'exit', 'role-bus', 'role-end', 'window'].map(name => `scripts/window/${name}.ts`)
const DB = 'scripts/core/db.ts'
const EVENTS_QUERY = 'scripts/core/events-query.ts'
const QUEUE = 'scripts/core/queue.ts'
const SQLITE = 'scripts/core/sqlite.ts'
const TASKS_QUERY = 'scripts/core/tasks-query.ts'
const WORKTREE_HOME = 'scripts/ports/worktree-home.ts'
const MODULE_OWNS = 'scripts/contract/factory/module-owns.ts'
const FACTORY_ROOT_TEMPLATE = ['$', '{FACTORY_ROOT}/'].join('')
const FACTORY_ROOT = 'scripts/'
const SPECIFIER = /\b(?:import|export)\s[^;'"]*from\s*['"]([^'"]+)['"]|\bimport\s*\(\s*['"]([^'"]+)['"]|\bimport\s+['"]([^'"]+)['"]/g
const BUS_BLOCK = /'bus':\s*\[([^\]]*)\]/
const OWNED_PATH = /[`'"]([^`'"]+)[`'"]/g
const JS_SUFFIX = /\.js$/
const PREPARED_STATEMENT_ON_THE_BUS = /(?<!this\.)\bdb\.prepare\(/
const CURSOR_REPOSITORY = 'scripts/core/repositories/watch-cursor-rows.ts'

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

describe('the window session loop stands off the bus', () => {
  const busPaths = busOwnedPaths(read(MODULE_OWNS))

  it('the bus list read from module-owns holds the files the session loop used to import', () => {
    expect(busPaths).toEqual(expect.arrayContaining([DB, EVENTS_QUERY, QUEUE, SQLITE, TASKS_QUERY, WORKTREE_HOME]))
  })

  it('the reader sees a type-only import, a re-export, a value import and a dynamic import of a bus file', () => {
    const sample = [
      `import type { TaskRow } from '../core/tasks-query.js'`,
      `export { latestTurnOf } from '../core/queue.js'`,
      `import {\n  events,\n} from '../core/events-query.js'`,
      `const db = await import('../core/db.js')`,
      `import { objectOrEmpty } from '../core/events/stored-event.js'`,
    ].join('\n')
    expect(busImportsOf(SLICE[0]!, sample, busPaths)).toEqual([TASKS_QUERY, QUEUE, EVENTS_QUERY, DB])
  })

  it('the window session slice imports no bus-owned file', () => {
    expect(SLICE).toHaveLength(12)
    expect(SLICE.flatMap(file => busImportsOf(file, read(file), busPaths).map(target => `${file} -> ${target}`))).toEqual([])
  })

  it('no file of the slice prepares a statement; the cursor repository prepares on its own database', () => {
    expect([...SLICE, CURSOR_REPOSITORY].filter(file => PREPARED_STATEMENT_ON_THE_BUS.test(read(file)))).toEqual([CURSOR_REPOSITORY])
  })
})
