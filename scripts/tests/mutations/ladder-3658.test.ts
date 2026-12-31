/* eslint-disable test/prefer-lowercase-title -- card #3658 asks each title to be the id of its mutation */
import type { EddiesSummary } from '../../../src/commands/cost/eddies.js'
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, expect, it } from 'vitest'
import { EDDIES_JOURNAL_FILE, EDDIES_STATE_DIR, readEddies } from '../../../src/commands/cost/eddies.js'

const roots: string[] = []

afterEach(() => {
  for (const root of roots.splice(0))
    rmSync(root, { recursive: true, force: true })
})

function eddiesWith(relative: string, text: string): EddiesSummary {
  const root = realpathSync(mkdtempSync(path.join(tmpdir(), 'ladder-3658-')))
  roots.push(root)
  const file = path.join(root, relative)
  mkdirSync(path.dirname(file), { recursive: true })
  writeFileSync(file, text)
  return readEddies(root)
}

it('Mf69e87575d4a75d93a4c10b32bb9762d4f5172ec2db230c588e26e5356c34941', () => {
  const state = JSON.stringify({ anonymous: null, requests: [] })
  expect(eddiesWith(path.join(EDDIES_STATE_DIR, 'session.json'), state)).toMatchObject({ measured: null, unreadStates: 1 })
})

it('M625adc4c53ba1be19014e1b5f9d5e7ba6f82dc33d155d69fe45570cbf80f625a', () => {
  expect(eddiesWith(EDDIES_JOURNAL_FILE, ' \t\n')).toMatchObject({ sessions: [], malformed: [] })
})
