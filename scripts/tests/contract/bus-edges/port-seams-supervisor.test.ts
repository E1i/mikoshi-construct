import { readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'

const ROOT = path.resolve(import.meta.dirname, '../../../..')
const MODULE_OWNS = 'scripts/contract/factory/module-owns.ts'
const COMPOSITION = 'scripts/supervisor/composition.ts'
const SEAMS = [
  'scripts/supervisor/bus-heal.ts',
  'scripts/supervisor/bus-snapshot.ts',
  'scripts/supervisor/dead-ends.ts',
  'scripts/supervisor/derive-queues.ts',
  'scripts/supervisor/executor-lease.ts',
  'scripts/supervisor/expected-time.ts',
  'scripts/supervisor/gate-run-spool.ts',
  'scripts/supervisor/generation-handover.ts',
  'scripts/supervisor/heartbeat.ts',
  'scripts/supervisor/liveness-judge.ts',
  'scripts/supervisor/recorded-worker.ts',
  'scripts/supervisor/reducer-loop.ts',
  'scripts/supervisor/reducer-thread.ts',
  'scripts/supervisor/release-waits.ts',
  'scripts/supervisor/review-bg.ts',
  'scripts/supervisor/scheduler.ts',
  'scripts/supervisor/session-view.ts',
  'scripts/supervisor/signal-sent.ts',
  'scripts/supervisor/stalled-sessions.ts',
  'scripts/supervisor/wait-lifts.ts',
]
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

function busOwnedPaths(): string[] {
  const block = BUS_BLOCK.exec(read(MODULE_OWNS))?.[1] ?? ''
  return [...block.matchAll(OWNED_PATH)].map(match => match[1]!.replace(FACTORY_ROOT_TEMPLATE, FACTORY_ROOT))
}

function busImportsOf(file: string, source: string, busPaths: readonly string[]): string[] {
  return [...source.matchAll(SPECIFIER)]
    .map(match => match[1] ?? match[2] ?? match[3] ?? '')
    .filter(specifier => specifier.startsWith('.'))
    .map(specifier => resolved(file, specifier))
    .filter(target => busPaths.includes(target))
}

describe('the supervisor reaches the bus only through a port', () => {
  const busPaths = busOwnedPaths()

  it('the reader sees a type import, a value import over lines, a re-export and a dynamic import of a bus file', () => {
    const sample = [
      `import type { Lease } from '../core/lease.js'`,
      `import {\n  appendEvent,\n} from '../core/db.js'`,
      `export { pidOfProcess } from '../core/db.js'`,
      `const bus = await import('../ports/bus-read.js')`,
      `import { PREFIX } from './bg.js'`,
    ].join('\n')
    expect(busImportsOf(SEAMS[0]!, sample, busPaths)).toEqual(['scripts/core/lease.ts', 'scripts/core/db.ts', 'scripts/core/db.ts', 'scripts/ports/bus-read.ts'])
  })

  it('composition binds the real bus, so it still imports the bus core', () => {
    expect(busImportsOf(COMPOSITION, read(COMPOSITION), busPaths)).not.toEqual([])
  })

  it.each(SEAMS)('%s imports no file the bus owns', (file) => {
    expect(busImportsOf(file, read(file), busPaths)).toEqual([])
  })
})
