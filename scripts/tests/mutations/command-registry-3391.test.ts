/* eslint-disable test/prefer-lowercase-title -- card #3391 asks each title to be the id of its mutation */
import { expect, it } from 'vitest'
import { decisionsDropAskOf, decisionsDropCommand, ownerWaitCommand } from '../../core/command-registry/owner-commands.js'

it('M6e7b4b4c0ddaf765ac43ac40cb657871c994c25f84bf59d2b187eb025ee29998', () => {
  expect(decisionsDropCommand({ decisions: [12], reason: 'the card is closed', yes: true }))
    .toBe('pnpm decisions:drop D-12 --reason "the card is closed" --yes')
})

it('M4ae1ec9b63fedca9175ce0e5384f2296f4d601e38b924a2aa8b4e3651bf08b6e', () => {
  expect(decisionsDropAskOf(['D-12', '--reason', ' the  card\n\tis closed ']))
    .toEqual({ decisions: [12], reason: 'the card is closed', yes: false })
})

it('M938384449f0270d9a210a9542b6688a5ca36fdcf5630b42d085521cfd0fd3e54', () => {
  const wait = { id: 'Q7', need: 'merge', card: 12, pr: 34 }
  const alreadyAnswered = 'pnpm typecheck && merge PR #34 (owner)'
  expect(ownerWaitCommand(wait, alreadyAnswered)).toBe(alreadyAnswered)
})
