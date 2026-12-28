import type { ReviewSliceBus } from '../../core/repositories/review-repository.js'
import type { SurvivorRow, TailsMoved, TailsParts } from '../../intake/tails-to-records.js'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, describe, expect, it } from 'vitest'
import { textSha } from '../../../src/card/text-sha.js'
import { bodySha } from '../../../src/commands/intake/confirm.js'
import { CARD_ADMITTED, CARD_DROPPED, CARD_STARTED, MUTATION_SURVIVED } from '../../core/events/events.js'
import { Rejection } from '../../core/events/stored-event.js'
import { mutationIdOf } from '../../core/quality/mutation-record.js'
import { mutationRowsOf } from '../../core/quality/mutation-rows.js'
import { cardBodyReadsOf } from '../../core/repositories/card-body-repository.js'
import { mutationRepositoryOf } from '../../core/repositories/mutation-repository.js'
import { hasLeftTheQueue } from '../../core/repositories/review-repository.js'
import { changeInProse, closingReason, movedLines, moveTails, placeOf, pullLeftBy, READ_FROM_PROSE, rowsOf, tailBodyOf, TAILS_ACTOR } from '../../intake/tails-to-records.js'
import { SUPERSEDED_TARGET, tailCardText } from '../../nodes/review/tail-card.js'
import { BusFakeStore, busOnFakeStore, slicesOnFakeStore } from '../bus/bus-fake.js'
import { projectionsOnTheFake } from '../bus/merge-bench.js'

const { appendEvent, openBus, reduce } = busOnFakeStore(DatabaseSync, Rejection)
const slicesOf = slicesOnFakeStore(Rejection) as unknown as ReviewSliceBus['slicesOf']

const NOW = '2026-12-26T10:00:00.000Z'
const HEAD = 'a'.repeat(40)
const PARENT = 7
const PR = 70
const TAIL = 100
const RELEASE = 'factory-0.53.0'
const FILE = 'scripts/a.ts'
const MOVED_TO = 'scripts/moved.ts'
const FILES: Record<string, string> = {
  [FILE]: 'const first = 1\n  if (count > 0)\n    return twice\n  use(twice)\nconst same = left + left\n',
  [MOVED_TO]: 'export const limit = size <= 5\n',
  'scripts/b.ts': 'shared(1)\n',
  'scripts/c.ts': 'shared(1)\n',
}
const CLEAR = `${FILE}:40 \`count > 0\` -> \`true\` survives, the fallback is untested`
const MOVED = `${FILE}:44 \`size <= 5\` → \`size < 5\` survives`
const GONE = `${FILE}:48 \`removed()\` -> \`kept()\` survives`
const VAGUE = `${FILE}:52 dropping the trim survives the suite`
const CLEAR_RECORD = { file: FILE, line: 2, operator: READ_FROM_PROSE, source: '  if (count > 0)', replacement: '  if (true)' }
const MOVED_RECORD = { file: MOVED_TO, line: 1, operator: READ_FROM_PROSE, source: 'export const limit = size <= 5', replacement: 'export const limit = size < 5' }
const VAGUE_ROW: SurvivorRow = { card: TAIL, words: VAGUE, file: FILE, source: 'const first = 1', replacement: 'const first = 2' }

const buses: DatabaseSync[] = []

afterEach(() => {
  for (const db of buses.splice(0))
    db.close()
})

function tailText(id: number, findings: readonly string[], name = 'a-card'): string {
  return tailCardText(id, { name, milestone: 'construct', continue: 'stop', who: 'shift', touches: ['scripts/tests/a.test.ts'] }, { parent: PARENT, pr: PR, head: HEAD, taskKey: `review:${id}`, findings })
}

interface Bench {
  parts: TailsParts
  move: (write: boolean, rows?: readonly SurvivorRow[]) => TailsMoved
  start: (card: number) => void
  rows: (type: string) => { actor: string, card_id: number, pr: number | null, head: string | null, payload: Record<string, unknown> }[]
  count: () => number
  stateOf: (card: number) => string | null | undefined
  transactions: () => number
}

function bench(cards: Readonly<Record<number, string>>, change: Partial<TailsParts> = {}): Bench {
  const db = openBus(':memory:')
  buses.push(db)
  const fold = (): void => void reduce(db, 'pending', projectionsOnTheFake())
  const append = (type: string, card: number, payload: Record<string, unknown>): void => {
    appendEvent(db, { ts: NOW, type, actor: 'worker:intake:test', cardId: card, pr: null, head: null, dedupeKey: `${type}:${card}`, payload, legacy: false })
    fold()
  }
  for (const [card, text] of Object.entries(cards))
    append(CARD_ADMITTED, Number(card), { card: text.split('\n')[0]!.slice('card: '.length), text, textSha: textSha(text), bodySha: bodySha(text) })
  let transactions = 0
  const parts: TailsParts = {
    bodies: cardBodyReadsOf(db),
    hasStarted: card => hasLeftTheQueue(slicesOf(db).where({ card })),
    pullOf: () => null,
    ownerOf: pr => pr === PR ? { card: PARENT, release: RELEASE } : null,
    moduleOf: file => file === FILE ? 'quality' : null,
    mutations: mutationRepositoryOf(db, { appendEvent, rows: mutationRowsOf }),
    append: event => appendEvent(db, event),
    together: (work) => {
      transactions += 1
      new BusFakeStore(db, Rejection).within(work)
    },
    files: { code: () => Object.keys(FILES), textOf: file => FILES[file] ?? null },
    closedAs: SUPERSEDED_TARGET,
    clock: () => new Date(NOW),
    ...change,
  }
  return {
    parts,
    move: (write, rows = []) => {
      const moved = moveTails(parts, { write, rows })
      if (write)
        fold()
      return moved
    },
    start: card => append(CARD_STARTED, card, { session: 's-1' }),
    rows: type => db.prepare('SELECT actor, card_id, pr, head, payload FROM events WHERE type = ? ORDER BY id').all(type).map(row => ({ ...row, payload: JSON.parse(String(row.payload)) as unknown })) as unknown as ReturnType<Bench['rows']>,
    count: () => Number(db.prepare('SELECT count(*) AS n FROM events').get()!.n),
    stateOf: card => cardBodyReadsOf(db).currentBodyOf(card)?.state,
    transactions: () => transactions,
  }
}

describe('the old tail cards become mutation records', () => {
  it('a tail is closed only when each of its findings is a record or gone, and the rest is printed', () => {
    const settled = tailText(TAIL, [CLEAR, MOVED, GONE])
    const vague = tailText(101, [CLEAR, VAGUE])
    const otherWork = `${tailText(102, [CLEAR])}\nRename the helper as well.\n`
    const { move, rows, stateOf, parts, transactions } = bench({ [TAIL]: settled, 101: vague, 102: otherWork })

    const moved = move(true)

    const ids = [mutationIdOf(CLEAR_RECORD), mutationIdOf(MOVED_RECORD)]
    expect(moved.closed).toEqual([TAIL])
    expect([TAIL, 101, 102].map(stateOf)).toEqual(['dropped', 'queued', 'queued'])
    expect(rows(CARD_DROPPED)).toEqual([{ actor: TAILS_ACTOR, card_id: TAIL, pr: null, head: null, payload: { from: null, to: SUPERSEDED_TARGET, bodySha: bodySha(settled), reason: `superseded by the mutation records ${ids.join(', ')}; findings whose code is gone: 1` } }])
    expect(ids.map(id => parts.mutations.record(id))).toEqual([
      { contract: 2, ...CLEAR_RECORD, card: PARENT, pr: PR, release: RELEASE, module: 'quality', state: 'open', reason: null },
      { contract: 2, ...MOVED_RECORD, card: PARENT, pr: PR, release: RELEASE, module: null, state: 'open', reason: null },
    ])
    expect(parts.mutations.openRecords()).toHaveLength(2)
    expect(rows(MUTATION_SURVIVED)[0]).toMatchObject({ actor: TAILS_ACTOR, card_id: PARENT, pr: PR, head: HEAD })
    expect(transactions()).toBe(3)
    const printed = movedLines(moved, true)
    expect(printed).toContain(`#101 needs a row, the words do not name one file, one source text and one replacement: ${VAGUE}`)
    expect(printed).toContain('#101 stays open')
    expect(printed).toContain('#102 asks for other work, or names a survivor that needs a row: Rename the helper as well.')
    expect(printed).toContain('#102 stays open')
    expect(printed).toContain(`#${TAIL} gone, \`removed()\` stands in no code file: ${GONE}`)
    expect(printed).toContain(`#${TAIL} record ${ids[0]} at ${FILE}:2: ${CLEAR}`)
    expect(printed).toContain(`#${TAIL} closed: ${closingReason(moved.tails[0]!.settled)}`)
  })

  it('without --write nothing is written, and a second run with it adds nothing', () => {
    const { move, count, transactions } = bench({ [TAIL]: tailText(TAIL, [CLEAR]), 101: tailText(101, [MOVED, VAGUE]) })
    const before = count()

    const dry = move(false)
    expect(count()).toBe(before)
    expect(transactions()).toBe(0)
    expect(movedLines(dry, false)).toContain('2 tails read, 1 would close; nothing is written without --write')
    expect(movedLines(dry, false)).toContain(`#${TAIL} would close: superseded by the mutation records ${mutationIdOf(CLEAR_RECORD)}`)

    expect(movedLines(move(true), true).at(-1)).toBe('2 tails read, 2 records written, 1 cards closed')
    expect(count()).toBe(before + 3)

    const second = move(true)
    expect(count()).toBe(before + 3)
    expect(movedLines(second, true)).toContain(`#101 already a record ${mutationIdOf(MOVED_RECORD)} at ${MOVED_TO}:1: ${MOVED}`)
    expect(second).toMatchObject({ added: 0, closed: [] })
  })

  it('a second run before the bus folded the first adds nothing either', () => {
    const { parts, count } = bench({ [TAIL]: tailText(TAIL, [CLEAR]), 101: tailText(101, [MOVED, VAGUE]) })
    moveTails(parts, { write: true, rows: [] })
    const after = count()
    expect(moveTails(parts, { write: true, rows: [] })).toMatchObject({ added: 0, closed: [] })
    expect(count()).toBe(after)
  })

  it('a row of the window settles the finding whose words it repeats, and two rows make two records of it', () => {
    const { move, stateOf, parts } = bench({ [TAIL]: tailText(TAIL, [VAGUE]) })
    const rows = [VAGUE_ROW, { ...VAGUE_ROW, source: 'count > 0', replacement: 'true' }]
    const stray = { ...VAGUE_ROW, card: 999 }

    const moved = move(true, [...rows, stray])

    expect(moved).toMatchObject({ added: 2, closed: [TAIL], unusedRows: [stray] })
    expect(stateOf(TAIL)).toBe('dropped')
    expect(parts.mutations.openRecords().map(({ line, replacement }) => [line, replacement])).toEqual([[1, 'const first = 2'], [2, '  if (true)']])
    expect(movedLines(moved, true)).toContain(`the row of #999 matches no finding and no words that stand once in a tail that never started: ${VAGUE}`)
  })

  describe('a survivor a paragraph states', () => {
    const FIRST = '(M1) dropping the count guard survives'
    const SECOND = '(M2) a changed first\nis held by no test'
    const OTHER = 'Also restore the writer of the file map.'
    const FIRST_ROW: SurvivorRow = { card: TAIL, words: FIRST, file: FILE, source: 'count > 0', replacement: 'true' }
    const SECOND_ROW: SurvivorRow = { ...VAGUE_ROW, words: SECOND }
    const byHand = (paragraph: string): string => `${tailText(TAIL, []).split('\n\n')[0]}\n\n${paragraph}\n`
    const withPull = { pullOf: () => ({ pr: PR, head: HEAD }) }

    it('is recorded from a row that quotes it, and the card closes when the rows quote all its words', () => {
      const { move, stateOf, parts } = bench({ [TAIL]: byHand(`${FIRST}; ${SECOND}.`) }, withPull)

      expect(move(true, [SECOND_ROW, FIRST_ROW])).toMatchObject({ added: 2, closed: [TAIL], unusedRows: [], tails: [{ otherWork: [] }] })
      expect(stateOf(TAIL)).toBe('dropped')
      expect(parts.mutations.openRecords().map(({ line }) => line).sort()).toEqual([1, 2])
    })

    it('takes several rows that quote the whole paragraph', () => {
      const words = `${FIRST}; ${SECOND}.`
      const { move } = bench({ [TAIL]: byHand(words) }, withPull)
      expect(move(true, [{ ...FIRST_ROW, words }, { ...SECOND_ROW, words }])).toMatchObject({ added: 2, closed: [TAIL], unusedRows: [] })
    })

    it.each([OTHER, 'Переименуй помощника.'])('is recorded while the card stays open for the words no row quotes: %s', (other) => {
      const { move, stateOf } = bench({ [TAIL]: byHand(`${FIRST}; ${SECOND}. ${other}`) }, withPull)

      const moved = move(true, [FIRST_ROW, SECOND_ROW])

      expect(moved).toMatchObject({ added: 2, closed: [], unusedRows: [] })
      expect(stateOf(TAIL)).toBe('queued')
      expect(movedLines(moved, true)).toContain(`#${TAIL} asks for other work, or names a survivor that needs a row: . ${other}`)
      expect(move(true, [FIRST_ROW, SECOND_ROW])).toMatchObject({ added: 0, closed: [] })
    })

    it('leaves the card open when its row names no single line', () => {
      const { move } = bench({ [TAIL]: byHand(FIRST) }, withPull)
      expect(move(true, [{ ...FIRST_ROW, source: 'twice' }])).toMatchObject({ added: 0, closed: [], tails: [{ settled: [{ kind: 'unclear', words: FIRST }], otherWork: [] }] })
    })

    it('is not taken from words that stand twice in the card', () => {
      const { move } = bench({ [TAIL]: byHand(`${FIRST}\n\n${FIRST}`) }, withPull)
      expect(move(true, [FIRST_ROW])).toMatchObject({ added: 0, closed: [], unusedRows: [FIRST_ROW], tails: [{ otherWork: [FIRST, FIRST] }] })
    })

    it('keeps the other words when the quotes of two rows overlap', () => {
      const { move } = bench({ [TAIL]: byHand(`Rename it. ${FIRST} today`) }, withPull)
      const inner = { ...FIRST_ROW, words: 'the count guard' }
      expect(move(true, [inner, FIRST_ROW])).toMatchObject({ added: 1, closed: [], tails: [{ otherWork: ['Rename it.', 'today'] }] })
    })
  })

  it('a row that does not stand on one line leaves the card open', () => {
    const { move, count } = bench({ [TAIL]: tailText(TAIL, [VAGUE]) })
    const before = count()
    expect(move(true, [VAGUE_ROW, { ...VAGUE_ROW, source: 'twice' }])).toMatchObject({ added: 1, closed: [] })
    expect(count()).toBe(before + 1)
  })

  it('reads only a card whose name ends in -tail, that never started and is not closed', () => {
    const pack = tailText(102, [CLEAR]).replace('a-card-tail [', 'merge-mutations [')
    const { move, start, stateOf } = bench({ [TAIL]: tailText(TAIL, [CLEAR]), 101: tailText(101, [CLEAR]), 102: pack })
    start(101)

    expect(move(true).tails.map(({ card }) => card)).toEqual([TAIL])
    expect([101, 102].map(stateOf)).toEqual(['running', 'queued'])
    expect(move(true).tails).toEqual([])
  })

  it('a mutation the bus already holds under another operator is not recorded twice, and the card names that record', () => {
    const { move, parts } = bench({ [TAIL]: tailText(TAIL, [CLEAR]), 101: tailText(101, [MOVED]) })
    const fromCi = { ...CLEAR_RECORD, operator: 'code:condition-true', card: PARENT, pr: PR, release: null, module: null }
    const unchecked = { ...MOVED_RECORD, operator: 'code:<=', card: PARENT, pr: PR, release: null, module: null, reason: 'the time ran out' }
    parts.mutations.survived(NOW, 'worker:ci:test', HEAD, fromCi)
    mutationRepositoryOf(buses[0]!, { appendEvent, rows: mutationRowsOf }).unchecked(NOW, 'worker:ci:test', HEAD, unchecked)
    reduce(buses[0]!, 'pending', projectionsOnTheFake())

    const moved = move(true)

    expect(moved).toMatchObject({ added: 0, closed: [TAIL, 101] })
    expect(moved.tails.map(({ settled }) => closingReason(settled))).toEqual([fromCi, unchecked].map(mutation => `superseded by the mutation records ${mutationIdOf(mutation)}`))
  })

  it('a card that names no pull request takes the one of its parent, and with none its finding is printed', () => {
    const text = `card: #${TAIL} by-hand-tail [implement/construct/S/cheap/auto] · depends #${PARENT} · blocks —\nbranch: feat/by-hand-tail\ntouches: scripts/tests/a.test.ts\ncontinue: stop\nwho: shift\n\n- ${CLEAR}\n`
    const orphan = bench({ [TAIL]: text })
    expect(orphan.move(true)).toMatchObject({ added: 0, closed: [], tails: [{ settled: [{ kind: 'unclear', why: 'the card names no pull request that left the survivor' }] }] })

    const asked: number[] = []
    const { move, rows } = bench({ [TAIL]: text }, { pullOf: card => asked.push(card) > 0 ? { pr: 71, head: HEAD } : null })
    expect(move(true).closed).toEqual([TAIL])
    expect(asked).toEqual([PARENT])
    expect(rows(MUTATION_SURVIVED)).toMatchObject([{ card_id: PARENT, pr: 71, head: HEAD, payload: { release: null } }])
  })

  it.each([
    `Tail of #8 (PR #71, merged 16104aa2), from its review.`,
    `Review tail of #8 (PR #71, pass on 3dbab6f).`,
    `Tail of card #8: the owner merges PR #71 as it is.`,
  ])('a card cut by hand takes the pull request of the card it names, not of the one it depends on: %s', (opening) => {
    const text = `${tailText(TAIL, []).split('\n\n')[0]}\n\n${opening}\n\n- ${CLEAR}\n`
    const asked: number[] = []
    const { move, rows } = bench({ [TAIL]: text }, { pullOf: card => asked.push(card) > 0 ? { pr: 71, head: HEAD } : null })

    expect(move(true)).toMatchObject({ added: 1, closed: [], tails: [{ otherWork: [opening] }] })
    expect(asked).toEqual([8])
    expect(rows(MUTATION_SURVIVED)).toMatchObject([{ card_id: 8, pr: 71, head: HEAD }])

    const another = bench({ [TAIL]: text }, { pullOf: () => ({ pr: 72, head: HEAD }) })
    expect(another.move(true)).toMatchObject({ added: 0, tails: [{ settled: [{ kind: 'unclear', why: 'the card names no pull request that left the survivor' }] }] })
  })

  it('a card with no finding stays open', () => {
    const { move } = bench({ [TAIL]: tailText(TAIL, []) })
    expect(move(true)).toMatchObject({ closed: [], tails: [{ settled: [], closes: false }] })
  })
})

describe('the body of a tail card', () => {
  it('holds its findings, the pull request of the review and nothing else for a card the bus cut', () => {
    expect(tailBodyOf(tailText(TAIL, [CLEAR, `${VAGUE}\nover two lines`]))).toEqual({ findings: [CLEAR, `${VAGUE}\nover two lines`], otherWork: [], onlyMutations: true, pull: { pr: PR, head: HEAD }, origin: { card: PARENT, pr: PR } })
  })

  it.each([
    ['because every finding was a surviving mutation (D-638). Kill each one with a test; the findings, word for word:', true],
    ['with surviving mutations (D-638). Kill each surviving mutation with a test; the mutations, word for word:', true],
    ['with a surviving mutation (D-638). Kill it with a test; the finding, word for word:', true],
    ['because every finding was a surviving mutation or a note on the pull request body (D-638). Kill each surviving mutation with a test and settle each body note through the pull request body; the findings, word for word:', false],
  ])('reads an earlier wording as no other work: recorded pass %s', (wording, onlyMutations) => {
    const text = `card: x\n\nTail of card #${PARENT}: the review of PR #${PR} at ${HEAD} recorded pass ${wording}\n\n- ${CLEAR}\n`
    expect(tailBodyOf(text)).toEqual({ findings: [CLEAR], otherWork: [], onlyMutations, pull: { pr: PR, head: HEAD }, origin: { card: PARENT, pr: PR } })
  })

  it('takes neither the witnesses of a card nor the notes of intake for a finding or other work', () => {
    const notes = 'runs: ["a"]\nwitnesses: []\nunclear: touches — a\ncorrected: a\nseam: volume\nrisk: R4'
    expect(tailBodyOf(`card: x\n\n- ${CLEAR}\nWitnesses:\n- ${MOVED}\nand more of it\n\n${notes}\n\n- ${GONE}\n`)).toMatchObject({ findings: [CLEAR, GONE], otherWork: [] })
  })

  it('takes a sentence added to the wording of the bus as other work', () => {
    const added = tailText(TAIL, [CLEAR]).replace('word for word:', 'word for word: and rename the helper')
    expect(tailBodyOf(added)).toMatchObject({ otherWork: [expect.stringContaining('and rename the helper')], onlyMutations: false })
  })

  it('has nothing in a text with no body', () => {
    expect(tailBodyOf('card: x')).toEqual({ findings: [], otherWork: [], onlyMutations: false, pull: null, origin: null })
  })
})

describe('the pull request a card left', () => {
  const rows = [{ pr: 60, head: 'b' }, { pr: PR, head: null }]

  it('is its last one, at the head the bus holds', () => {
    expect(pullLeftBy([...rows, { pr: 71, head: HEAD }], () => [])).toEqual({ pr: 71, head: HEAD })
  })

  it('takes the last observed head when a merged row holds none', () => {
    const observed = [{ pr: PR, head: 'old' }, { pr: PR, head: HEAD }, { pr: PR, head: null }, { pr: 60, head: 'b' }]
    expect(pullLeftBy(rows, () => observed)).toEqual({ pr: PR, head: HEAD })
  })

  it('is unknown with no row or no head', () => {
    expect(pullLeftBy([], () => [{ pr: PR, head: HEAD }])).toBeNull()
    expect(pullLeftBy(rows, () => [{ pr: 60, head: 'b' }])).toBeNull()
  })
})

describe('a survivor in prose', () => {
  it.each([
    [CLEAR, 'count > 0', 'true'],
    [`replacing \`a\` with \`b\` in ${FILE} survives`, 'a', 'b'],
    [`\`${FILE}:4\`: changed \`a\` to \`b\` survives`, 'a', 'b'],
    [`${FILE}: \`a()\` => \`\` survives`, 'a()', ''],
  ])('is read from %s', (words, source, replacement) => {
    expect(changeInProse(words, false)).toEqual({ file: FILE, source, replacement })
  })

  it('needs no word on surviving only in a card the bus cut', () => {
    const words = `${FILE}: \`a\` -> \`b\``
    expect(changeInProse(words, true)).toEqual({ file: FILE, source: 'a', replacement: 'b' })
    expect(changeInProse(words, false)).toBeNull()
  })

  it.each([
    ['no file', '`a` -> `b` survives'],
    ['no pair', VAGUE],
    ['two files', `${FILE} and scripts/b.ts: \`a\` -> \`b\` survives`],
    ['two pairs', `${FILE}: \`a\` -> \`b\` and \`c\` -> \`d\` survive`],
    ['a chain', `${FILE}: \`a\` -> \`b\` -> \`c\` survives`],
    ['a second survivor', `${FILE}: \`a\` -> \`b\` survives; dropping the sort survives`],
    ['other code', `${FILE}: \`a\` -> \`b\` and the dropped \`.trim()\` survive`],
    ['a second line', `${FILE}: \`a\` -> \`b\` survives\nand so on`],
    ['a pair no word makes a change', `${FILE}: calling \`a\` with \`b\` survives`],
  ])('is left to the window when it names %s', (_what, words) => {
    expect(changeInProse(words, true)).toBeNull()
  })
})

describe('the place of a source text', () => {
  const files = { code: () => Object.keys(FILES), textOf: (file: string) => FILES[file] ?? null }
  const place = (source: string, file = FILE, replacement = 'x'): ReturnType<typeof placeOf> => placeOf(files, { file, source, replacement })

  it('is the one line that holds it, in the named file first and then in one other', () => {
    expect(place('count > 0')).toEqual({ kind: 'placed', file: FILE, line: 2, source: '  if (count > 0)', replacement: '  if (x)' })
    expect(place('size <= 5')).toMatchObject({ kind: 'placed', file: MOVED_TO, line: 1 })
    expect(place('shared(1)', 'scripts/b.ts')).toMatchObject({ kind: 'placed', file: 'scripts/b.ts', line: 1 })
    expect(place('nowhere()')).toEqual({ kind: 'gone' })
  })

  it.each([
    ['two lines of the file', 'twice', `the source text stands on 2 lines of ${FILE}`],
    ['two other files', 'shared(1)', `the source text left ${FILE} and stands on 2 lines of other files`],
    ['one line twice', 'left', `the source text stands more than once on ${FILE}:5`],
    ['a part of a word at its end', 'coun', `the source text is only a part of a word on ${FILE}:2`],
    ['a part of a word at its start', 'ount > 0', `the source text is only a part of a word on ${FILE}:2`],
    ['a cut text', 'count …', 'the source text is empty, cut short or longer than one line'],
    ['a blank text', ' ', 'the source text is empty, cut short or longer than one line'],
    ['two lines', 'const first = 1\n  if (count > 0)', 'the source text is empty, cut short or longer than one line'],
  ])('is not known for %s', (_what, source, why) => {
    expect(place(source)).toEqual({ kind: 'unclear', why })
  })

  it('is not known when the replacement changes nothing or is cut short', () => {
    expect(place('count > 0', FILE, 'count > 0')).toEqual({ kind: 'unclear', why: 'the replacement is the source text itself' })
    expect(place('count > 0', FILE, 'count > …')).toEqual({ kind: 'unclear', why: 'the replacement is cut short' })
    expect(place('count > 0', FILE, '=== null')).toEqual({ kind: 'unclear', why: 'the replacement is cut short' })
    expect(place(' > 0', FILE, ' >= 0')).toMatchObject({ kind: 'placed', replacement: '  if (count >= 0)' })
  })
})

describe('the rows of the window', () => {
  it('are read from a list, with an empty replacement allowed', () => {
    const row = { ...VAGUE_ROW, replacement: '' }
    expect(rowsOf(JSON.stringify([row]))).toEqual([row])
  })

  it.each([
    [{}, 'the rows are not a list'],
    [[VAGUE_ROW, null], 'row 2 is not an object'],
    [[{ ...VAGUE_ROW, card: '100', source: '' }], 'row 1 has no card; row 1 has no source'],
    [[{ ...VAGUE_ROW, words: ' ' }], 'row 1 has no words'],
  ])('are refused as %j', (rows, why) => {
    expect(() => rowsOf(JSON.stringify(rows))).toThrow(why)
  })
})
