import type { DecisionsPort, OwnerWords } from '../scripts/policy/decisions/decisions.js'
import type { WitnessField } from '../src/card/witness-fields.js'
import type { BaseScope } from '../src/commands/intake/base-scope.js'
import type { CheckedCard } from '../src/commands/intake/check.js'
import type { DraftCard } from '../src/commands/intake/draft.js'
import type { RepositoryFacts } from '../src/commands/intake/facts.js'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { parseCard, UNCLEAR_PREFIX, WITNESSES_HEADING } from '../src/card/grammar.js'
import { runsFieldLine, witnessFieldsLine, witnessText } from '../src/card/witness-fields.js'
import { admittedCardFile, admittedLine, admittedText, blocksTail, ids, withRunsLine } from '../src/commands/intake/admit-text.js'
import { CREATED_PATHS_ARE_THE_CHANGE, createdPathsAreTheChange, deadOnTheBase, loweredWitness, unreplacedDowngrades, unreplacedFieldDowngrades, untransferred, withoutDead, withoutRefinements, WITNESS_TRANSFER_IS_NO_DOWNGRADE, witnessDowngrades, witnessIdIn, witnessTransferIsNoDowngrade, writtenByTheOwner } from '../src/commands/intake/admit-witnesses.js'
import { CARD_HEADER } from '../src/commands/intake/admit.js'
import { correctionText } from '../src/commands/intake/check.js'
import { CHOICE_BESIDE } from '../src/commands/intake/downgrade-answer.js'
import { defaultParking } from '../src/commands/intake/index.js'
import { CORRECTED_PREFIX } from '../src/commands/intake/slice.js'

const INTAKE_DIR = path.resolve(import.meta.dirname, '../src/commands/intake')
const ADMISSION = 'admit.ts'
const WITNESSES = 'admit-witnesses.ts'
const TEXT = 'admit-text.ts'
const LINE_LIMIT = 700
const NO_FACTS = {} as RepositoryFacts

const sourceOf = (part: string): string => readFileSync(path.join(INTAKE_DIR, part), 'utf8')

function fieldOf(id: string, run: string, base: WitnessField['base'], head: WitnessField['head'] = 'pass'): WitnessField {
  return { id, run, test: null, head, base, proves: 'the card works' } as WitnessField
}

const textOf = (...field: Parameters<typeof fieldOf>): string => witnessText(fieldOf(...field))

function decisionsOf(...said: Partial<OwnerWords>[]): DecisionsPort {
  return { inForce: () => said.map((each, index) => ({ decisionId: index + 1, words: '', cards: [], written: true, ...each })) }
}

describe('the admission of a card is split by duty', () => {
  it('the admission and the parts split from it have at most 700 lines each', () => {
    for (const part of [ADMISSION, WITNESSES, TEXT])
      expect(sourceOf(part).trimEnd().split('\n').length, part).toBeLessThanOrEqual(LINE_LIMIT)
  })

  it('the admission passes no name of another file through, and no part imports the admission', () => {
    expect(sourceOf(ADMISSION)).not.toMatch(/^export (?:type )?(?:\{|\*)/m)
    for (const part of [WITNESSES, TEXT])
      expect(sourceOf(part), part).not.toMatch(/'\.\/admit\.js'/)
  })
})

describe('the judgement of the witnesses stands alone', () => {
  const RED = textOf('W1', 'pnpm test', 'fail')
  const GREEN = textOf('W2', 'pnpm test', 'pass')
  const EXITS_TWO = textOf('W3', 'pnpm test', 'exit:2')
  const redRecord = (witness: string, rest: string, label = 'witness') => ({ verdict: 'red', detail: `P7: ${label} "${witness}"${rest}` })

  it('a witness that is dead on the base is found without admitting the card', () => {
    const unfit = { verdict: 'unfit', detail: `witness "${RED}" ran no test on the base abc` }
    const exits = (witness: string, status: number, label?: string) => redRecord(witness, ` exits ${status} on the clean base abc: it is so`, label)
    const readings: [string, ReturnType<typeof exits>[], boolean][] = [
      [RED, [], false],
      [RED, [unfit], true],
      [GREEN, [unfit], false],
      [RED, [exits(RED, 0)], true],
      [RED, [exits(RED, 1)], false],
      [GREEN, [exits(GREEN, 1, 'invariant')], true],
      [GREEN, [exits(GREEN, 0, 'invariant')], false],
      [EXITS_TWO, [exits(EXITS_TWO, 1)], true],
      [EXITS_TWO, [exits(EXITS_TWO, 2)], false],
      [RED, [redRecord(RED, ' matched no test on the base abc: none')], true],
      [RED, [redRecord(RED, ' was killed')], false],
      [RED, [{ ...exits(RED, 0), verdict: 'stopped' }], false],
      ['`pnpm test` is red on main', [exits('`pnpm test` is red on main', 0)], false],
      [RED, [unfit, { verdict: 'green', detail: '' }], false],
      [RED, [{ verdict: 'green', detail: '' }, unfit], true],
      [RED, [exits(RED, 0), exits(RED, 1)], false],
      [RED, [exits(RED, 0), exits(GREEN, 1)], true],
    ]
    for (const [witness, records, dead] of readings)
      expect({ witness, records, dead: deadOnTheBase(witness, records) }).toEqual({ witness, records, dead })
    expect(withoutDead([RED, GREEN], [unfit], null, NO_FACTS)).toEqual([GREEN])
  })

  it('a witness that could never be red at its admission is dead with no record of the bus', () => {
    const file = 'tests/absent.test.ts'
    const filtered = textOf('W1', `pnpm exec vitest run ${file} -t 'a name'`, 'fail')
    const facts = { exists: () => false, read: () => null, pathsNamed: () => [], commandResolves: () => true, testsCovering: () => [] } as unknown as RepositoryFacts
    const admitted = (creates: string[]): DraftCard => ({ name: 'a-card', kind: 'implement', touches: [file], creates, witnesses: [filtered], runs: [], task: '', depends: [], blocks: [], unclear: [] }) as unknown as DraftCard
    expect(withoutDead([filtered], [], admitted([]), facts)).toEqual([])
    expect(withoutDead([filtered], [], admitted([file]), facts)).toEqual([filtered])
    expect(withoutDead([filtered], [], null, facts)).toEqual([filtered])
  })

  it('a witness is lowered when it is gone or no longer red on main, and not when its fact is kept', () => {
    expect(witnessDowngrades([RED, GREEN], [RED])).toEqual([GREEN])
    expect(witnessDowngrades([RED], [textOf('W9', 'pnpm test', 'fail')])).toEqual([])
    expect(witnessDowngrades([RED], [textOf('W1', 'pnpm test', 'pass')])).toEqual([RED])
    expect(witnessDowngrades(['`pnpm test` exits 0; red on main'], ['`pnpm test` exits 0'])).toEqual(['`pnpm test` exits 0; red on main'])
    expect(witnessDowngrades(['`pnpm test` exits 0'], ['`pnpm test` exits 0; red on main'])).toEqual([])
    expect(witnessDowngrades(['`! pnpm test` exits 0; red on main'], [textOf('W1', 'pnpm test', 'pass', 'fail')])).toEqual([])
    expect(witnessDowngrades(['the page looks right'], ['the page looks fine'])).toEqual(['the page looks right'])
  })

  it('a replacement keeps the outcomes, and only one written as a field may turn a green base red', () => {
    const [was, stricter] = [textOf('W1', 'pnpm test', 'pass'), textOf('W1', 'pnpm test', 'fail')]
    expect(unreplacedFieldDowngrades([was], [was], [stricter])).toEqual([])
    expect(unreplacedDowngrades([was], [was], [stricter])).toEqual([was])
    expect(unreplacedFieldDowngrades([stricter], [stricter], [was])).toEqual([stricter])
    expect(unreplacedDowngrades([was], [was], [textOf('W2', 'pnpm test', 'pass')])).toEqual([])
    expect(unreplacedDowngrades([was], [was], [textOf('W2', 'pnpm lint', 'pass')])).toEqual([was])
    expect(unreplacedFieldDowngrades([was], [was], [textOf('W2', 'pnpm test', 'pass', 'fail')])).toEqual([was])
    expect(unreplacedFieldDowngrades(['`pnpm test` exits 0'], ['`pnpm test` exits 0'], [was])).toEqual(['`pnpm test` exits 0'])
  })

  it('a law of the owner is read from the words the owner wrote, for every card, without the choice beside them', () => {
    const laws: [(decisions: DecisionsPort) => boolean, string][] = [[witnessTransferIsNoDowngrade, WITNESS_TRANSFER_IS_NO_DOWNGRADE], [createdPathsAreTheChange, CREATED_PATHS_ARE_THE_CHANGE]]
    for (const [holds, words] of laws) {
      expect(holds(decisionsOf({ words: `Always: ${words.toUpperCase()}` }))).toBe(true)
      expect(holds(decisionsOf({ words, cards: [7] }))).toBe(false)
      expect(holds(decisionsOf({ words, written: false }))).toBe(false)
      expect(holds(decisionsOf({ words: `no${CHOICE_BESIDE}${words}` }))).toBe(false)
      expect(holds(decisionsOf())).toBe(false)
    }
    expect(writtenByTheOwner(decisionsOf({ words: `yes${CHOICE_BESIDE}no` }, { written: false })).map(({ words }) => words)).toEqual(['yes'])
  })

  it('a witness another card holds is transferred, and one with another run or test is not', () => {
    const field = fieldOf('W1', 'pnpm test', 'fail')
    const text = `Do it.\n\n${witnessFieldsLine([field])}\n`
    expect(untransferred([RED], text, [{ run: 'pnpm test', test: null }])).toEqual([])
    expect(untransferred([RED], text, [{ run: 'pnpm lint', test: null }])).toEqual([RED])
    expect(untransferred([RED], text, [{ run: 'pnpm test', test: 'a name' }])).toEqual([RED])
    expect(untransferred([RED], 'Do it.', [{ run: 'pnpm test', test: null }])).toEqual([RED])
  })

  it('an unfit witness is refined by a strict one of its own number, and the owner is shown the weaker one', () => {
    const scope = (createdAreTheChange: boolean): BaseScope => ({ dir: path.join(INTAKE_DIR, 'absent'), card: { touches: ['tests/new.test.ts'], creates: ['src/new.ts'] }, createdAreTheChange })
    const strict = textOf('W1', 'pnpm exec vitest run tests/new.test.ts', 'fail')
    const unfit = textOf('W1', 'pnpm exec vitest run tests/newdir', 'pass')
    const created = textOf('W1', 'test -f src/new.ts', 'fail')
    expect(withoutRefinements([unfit], [unfit], [strict], scope(false))).toEqual([])
    expect(withoutRefinements([unfit], [unfit], [strict.replace('W1', 'W2')], scope(false))).toEqual([unfit])
    expect(withoutRefinements([unfit], [unfit], [strict.replace('base fail', 'base pass')], scope(false))).toEqual([unfit])
    expect(withoutRefinements([created], [created], [strict], scope(false))).toEqual([created])
    expect(withoutRefinements([created], [created], [strict], scope(true))).toEqual([])
    expect(loweredWitness(unfit, [unfit], [strict], scope(false))).toEqual({ id: 'W1', old: unfit, weaker: strict, unfit: true })
    expect(loweredWitness(created, [created], [GREEN], scope(false))).toEqual({ id: 'W1', old: created, weaker: null, unfit: false })
    expect(witnessIdIn(['`a` exits 0', '`b` exits 0'], '`b` exits 0')).toBe('W2')
  })
})

describe('the text of an admitted card stands alone', () => {
  const LINE = '#12 a-card [implement/runner/S/cheap/owner] · depends #3 · blocks #4 — a tail'
  const parsed = parseCard(LINE)
  const card = parsed.kind === 'card' ? parsed.card : null

  function checkedOf(over: Partial<CheckedCard> = {}): CheckedCard {
    return { decision: 'owner', touches: ['src/a.ts', 'src/b.ts'], depends: ['#3'], blocks: ['#4'], unclear: [], corrections: [], ...over } as unknown as CheckedCard
  }

  it('the runs line is replaced, dropped or set before the witnesses, and a text with no witnesses is left alone', () => {
    const [old, runs] = [runsFieldLine(['tests/old.test.ts']), ['tests/a.test.ts']]
    const witnesses = witnessFieldsLine([fieldOf('W1', 'pnpm test', 'fail')])
    expect(withRunsLine(`a\n${old}\n${witnesses}`, runs)).toBe(`a\n${runsFieldLine(runs)}\n${witnesses}`)
    expect(withRunsLine(`a\n${old}\n${witnesses}`, [])).toBe(`a\n${witnesses}`)
    expect(withRunsLine(`a\n${witnesses}`, runs)).toBe(`a\n${runsFieldLine(runs)}\n${witnesses}`)
    expect(withRunsLine(`a\n${WITNESSES_HEADING}\n- b`, runs)).toBe(`a\n${runsFieldLine(runs)}\n${WITNESSES_HEADING}\n- b`)
    expect(withRunsLine('a\nb', runs)).toBe('a\nb')
    expect(withRunsLine('a\nb', [])).toBe('a\nb')
  })

  it('the card line is kept when nothing in it changed and is rendered with its tail when something did', () => {
    expect(card).not.toBeNull()
    expect(blocksTail(LINE)).toBe(' — a tail')
    expect(blocksTail('#12 · blocks #4, #5')).toBe('')
    expect(blocksTail('#12')).toBe('')
    expect(ids(['#3', '#14'])).toEqual([3, 14])
    expect(admittedLine(card!, checkedOf())).toBe(card!.line)
    expect(admittedLine(card!, checkedOf({ depends: [] }))).toBe('#12 a-card [implement/runner/S/cheap/owner] · depends — · blocks #4 — a tail')
    expect(admittedLine(card!, checkedOf({ blocks: ['#4', '#5'] }))).toMatch(/ · depends #3 · blocks #4,? #5 — a tail$/)
    expect(admittedLine(card!, checkedOf({ decision: 'auto' }))).toContain('/cheap/auto]')
  })

  it('the header takes the line and the touches, the body is kept, and each note is written once', () => {
    const correction = { field: 'depends', was: '#3', now: '(absent)', reason: 'merged' }
    const checked = checkedOf({ unclear: [{ field: 'runs', reason: 'names no test' }], corrections: [correction] })
    const notes = `${UNCLEAR_PREFIX}runs — names no test\n${CORRECTED_PREFIX}${correctionText(correction)}`
    const admitted = admittedText('card: old\ntouches: src/a.ts\nwho: shift\n\ncard: of the body\ntouches: of the body\n\n\n', CARD_HEADER, '#12 new', checked)
    expect(admitted).toBe(`card: #12 new\ntouches: src/a.ts, src/b.ts\nwho: shift\n\ncard: of the body\ntouches: of the body\n\n${notes}\n`)
    expect(admittedText(admitted, CARD_HEADER, '#12 new', checked)).toBe(admitted)
  })

  it('the file of a card is named by its number in the parking it is given or in the default one', () => {
    expect(admittedCardFile(12, '/parking')).toBe(path.join('/parking', '12.md'))
    expect(admittedCardFile(12)).toBe(path.join(defaultParking(), '12.md'))
  })
})
