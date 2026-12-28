import { describe, expect, it } from 'vitest'
import { parseParkingFile } from '../src/card/parking.js'
import { checkDraft } from '../src/commands/intake/check.js'
import { parseDraft } from '../src/commands/intake/draft.js'
import { sliceCards } from '../src/commands/intake/slice.js'

const VISUAL = { name: 'sample', styles: ['look/**'], markup: ['pages/**'], logic: ['\\{\\{'] }
const GEOMETRY = { id: 'W1', run: 'node scripts/construct/geometry-witness.mjs --base a --head b --page /', test: null, head: 'pass', base: 'fail', proves: 'nothing else moved' }
const PLAIN = { id: 'W1', run: 'pnpm exec vitest run tests/look.test.ts', test: 'the look', head: 'pass', base: 'fail', proves: 'the look' }

interface Case { touches: string[], creates?: string[], witness?: object, contour?: string, records?: Record<string, unknown> }

function admitted({ touches, creates = [], witness = GEOMETRY, contour = 'cheap', records = { 'construct.json': { visual: VISUAL } } }: Case): string {
  const draft = parseDraft(JSON.stringify({ choices: [], choicesChecked: 'the drafted paths were read', cards: [{ name: 'look', kind: 'implement', milestone: 'construct', size: 'S', contour, touches, creates, task: 'Widen the field.', witnesses: [witness] }] }))
  if (draft.kind !== 'draft')
    throw new Error(draft.reasons.join('; '))
  const repository = { exists: () => true, pathsNamed: () => [], commandResolves: () => true, testsCovering: () => [], read: (file: string) => file in records ? JSON.stringify(records[file]) : null }
  const checked = checkDraft(draft.cards, [80], { taken: new Set(), parked: new Set(), done: new Set(), merged: new Set(), repository })
  const sliced = sliceCards(checked, [80], { filesUnder: () => [], read: () => null })
  if (sliced.kind !== 'sliced')
    throw new Error(sliced.reasons.join('; '))
  return sliced.cards[0]!.text
}

function visualLines(text: string): string[] {
  return text.split('\n').filter(line => line.startsWith('visual: '))
}

describe('intake and a visual-only card', () => {
  it('intake marks a card visual only with a geometry witness and touches inside the adapter', () => {
    const marked = admitted({ touches: ['look/field.css', 'pages/home.tpl', 'look/new.css', '.changeset/**'], creates: ['look/new.css'] })
    expect(visualLines(marked)).toEqual([expect.stringContaining('geometry witness: W1')])

    expect(visualLines(admitted({ touches: ['look/field.css'], witness: PLAIN }))).toEqual([])
    expect(visualLines(admitted({ touches: ['look/field.css', 'server/pay.ts'] }))).toEqual([])
    expect(visualLines(admitted({ touches: ['look/field.css', 'server/new.ts'], creates: ['server/new.ts'] }))).toEqual([])
    expect(visualLines(admitted({ touches: ['look/field.css'], records: {} }))).toEqual([])
  })

  it('reads the adapter of an attached repository from its attach record', () => {
    expect(visualLines(admitted({ touches: ['look/field.css'], records: { '.construct/attach.json': { recordVersion: 4, visual: VISUAL } } }))).toHaveLength(1)
  })

  it('leaves the contour of the card as it was', () => {
    const parsed = parseParkingFile('80.md', admitted({ touches: ['look/field.css'] }))
    expect(parsed.kind === 'parked' && parsed.parked.task.card.contour).toBe('cheap')
  })
})
