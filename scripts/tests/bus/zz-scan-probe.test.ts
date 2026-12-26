import { readFileSync } from 'node:fs'
import { expect, it } from 'vitest'
import { declaredTestNames } from '../../ports/witnesses.js'

it.each([
  ['scripts/tests/bus/board-page.test.ts', 'a board projection that fails again and again keeps the start time of the first one'],
  ['scripts/tests/miko/watch-wakes-on-stalls.test.ts', 'a board build that has run for 2 minutes at most does not wake the window, and a longer one does'],
])('%s', (file, title) => {
  const names = declaredTestNames(readFileSync(file, 'utf8'))
  expect(names === null || names.some(name => name.includes(title)), JSON.stringify(names)).toBe(true)
})
