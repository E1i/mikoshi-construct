import type { ParkedTask } from '../../src/card/parking.js'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { blocksJsonOfLine, cardHead, cardLine, decisionsOf, parseCard, pathsNamedOutside, readBodyCard } from '../../src/card/grammar.js'
import { readMilestones } from '../../src/manifest.js'

const MILESTONES = readMilestones(path.join(import.meta.dirname, '..', '..'))!

const VALID = '#123 task-card [implement/ghosts/M/cheap/owner] · depends #86, #90 · blocks #124 the board card'

describe('parseCard', () => {
  it('reads every field of a valid card and keeps the source line', () => {
    expect(parseCard(` ${VALID} `)).toEqual({
      kind: 'card',
      card: { id: 123, name: 'task-card', kind: 'implement', milestone: 'ghosts', size: 'M', contour: 'cheap', decision: 'owner', depends: [86, 90], blocks: [124], line: VALID },
    })
  })

  it('reads — as an empty list, and a free tail after blocks —', () => {
    const parsed = parseCard('#7 probe-it [probe/ice/XS/ladder/none] · depends — · blocks — a later board card')
    expect(parsed).toMatchObject({ kind: 'card', card: { kind: 'probe', decision: 'none', depends: [], blocks: [] } })
  })

  it('accepts every milestone of the list construct.json holds', () => {
    for (const milestone of MILESTONES)
      expect(parseCard(`#1 x [implement/${milestone}/S/cheap/auto] · depends — · blocks —`, MILESTONES).kind).toBe('card')
  })

  it('a card with milestone checkout and a card with milestone — parse with no milestone list', () => {
    expect(parseCard('#1 x [implement/checkout/S/cheap/auto] · depends — · blocks —')).toMatchObject({ kind: 'card', card: { milestone: 'checkout' } })
    expect(parseCard('#1 x [implement/—/S/cheap/auto] · depends — · blocks —')).toMatchObject({ kind: 'card', card: { milestone: '—' } })
  })

  it('with no milestone list a milestone that is not a slug is refused', () => {
    expect(parseCard('#1 x [implement/Check_out/S/cheap/auto] · depends — · blocks —')).toEqual({ kind: 'refused', reason: `milestone 'Check_out' must be a slug of a-z, 0-9 and '-', or '—'` })
  })

  it('with a milestone list an unknown milestone is refused', () => {
    expect(parseCard('#1 x [implement/checkout/S/cheap/auto] · depends — · blocks —', ['ghosts', 'ice'])).toEqual({ kind: 'refused', reason: `milestone 'checkout' is not one of ghosts, ice` })
    expect(parseCard('#1 x [implement/—/S/cheap/auto] · depends — · blocks —', ['ghosts', 'ice'])).toEqual({ kind: 'refused', reason: `milestone '—' is not one of ghosts, ice` })
    expect(parseCard('#1 x [implement/ice/S/cheap/auto] · depends — · blocks —', ['ghosts', 'ice']).kind).toBe('card')
  })

  it.each([
    ['probe with decision owner', '#1 x [probe/ice/S/cheap/owner] · depends — · blocks —', 'kind probe takes decision none, not owner'],
    ['implement with decision none', '#1 x [implement/ice/S/cheap/none] · depends — · blocks —', 'kind implement takes decision owner or auto, not none'],
    ['a bad size', '#1 x [implement/ice/XL/cheap/auto] · depends — · blocks —', `size 'XL' is not one of XS, S, M, L`],
    ['no · depends', '#1 x [implement/ice/S/cheap/auto] · blocks —', `'· depends <#id …|—>' must follow '[implement/ice/S/cheap/auto]'`],
    ['no · blocks', '#1 x [implement/ice/S/cheap/auto] · depends —', `'· blocks <#id …|—>' must follow the depends list`],
    ['an id that is not a number', '#a1 x [implement/ice/S/cheap/auto] · depends — · blocks —', `id '#a1' is not a number`],
    ['a name that is not a slug', '#1 Task_Card [implement/ice/S/cheap/auto] · depends — · blocks —', `name 'Task_Card' must be a slug of a-z, 0-9 and '-'`],
    ['an unknown kind', '#1 x [build/ice/S/cheap/auto] · depends — · blocks —', `kind 'build' is not one of implement, probe`],
    ['an unknown contour', '#1 x [implement/ice/S/fast/auto] · depends — · blocks —', `contour 'fast' is not one of cheap, ladder`],
    ['four fields', '#1 x [implement/ice/S/cheap] · depends — · blocks —', `'[implement/ice/S/cheap]' must hold five fields: <kind>/<milestone>/<size>/<contour>/<decision>`],
    ['depends with a tail', '#1 x [implement/ice/S/cheap/auto] · depends #2 soon · blocks —', `depends '#2 soon' must be '#<id>' entries or '—'`],
    ['blocks with no id', '#1 x [implement/ice/S/cheap/auto] · depends — · blocks the board', `blocks 'the board' must start with '#<id>' entries or '—'`],
  ])('refuses %s with its reason', (_, line, reason) => {
    expect(parseCard(line)).toEqual({ kind: 'refused', reason })
  })

  it('refuses a line with no card head and names the grammar', () => {
    expect(parseCard('task-card')).toMatchObject({ kind: 'refused', reason: expect.stringContaining('a card is \'#<id> <name> [') })
  })
})

describe('blocksJsonOfLine', () => {
  it('writes the blocks of a card line as JSON, and null for a line that is no card or no text', () => {
    expect(blocksJsonOfLine(VALID)).toBe('[124]')
    expect(blocksJsonOfLine('not a card line')).toBeNull()
    expect(blocksJsonOfLine(null)).toBeNull()
  })
})

describe('cardHead', () => {
  it('prints #<id> <name> [<kind>/…] without the lists', () => {
    const parsed = parseCard(VALID)
    expect(parsed.kind === 'card' && cardHead(parsed.card)).toBe('#123 task-card [implement/ghosts/M/cheap/owner]')
  })
})

describe('cardLine', () => {
  it('writes the line parseCard reads back to the same card', () => {
    const parsed = parseCard(VALID.replace(' the board card', ''))
    if (parsed.kind === 'refused')
      throw new Error(parsed.reason)
    const { line, ...fields } = parsed.card
    expect(cardLine(fields)).toBe(line)
  })

  it('writes an empty list as —', () => {
    const line = cardLine({ id: 9, name: 'x', kind: 'probe', milestone: 'ghosts', size: 'XS', contour: 'cheap', decision: 'none', depends: [], blocks: [] })
    expect(line).toBe('#9 x [probe/ghosts/XS/cheap/none] · depends — · blocks —')
    expect(parseCard(line).kind).toBe('card')
  })
})

describe('decisionsOf', () => {
  it('lists the decisions a kind takes, the default first', () => {
    expect(decisionsOf('implement')).toEqual(['owner', 'auto'])
    expect(decisionsOf('probe')).toEqual(['none'])
  })
})

describe('readBodyCard', () => {
  it('the body card line reads with and without the card: prefix and is written in one form', () => {
    const parsed = parseCard(VALID)
    if (parsed.kind !== 'card')
      throw new Error(parsed.reason)
    const written = cardLine(parsed.card)
    expect(written.startsWith('#123 ')).toBe(true)
    expect(readBodyCard(`${written}\n\nbody`)).toEqual(parseCard(written))
    expect(readBodyCard(`card: ${written}\n\nbody`)).toEqual(parseCard(written))
    expect(readBodyCard(` card: ${written} `)).toEqual(parseCard(written))
  })

  it('refuses a body whose first line is not a card, prefixed or not', () => {
    expect(readBodyCard('not a card\n#1 x [implement/ice/S/cheap/auto] · depends — · blocks —').kind).toBe('refused')
    expect(readBodyCard('card: not a card').kind).toBe('refused')
    expect(readBodyCard('').kind).toBe('refused')
  })
})

function parkedWith(touches: string[], creates: string[] = []): ParkedTask {
  return { task: { touches }, creates } as unknown as ParkedTask
}

describe('pathsNamedOutside', () => {
  const STOP = 'outside touches: scripts/policy/decisions/ holds the reader'

  it('a directory path in a stop is covered by a touch under it', () => {
    expect(pathsNamedOutside(parkedWith(['scripts/policy/decisions/read.ts']), STOP)).toEqual([])
    expect(pathsNamedOutside(parkedWith(['scripts/policy/decisions/**']), STOP)).toEqual([])
    expect(pathsNamedOutside(parkedWith([], ['scripts/policy/decisions/new.ts']), STOP)).toEqual([])
  })

  it('a directory path is still reported when no touch sits under it', () => {
    expect(pathsNamedOutside(parkedWith(['scripts/policy/decisions-seal.ts']), STOP)).toEqual(['scripts/policy/decisions/'])
    expect(pathsNamedOutside(parkedWith(['scripts/policy/decisions/']), STOP)).toEqual([])
  })

  it('a list of paths is compared path by path, and an empty one names nothing', () => {
    const listed = ['Dockerfile', '', 'docs/a b.md', 'scripts/a.ts', 'scripts/policy/decisions/']
    expect(pathsNamedOutside(parkedWith(['scripts/a.ts', 'scripts/policy/decisions/read.ts']), listed)).toEqual(['Dockerfile', 'docs/a b.md'])
    expect(pathsNamedOutside(parkedWith(['Dockerfile', 'docs/a b.md']), ['Dockerfile', '', 'docs/a b.md'])).toEqual([])
  })

  it('a file path in a stop still needs its exact touch', () => {
    const text = 'outside touches: scripts/policy/decisions/read.ts'
    expect(pathsNamedOutside(parkedWith(['scripts/policy/decisions/write.ts']), text)).toEqual(['scripts/policy/decisions/read.ts'])
    expect(pathsNamedOutside(parkedWith(['scripts/policy/decisions/read.ts/extra.ts']), text)).toEqual(['scripts/policy/decisions/read.ts'])
    expect(pathsNamedOutside(parkedWith(['scripts/policy/decisions/read.ts']), text)).toEqual([])
  })
})
