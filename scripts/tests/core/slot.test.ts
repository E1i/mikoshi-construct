import { describe, expect, it } from 'vitest'
import { Slot } from '../../core/layout/slot.js'

describe('a slot keeps one value on its owner', () => {
  it('an owner holds nothing until a value is set, and nothing after it is deleted', () => {
    const slot = new Slot<number>(Symbol('count'))
    const owner = {}

    expect(slot.get(owner)).toBeUndefined()
    slot.set(owner, 1)
    slot.set(owner, 2)
    expect(slot.get(owner)).toBe(2)
    slot.delete(owner)
    expect(slot.get(owner)).toBeUndefined()
    slot.set(owner, 3)
    expect(slot.get(owner)).toBe(3)
  })

  it('two owners and two slots of one owner share nothing', () => {
    const [one, other] = [new Slot<string>(Symbol('same')), new Slot<string>(Symbol('same'))]
    const [first, second] = [{}, new Map()]
    one.set(first, 'one on first')
    other.set(first, 'other on first')
    one.set(second, 'one on second')

    expect([one.get(first), other.get(first), one.get(second), other.get(second)]).toEqual(['one on first', 'other on first', 'one on second', undefined])
  })

  it('a copy of the owner, its keys and its derived objects do not carry the value', () => {
    const slot = new Slot<number>(Symbol('held'))
    const owner = { name: 'owner' }
    slot.set(owner, 1)
    const copy = { ...owner }

    expect(slot.get(copy)).toBeUndefined()
    expect(slot.get(Object.create(owner) as object)).toBeUndefined()
    expect(Object.keys(owner)).toEqual(['name'])
    expect(copy).toEqual(owner)
  })
})
