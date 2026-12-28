import type { MutationRecord } from '../../core/quality/mutation-record.js'
import { describe, expect, it } from 'vitest'
import { MUTATION_STATES, mutationIdOf, parseMutation } from '../../core/quality/mutation-record.js'

const RECORD: MutationRecord = { contract: 2, file: 'src/a.ts', line: 3, operator: 'code:===', source: '===', replacement: '!==', card: 7, pr: 70, release: 'factory-0.53.0', module: 'quality', state: 'open', reason: null }
const REASON = 'no test loads its file'
const REASON_OUT_OF_PLACE = 'mutation.reason: expected the reason of an unchecked mutation, and null in any other state'

const REFUSED: readonly { name: string, value: unknown, refused: string[] }[] = [
  { name: 'a list', value: [], refused: ['mutation: expected an object'] },
  { name: 'null', value: null, refused: ['mutation: expected an object'] },
  { name: 'a text', value: 'mutation', refused: ['mutation: expected an object'] },
  { name: 'another version', value: { ...RECORD, contract: 3 }, refused: ['mutation.contract: expected contract version 2'] },
  { name: 'an empty file', value: { ...RECORD, file: '' }, refused: ['mutation.file: expected text that is not empty'] },
  { name: 'line zero', value: { ...RECORD, line: 0 }, refused: ['mutation.line: expected a positive whole number'] },
  { name: 'a line written as text', value: { ...RECORD, line: '3' }, refused: ['mutation.line: expected a positive whole number'] },
  { name: 'half a line', value: { ...RECORD, line: 1.5 }, refused: ['mutation.line: expected a positive whole number'] },
  { name: 'an empty operator', value: { ...RECORD, operator: '' }, refused: ['mutation.operator: expected text that is not empty'] },
  { name: 'an empty source text', value: { ...RECORD, source: '' }, refused: ['mutation.source: expected text that is not empty'] },
  { name: 'a replacement that is no text', value: { ...RECORD, replacement: null }, refused: ['mutation.replacement: expected text'] },
  { name: 'no card and no pull request', value: { ...RECORD, card: null, pr: null }, refused: ['mutation.card: expected a positive whole number', 'mutation.pr: expected a positive whole number'] },
  { name: 'an empty release and module', value: { ...RECORD, release: '', module: '' }, refused: ['mutation.release: expected text that is not empty, or null', 'mutation.module: expected text that is not empty, or null'] },
  { name: 'an unknown state', value: { ...RECORD, state: 'survived' }, refused: ['mutation.state: expected one of open, unchecked, killed, gone'] },
  { name: 'an empty reason', value: { ...RECORD, state: 'unchecked', reason: '' }, refused: ['mutation.reason: expected text that is not empty, or null'] },
  { name: 'an unchecked mutation with no reason', value: { ...RECORD, state: 'unchecked' }, refused: [REASON_OUT_OF_PLACE] },
  { name: 'a survivor with a reason', value: { ...RECORD, reason: REASON }, refused: [REASON_OUT_OF_PLACE] },
]

function without(key: keyof MutationRecord): Partial<MutationRecord> {
  const { [key]: _left, ...rest } = RECORD
  return rest
}

describe('the record of a mutation', () => {
  it('a mutation record with an unknown key is refused and the key is named', () => {
    expect(parseMutation({ ...RECORD, column: 4 })).toEqual({ refused: ['mutation.column: unknown key'] })
    expect(parseMutation({ ...RECORD, toString: 'x' })).toEqual({ refused: ['mutation.toString: unknown key'] })
  })

  it.each(MUTATION_STATES)('a whole record in the state %s is read as it is', (state) => {
    const record = { ...RECORD, state, reason: state === 'unchecked' ? REASON : null }
    expect(parseMutation(record)).toEqual({ record })
  })

  it('a record of the contract before the unchecked state is read as one of now with no reason', () => {
    expect(parseMutation({ ...without('reason'), contract: 1 })).toEqual({ record: RECORD })
  })

  it('the first line, an empty replacement, and a release and a module nobody knows are allowed', () => {
    const record = { ...RECORD, line: 1, replacement: '', release: null, module: null }
    expect(parseMutation(record)).toEqual({ record })
  })

  it.each(REFUSED)('$name is refused by name', ({ value, refused }) => {
    expect(parseMutation(value)).toEqual({ refused })
  })

  it.each(Object.keys(RECORD) as (keyof MutationRecord)[])('a record without %s is refused', (key) => {
    expect(parseMutation(without(key))).toEqual({ refused: [`mutation.${key}: missing`] })
  })
})

describe('the id of a mutation', () => {
  it('each of the file, the operator, the source text and the replacement changes the id, and nothing else does', () => {
    const id = mutationIdOf(RECORD)
    const others = [{ file: 'src/b.ts' }, { operator: 'code:!==' }, { source: '==' }, { replacement: '' }].map(change => mutationIdOf({ ...RECORD, ...change }))

    expect(id).toMatch(/^[0-9a-f]{64}$/)
    expect(new Set([id, ...others]).size).toBe(5)
    const elsewhere: MutationRecord = { ...RECORD, line: 9, card: 8, pr: 80, release: null, module: null, state: 'gone' }
    expect(mutationIdOf(elsewhere)).toBe(id)
  })

  it('text that moves from one part to the next gives another id', () => {
    const parts = { file: 'a', operator: 'b', source: 'c', replacement: 'd' }

    expect(mutationIdOf({ ...parts, source: 'cd', replacement: '' })).not.toBe(mutationIdOf(parts))
    expect(mutationIdOf({ ...parts, file: 'ab', operator: '' })).not.toBe(mutationIdOf(parts))
    expect(mutationIdOf({ ...parts, source: 'c","d', replacement: '' })).not.toBe(mutationIdOf({ ...parts, replacement: 'd","' }))
  })
})
