import type { Ways } from '../../ci/repository-paths.js'
import { describe, expect, it } from 'vitest'
import { anyWay, besideAUrl, EVERY_WAY, EVERYTHING, fileWay, filledWays, inSequence, inside, meets, parentOf, pathsNamed, relativeWays, ROOT_WAY, UNKNOWN_WAY } from '../../ci/repository-paths.js'
import { anyOf, ELSEWHERE, isTracked, joined, namedInTheRepository, placeOfText, placeOfTheModule, publishedOnly, readPaths, REPOSITORY } from '../../ci/repository-places.js'

const text = (value: string): Ways<never> => [[value]]
const under = (...parts: string[]): Ways<never> => inSequence([ROOT_WAY, ...parts.map(text)], '/')

describe('the paths a read names', () => {
  it.each([
    ['a file under the root', under('docs', 'a.md'), ['docs/a.md']],
    ['a file reached upwards', inSequence([fileWay('scripts/ci'), text('../../docs/a.md')], '/'), ['docs/a.md']],
    ['the root itself', ROOT_WAY, [EVERYTHING]],
    ['every tracked file', EVERY_WAY, [EVERYTHING]],
    ['a path with no known start', UNKNOWN_WAY, [EVERYTHING]],
    ['a path outside the repository', under('..', 'other'), []],
    ['a known folder and an unknown tail', inside(under('docs')), ['docs']],
    ['a known folder, an unknown one and a known tail', inSequence([inside(under('docs')), text('a.md')], '/'), ['docs']],
    ['a name with known first letters', inSequence([under('docs/note-'), UNKNOWN_WAY], ''), ['docs/note-*']],
    ['the folder of an unknown file', parentOf(inside(under('docs'))), ['docs']],
    ['a step above an unknown folder', parentOf(parentOf(inside(under('docs')))), ['docs', EVERYTHING]],
    ['the folder of a file', parentOf(fileWay('docs/a.md')), ['docs']],
    ['a url beside a module', besideAUrl(text('../docs/a.md'), fileWay('scripts/x.ts')), ['docs/a.md']],
    ['a url inside a folder', besideAUrl(text('a.md'), under('docs/')), ['docs/a.md']],
    ['a path taken from the root again', inSequence([under('scripts'), under('docs')], '/'), ['docs']],
    ['one of two paths', anyWay([under('docs'), under('src')]), ['docs', 'src']],
    ['a remainder of the root', relativeWays(ROOT_WAY, inside(under('docs'))), ['docs']],
    ['a remainder of a folder', relativeWays(under('scripts'), under('scripts/ci/a.ts')), ['ci/a.ts']],
    ['a remainder of a folder whose name only begins alike', relativeWays(under('scripts'), under('scripts-old/a.ts')), [EVERYTHING]],
    ['a pattern that leaves out', text('!docs/**'), []],
  ])('%s', (_, ways, expected) => {
    expect(pathsNamed(ways)).toEqual(expected)
  })

  it('a parameter is filled by what the caller hands over', () => {
    const file = {}
    const ways: Ways<object> = inSequence<object>([ROOT_WAY, [[file]]], '/')
    expect(pathsNamed(filledWays(ways, () => anyWay([text('AGENTS.md'), text('docs/a.md')])))).toEqual(['AGENTS.md', 'docs/a.md'])
    expect(pathsNamed(filledWays(ways, () => UNKNOWN_WAY))).toEqual([EVERYTHING])
  })

  it('a path that grows without end and a choice that grows without end widen, never fail', () => {
    let deep: Ways<never> = ROOT_WAY
    for (let step = 0; step < 100; step++)
      deep = inSequence([deep, text('a')], '/')
    expect(pathsNamed(deep)).toHaveLength(1)
    expect(meets([`${'a/'.repeat(100)}b`], pathsNamed(deep))).toBe(true)
    const many: Ways<never> = Array.from({ length: 600 }, (_, index) => [`f${index}`])
    expect(pathsNamed(inSequence([ROOT_WAY, many], '/'))).toEqual([EVERYTHING])
  })
})

describe('a changed path meets a read', () => {
  it.each([
    ['docs/a.md', 'docs/a.md', true],
    ['docs/new/a.md', 'docs', true],
    ['docs-old/a.md', 'docs', false],
    ['scripts/cli/a-root.ts', 'scripts/**/*-root.ts', true],
    ['scripts/cli/a.ts', 'scripts/**/*-root.ts', false],
    ['.claude/rules/a.md', '**/*.md', true],
    ['docs/note-1/a.md', 'docs/note-*', true],
    ['LICENSE', EVERYTHING, true],
  ])('%s and %s: %s', (changed, read, expected) => {
    expect(meets([changed], [read])).toBe(expected)
  })

  it('no change meets nothing', () => {
    expect(meets([], [EVERYTHING])).toBe(false)
  })
})

describe('the place a read names', () => {
  it('a text is a path of the repository unless it is absolute, a sentence or an untracked folder', () => {
    expect(['docs/a.md', '/tmp/a', 'https://a.b', 'node_modules/a', 'tests/fixtures/a', '.git/config'].map(value => isTracked(placeOfText(value)))).toEqual([true, false, false, false, false, false])
    expect(readPaths(joined([REPOSITORY, placeOfText('docs')]))).toEqual(['docs'])
    expect(readPaths(joined([ELSEWHERE, placeOfText('docs')]))).toEqual([])
    expect(readPaths(joined([REPOSITORY, placeOfText('dist')]))).toEqual([])
    expect(readPaths(anyOf([placeOfText('AGENTS.md'), placeOfText('node_modules/a')]))).toEqual(['AGENTS.md'])
    expect(readPaths(placeOfTheModule('dirname', 'scripts/ci/a.ts'))).toEqual(['scripts/ci'])
  })

  it('code that runs keeps only what the package publishes, and text it is handed with no place is forgotten', () => {
    expect(readPaths(publishedOnly(joined([REPOSITORY, placeOfText('templates/base')])))).toEqual(['templates/base'])
    expect(readPaths(publishedOnly(joined([REPOSITORY, placeOfText('contract/a.json')])))).toEqual([])
    const note = { ...ELSEWHERE, ways: text('a note') }
    expect(namedInTheRepository([note], true)[0]!.ways).toEqual(UNKNOWN_WAY)
    expect(namedInTheRepository([note, REPOSITORY], true)[0]!.ways).toEqual(note.ways)
  })
})
