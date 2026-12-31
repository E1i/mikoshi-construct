/* eslint-disable test/prefer-lowercase-title -- card #3643 asks each title to be the id of its mutation */
import { expect, it } from 'vitest'
import { asksForHelp, commandsOf, quotedWords } from '../../core/command-registry/consumer-commands.js'

it('M9c852f63114e60d0a0bc5e9b3f1ed6eea9525c6d6ad0a53fe4e49c18beeee155', () => {
  expect(quotedWords('say "$HOME" `id` \\ end')).toBe('"say \\"\\$HOME\\" \\`id\\` \\\\ end"')
})

it('Mb96b603e7d21d639b55cbac9c0d300919671e575356c6e3da53ce1efe5f8e590', () => {
  expect(asksForHelp(['--admit', '--help'])).toBe(true)
  expect(asksForHelp([])).toBe(false)
})

it('M6964d6fb23850d7ccceadac630cd5aedb5a4ee445a2d551d95b157d01ae48216', () => {
  expect(commandsOf('miko &&  && construct doctor')).toEqual(['miko', 'construct doctor'])
})

it('Mad27b0adff982f953652fb6e9ed0de522d5af38c8f4e184868c899b6ebe0d61b', () => {
  expect(commandsOf('  miko  &&  construct doctor  ')).toEqual(['miko', 'construct doctor'])
})

it('Md551f97ee9c872f0b02c1a75dc19b54ad902a5f3da5fc520b3105745a2ce8b42', () => {
  expect(commandsOf('')).toEqual([])
})
