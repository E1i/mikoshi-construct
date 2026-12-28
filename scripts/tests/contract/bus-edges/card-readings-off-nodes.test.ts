import { readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'

const ROOT = path.resolve(import.meta.dirname, '../../../..')
const CARD_READINGS = 'scripts/core/card-readings.ts'
const NODES_IMPORTERS = [
  'scripts/nodes/witness/witness-candidates.ts',
  'scripts/nodes/answer/answer-candidates.ts',
  'scripts/nodes/answer/answer-source.ts',
  'scripts/nodes/answer/answer-executor.ts',
  'scripts/nodes/answer/duties/source.ts',
  'scripts/nodes/answer/duties/outcomes.ts',
  'scripts/nodes/answer/duties/stale-question.ts',
  'scripts/nodes/close/close-executor.ts',
  'scripts/nodes/close/ended-card-trees.ts',
  'scripts/nodes/update/update-candidates.ts',
  'scripts/nodes/update/update-executor.ts',
  'scripts/nodes/merge/merge-executor.ts',
  'scripts/nodes/merge/merge-candidates.ts',
  'scripts/nodes/launch/lane-assign.ts',
  'scripts/nodes/launch/card-lives.ts',
  'scripts/nodes/launch/launch-candidates.ts',
  'scripts/nodes/launch/launch-holds.ts',
  'scripts/nodes/launch/launch-root.ts',
  'scripts/nodes/restart/restart-executor.ts',
  'scripts/nodes/restart/role.ts',
  'scripts/nodes/review/pr-reopen.ts',
  'scripts/nodes/review/review-worker.ts',
  'scripts/nodes/review/pr-close.ts',
]
const SPECIFIER = /\b(?:import|export)\s[^;'"]*from\s*['"]([^'"]+)['"]|\bimport\s*\(\s*['"]([^'"]+)['"]|\bimport\s+['"]([^'"]+)['"]/g
const JS_SUFFIX = /\.js$/

function resolvedImports(file: string, source: string): string[] {
  return [...source.matchAll(SPECIFIER)].flatMap((match) => {
    const specifier = match[1] ?? match[2] ?? match[3] ?? ''
    if (!specifier.startsWith('.'))
      return []
    return [path.posix.normalize(path.posix.join(path.posix.dirname(file), specifier)).replace(JS_SUFFIX, '.ts')]
  })
}

function cardReadingsImportsOf(file: string, source: string): string[] {
  return resolvedImports(file, source).filter(target => target === CARD_READINGS)
}

describe('card-readings is off the nodes importers', () => {
  it('the reader sees a type-only import, a re-export, a value import and a side-effect import of card-readings from a node folder', () => {
    const sample = [
      `import type { StandingStop } from '../../../core/card-readings.js'`,
      `export { closedWaitIds } from '../../../core/card-readings.js'`,
      `import {\n  downgradeWaitOpenOn,\n} from '../../../core/card-readings.js'`,
      `import '../../../core/card-readings.js'`,
      `import { cardReadsOf } from '../../../core/card/card-reads.js'`,
    ].join('\n')
    expect(cardReadingsImportsOf('scripts/nodes/answer/duties/sample.ts', sample)).toHaveLength(4)
  })

  it('the nodes importers import nothing from card-readings', () => {
    const offending = NODES_IMPORTERS.flatMap(file =>
      cardReadingsImportsOf(file, readFileSync(path.join(ROOT, file), 'utf8')).map(() => file))
    expect(offending).toEqual([])
  })
})
