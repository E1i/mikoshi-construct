import { readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'

const ROOT = path.resolve(import.meta.dirname, '../../../..')
const ENTRIES = ['scripts/window/owner-command-root.ts', 'scripts/window/window-requests-root.ts']
const HANDLERS = ['amend', 'context', 'owner-answer', 'owner-stop', 'plan', 'reach', 'request', 'requeue', 'takeover'].map(name => `scripts/window/requests/${name}.ts`)
const SLICE = [...ENTRIES, 'scripts/window/owner-command.ts', 'scripts/window/window-requests.ts', 'scripts/window/window-request-tools.ts', ...HANDLERS]
const DB = 'scripts/core/db.ts'
const BUS_READ = 'scripts/core/bus-read/index.ts'
const EVENTS_QUERY = 'scripts/core/events-query.ts'
const QUEUE = 'scripts/core/queue.ts'
const TASKS_QUERY = 'scripts/core/tasks-query.ts'
const COMPOSITION = 'scripts/supervisor/composition.ts'
const MODULE_OWNS = 'scripts/contract/factory/module-owns.ts'
const FACTORY_ROOT_TEMPLATE = ['$', '{FACTORY_ROOT}/'].join('')
const FACTORY_ROOT = 'scripts/'
const SPECIFIER = /\b(?:import|export)\s[^;'"]*from\s*['"]([^'"]+)['"]|\bimport\s*\(\s*['"]([^'"]+)['"]|\bimport\s+['"]([^'"]+)['"]/g
const BUS_BLOCK = /'bus':\s*\[([^\]]*)\]/
const OWNED_PATH = /[`'"]([^`'"]+)[`'"]/g
const JS_SUFFIX = /\.js$/
const PREPARED_STATEMENT = /\bdb\.prepare\(/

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

describe('the window request handlers stand off the bus', () => {
  const busPaths = busOwnedPaths(read(MODULE_OWNS))

  it('the bus list read from module-owns holds the files the handlers used to import', () => {
    expect(busPaths).toEqual(expect.arrayContaining([DB, BUS_READ, EVENTS_QUERY, QUEUE, TASKS_QUERY]))
  })

  it('the reader sees a type-only import, a re-export, a value import and a dynamic import of a bus file', () => {
    const sample = [
      `import type { TaskRow } from '../../core/tasks-query.js'`,
      `export { queueTask } from '../../core/queue.js'`,
      `import {\n  events,\n} from '../../core/events-query.js'`,
      `const db = await import('../../core/db.js')`,
      `import { payloadOf } from '../../core/events/stored-event.js'`,
    ].join('\n')
    expect(busImportsOf(HANDLERS[0]!, sample, busPaths)).toEqual([TASKS_QUERY, QUEUE, EVENTS_QUERY, DB])
  })

  it('the window requests slice imports no bus-owned file', () => {
    expect(SLICE).toHaveLength(14)
    expect(SLICE.flatMap(file => busImportsOf(file, read(file), busPaths).map(target => `${file} -> ${target}`))).toEqual([])
  })

  it('only the process entries of the slice take the bus from the composition root', () => {
    expect(SLICE.filter(file => relativeImportsOf(file, read(file)).includes(COMPOSITION))).toEqual(ENTRIES)
  })

  it('no file of the slice prepares a statement on the bus itself', () => {
    expect(SLICE.filter(file => PREPARED_STATEMENT.test(read(file)))).toEqual([])
  })
})
