/* eslint-disable test/prefer-lowercase-title -- card #3393 asks each title to be the id of its mutation */
import { expect, it } from 'vitest'
import { decisionsDropAskOf, decisionsDropCommand, ownerWaitCommand } from '../../core/command-registry/owner-commands.js'

it('M6e7b4b4c0ddaf765ac43ac40cb657871c994c25f84bf59d2b187eb025ee29998', () => {
  expect(decisionsDropCommand({ decisions: [7, 9], reason: 'replaced by a later one', yes: false }))
    .toBe('pnpm decisions:drop D-7 D-9 --reason "replaced by a later one"')
})

it('M4ae1ec9b63fedca9175ce0e5384f2296f4d601e38b924a2aa8b4e3651bf08b6e', () => {
  expect(decisionsDropAskOf(['D-7', '--reason', 'replaced\nby  a\tlater one', '--yes']))
    .toEqual({ decisions: [7], reason: 'replaced by a later one', yes: true })
})

it('M938384449f0270d9a210a9542b6688a5ca36fdcf5630b42d085521cfd0fd3e54', () => {
  const wait = { id: 'Q7', need: 'answer', card: 12, pr: null }
  const moveThenAnswer = ownerWaitCommand(wait, 'pnpm bus:request owner.stop --card 12')
  expect(moveThenAnswer).toMatch(/ && .*Q7 <option> \[comment\]$/)
  expect(ownerWaitCommand(wait, moveThenAnswer)).toBe(moveThenAnswer)
})
