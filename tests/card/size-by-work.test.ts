import type { SliceSources } from '../../src/card/slice-depends.js'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { CHARACTERS_PER_TOKEN, EDDIES_FILE, LARGE_FILE_CHARACTERS, LARGE_FILE_LINES, MIGRATION_FILES, namedSymbols, NEIGHBOUR_LINES, REGISTRY_ENTRY_CHARACTERS, volumeLines, volumeSignal, workReadings } from '../../src/card/complexity.js'

const REPOSITORY = path.resolve(import.meta.dirname, '../..')
const EDDIES = readFileSync(path.join(REPOSITORY, EDDIES_FILE), 'utf8')
const PACKAGE = readFileSync(path.join(REPOSITORY, 'package.json'), 'utf8')
const FILLER_LINE = 'export const filler = computeSomethingUnrelated(input, other, third)'
const LARGE_FILE_LINE_COUNT = 1200
const GENERATED_TWIN = 'contract/module-files.json'
const GENERATED_SOURCE_TWIN = 'scripts/core/events.ts'
const LARGE_FILE = 'src/card/large.ts'
const SYMBOL = 'sizeTheWork'

function largeFile(symbol: string | null, at = LARGE_FILE_LINE_COUNT / 2): string {
  return Array.from({ length: LARGE_FILE_LINE_COUNT }, (_, line) => (line === at && symbol !== null ? `export function ${symbol}() {}` : FILLER_LINE)).join('\n')
}

function sourcesOf(files: Record<string, string>, under: Record<string, string[]> = {}): SliceSources {
  return {
    read: relative => relative === EDDIES_FILE ? EDDIES : files[relative] ?? null,
    filesUnder: relative => under[relative] ?? [],
  }
}

const HUGE = 'x'.repeat(2_000_000)

describe('a card is sized by the work it names, not by the files it touches', () => {
  it('a card touching one symbol in a 1200-line file and a generated twin sizes S', () => {
    const sources = sourcesOf({ [LARGE_FILE]: largeFile(SYMBOL), [GENERATED_TWIN]: HUGE, [GENERATED_SOURCE_TWIN]: HUGE })
    const verdict = volumeSignal([LARGE_FILE, GENERATED_TWIN, GENERATED_SOURCE_TWIN], sources, 'S', `Rename \`${SYMBOL}\` and its callers.`)

    expect(largeFile(SYMBOL).length).toBeGreaterThan(LARGE_FILE_CHARACTERS)
    expect(verdict.over).toBe(false)
    expect(verdict.raiseTo).toBeNull()
    expect(verdict.unclear).toEqual([])
    expect(verdict.tokens).toBeLessThan(largeFile(SYMBOL).length / CHARACTERS_PER_TOKEN / 10)
    expect(volumeLines(verdict)).toEqual([])
  })

  it('a generated file contributes no reading, and is read again when the card concerns its generator', () => {
    const ratchet = 'contract/ratchet.json'
    const sources = sourcesOf({ [ratchet]: HUGE, 'scripts/contract/ratchet.ts': 'export const x = 1' })

    expect(workReadings([ratchet], sources)[0]!.characters).toBe(0)
    expect(workReadings([ratchet, 'scripts/contract/ratchet.ts'], sources)[0]!.characters).toBe(REGISTRY_ENTRY_CHARACTERS)
  })

  it('a card adding one module-files.json entry is not raised to L by it', () => {
    const sources = sourcesOf({ [GENERATED_TWIN]: HUGE, 'contract/accepted.json': HUGE, 'src/card/small.ts': 'export const small = 1' })
    const verdict = volumeSignal([GENERATED_TWIN, 'contract/accepted.json', 'src/card/small.ts'], sources, 'M', 'Register `small` as one entry.')

    expect(verdict.over).toBe(false)
    expect(verdict.raiseTo).toBeNull()
    expect(workReadings(['contract/accepted.json'], sources)[0]!.characters).toBe(REGISTRY_ENTRY_CHARACTERS)
  })

  it('a large touched file the card names nothing in is unclear scope: a probe and a re-estimate, never a raise', () => {
    const touches = Array.from({ length: 6 }, (_, index) => `src/card/large-${index}.ts`)
    const sources = sourcesOf(Object.fromEntries(touches.map(touch => [touch, largeFile(null)])))
    const verdict = volumeSignal(touches, sources, 'M', 'Make the cards better.')

    expect(verdict.unclear).toEqual(touches)
    expect(verdict.over).toBe(true)
    expect(verdict.raiseTo).toBeNull()
    expect(verdict.slices).toEqual([])
    const [line] = volumeLines(verdict)
    expect(line).toContain('a short probe names what changes and the card is re-estimated, not raised')
    expect(line).not.toContain('raise its size')
  })

  it('a mechanical migration of one call pattern across many files is sized by one example, not by the file count', () => {
    const files = Array.from({ length: MIGRATION_FILES * 10 }, (_, index) => `scripts/nodes/caller-${index}.ts`)
    const body = Array.from({ length: 300 }, (_, line) => (line % 10 === 0 ? 'oldCallPattern(a, b)' : FILLER_LINE)).join('\n')
    const sources = sourcesOf(Object.fromEntries(files.map(file => [file, body])), { 'scripts/nodes': files })
    const [prefix] = workReadings(['scripts/nodes/**'], sources, 'Replace `oldCallPattern` with `newCallPattern`.')
    const explicit = workReadings(files, sources, 'Replace `oldCallPattern` with `newCallPattern`.').reduce((sum, reading) => sum + reading.characters, 0)

    expect(prefix!.characters).toBe(body.length)
    expect(explicit).toBe(body.length)
  })

  it('a prefix touch declares a boundary: files under it that the card names nothing in add no reading', () => {
    const files = ['src/card/a.ts', 'src/card/b.ts']
    const sources = sourcesOf({ 'src/card/a.ts': largeFile(null), 'src/card/b.ts': 'export const b = 1' }, { 'src/card': files })

    expect(workReadings(['src/card/**'], sources, 'Nothing named here.')[0]).toEqual({ touch: 'src/card/**', characters: 0, unclear: false })
  })

  it('named work over the budget still raises the size or slices', () => {
    const touches = ['src/card/a.ts', 'src/card/b.ts']
    const named = (symbol: string): string => Array.from({ length: 1300 }).fill(`${symbol}(${FILLER_LINE})`).join('\n')
    const sources = sourcesOf({ 'src/card/a.ts': named('alphaWork'), 'src/card/b.ts': named('betaWork') })
    const verdict = volumeSignal(touches, sources, 'M', 'Change `alphaWork` and `betaWork`.')

    expect(verdict.over).toBe(true)
    expect(verdict.raiseTo).toBe('L')
    expect(verdict.slices).toEqual([['src/card/a.ts'], ['src/card/b.ts']])
  })

  it('a generated output whose row names a package script is read again when the card touches the script file that script runs', () => {
    const generator = 'scripts/core/declarations.ts'
    const sources = sourcesOf({ 'package.json': PACKAGE, [GENERATED_TWIN]: HUGE, [GENERATED_SOURCE_TWIN]: 'export const EVENT = 1', [generator]: 'export const g = 1' })

    expect(workReadings([GENERATED_TWIN, GENERATED_SOURCE_TWIN], sources).map(reading => reading.characters)).toEqual([0, 0])
    expect(workReadings([GENERATED_TWIN, GENERATED_SOURCE_TWIN, generator], sources).map(reading => reading.characters)).toEqual([REGISTRY_ENTRY_CHARACTERS, 'export const EVENT = 1'.length, 'export const g = 1'.length])
  })

  it('an unclear file does not hide named work that alone passes the budget', () => {
    const touches = ['src/card/a.ts', 'src/card/b.ts', 'src/card/c.ts']
    const named = (symbol: string): string => Array.from({ length: 1300 }).fill(`${symbol}(${FILLER_LINE})`).join('\n')
    const sources = sourcesOf({ 'src/card/a.ts': named('alphaWork'), 'src/card/b.ts': named('betaWork'), 'src/card/c.ts': largeFile(null) })
    const verdict = volumeSignal(touches, sources, 'M', 'Change `alphaWork` and `betaWork`.')

    expect(verdict.unclear).toEqual(['src/card/c.ts'])
    expect(verdict.over).toBe(true)
    expect(verdict.raiseTo !== null || verdict.slices.length > 1).toBe(true)
  })

  it('a logic change naming a shared symbol across many files is not a migration: every file is counted', () => {
    const files = Array.from({ length: MIGRATION_FILES + 2 }, (_, index) => `src/card/module-${index}.ts`)
    const body = Array.from({ length: 130 }, (_, line) => (line === 0 ? 'import type { SliceSources } from \'./slice-depends.js\'' : FILLER_LINE)).join('\n')
    const sources = sourcesOf(Object.fromEntries(files.map(file => [file, body])))

    expect(workReadings(files, sources, 'Change how each module reads `SliceSources`.').map(reading => reading.characters)).toEqual(files.map(() => body.length))
  })

  it('a named symbol in a large file counts its direct neighbours, not the named line alone', () => {
    const named = `export function ${SYMBOL}() {}`
    const [reading] = workReadings([LARGE_FILE], sourcesOf({ [LARGE_FILE]: largeFile(SYMBOL) }), `Change \`${SYMBOL}\`.`)

    expect(reading!.characters).toBe(2 * NEIGHBOUR_LINES * (FILLER_LINE.length + 1) + named.length + 1)
  })

  it('a file large on one measure only is large: many short lines, or few long ones', () => {
    const manyShortLines = Array.from({ length: LARGE_FILE_LINES + 100 }).fill('x').join('\n')
    const fewLongLines = Array.from({ length: 10 }, () => 'y'.repeat(LARGE_FILE_CHARACTERS / 8)).join('\n')
    const sources = sourcesOf({ 'src/card/short.ts': manyShortLines, 'src/card/long.ts': fewLongLines })

    expect(manyShortLines.length).toBeLessThan(LARGE_FILE_CHARACTERS)
    expect(workReadings(['src/card/short.ts', 'src/card/long.ts'], sources, 'Nothing named.').map(reading => reading.unclear)).toEqual([true, true])
  })

  it('a *.known.json registry counts as one entry', () => {
    const known = 'scripts/policy/allowed.known.json'

    expect(workReadings([known], sourcesOf({ [known]: HUGE }))[0]!.characters).toBe(REGISTRY_ENTRY_CHARACTERS)
  })

  it('names symbols written in backticks or as compound identifiers, not plain words', () => {
    expect(namedSymbols('Replace the `VOLUME_PRINCIPLE` seam and volumeSignal in SliceSources; read_before_edit is a field of it.')).toEqual(['VOLUME_PRINCIPLE', 'volumeSignal', 'SliceSources', 'read_before_edit'])
  })
})
