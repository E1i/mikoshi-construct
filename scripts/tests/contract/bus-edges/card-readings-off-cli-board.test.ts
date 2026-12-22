import { readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'

const ROOT = path.resolve(import.meta.dirname, '../../../..')
const CARD_READINGS = 'scripts/core/card-readings.ts'
const CLI_BOARD_IMPORTERS = [
  'scripts/cli/board-page.ts',
  'scripts/cli/board-warnings.ts',
  'scripts/cli/card.ts',
  'src/commands/board/bus-panel.ts',
  'src/commands/board/drain.ts',
  'src/commands/board/goal.ts',
  'src/commands/board/heal.ts',
  'src/commands/board/index.ts',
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

describe('card-readings is off the cli/board importers', () => {
  it('the reader sees a type-only import, a re-export and a value import of card-readings', () => {
    const sample = [
      `import type { EventRow } from '../core/card-readings.js'`,
      `export type { TaskRow } from '../core/card-readings.js'`,
      `import {\n  linkedPrs,\n} from '../core/card-readings.js'`,
      `import { busCardReads } from '../core/bus-readings.js'`,
    ].join('\n')
    expect(cardReadingsImportsOf('scripts/cli/sample.ts', sample)).toHaveLength(3)
  })

  it('the cli/board importers import nothing from card-readings', () => {
    const offending = CLI_BOARD_IMPORTERS.flatMap(file =>
      cardReadingsImportsOf(file, readFileSync(path.join(ROOT, file), 'utf8')).map(() => file))
    expect(offending).toEqual([])
  })
})
