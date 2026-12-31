/* eslint-disable test/prefer-lowercase-title -- card #3642 asks each title to be the id of its mutation */
import type { DecisionJournal, DecisionProjections } from '../../core/decisions/decision-tables.js'
import type { DecisionsDisk } from '../../ports/decisions-disk.js'
import { expect, it, vi } from 'vitest'
import { OWNER } from '../../core/decisions/inbox.js'
import { decisionsSettler } from '../../policy/decisions/projection.js'
import { inForceNumbered } from '../../policy/decisions/read.js'
import { runDecisionsAdd } from '../../policy/decisions/writer.js'

const NOW = new Date('2026-12-31T00:00:00.000Z')
const FILE = '/d/owner-decisions.md'
const LOCK_REFUSAL = 'the lock is held'
const DISK_REFUSAL = 'the disk is full'
const WRITTEN_BY_ANOTHER = 'written by another process\n'
const START = `start ${NOW.toISOString()}`
const REDUCE = 'reduce'
const EXPIRE = 'expire'
const TWO_DECISIONS = [
  '- D-1 · 2026-12-30 ~10:00Z — [owner] the first path · standing · decisions:add',
  '- D-2 · 2026-12-30 ~11:00Z — [owner] the second path · standing · decisions:add',
  '',
].join('\n')

function noProjections(): DecisionProjections {
  return { folds: [], incremental: [] }
}

function diskOf(files: Map<string, string>, overrides: Partial<DecisionsDisk> = {}): DecisionsDisk {
  return {
    exists: file => files.has(file),
    read: file => files.get(file) ?? '',
    write: (file, text) => void files.set(file, text),
    lock: () => () => {},
    ...overrides,
  }
}

function settle(projectedBefore: boolean, disk: DecisionsDisk = diskOf(new Map())): { steps: string[], logged: string[] } {
  const steps: string[] = []
  const logged: string[] = []
  const decisions: Partial<DecisionJournal> = {
    projectedBefore: () => projectedBefore,
    startProjecting: ts => steps.push(`start ${ts}`) > 0,
    reducePending: () => void steps.push(REDUCE),
    inForce: () => {
      steps.push(EXPIRE)
      return []
    },
    rows: () => [{ decisionId: 1, text: 'the first path', cards: [], until: null, release: null, standing: true, source: OWNER, supersedes: [], ts: NOW.toISOString() }],
    recordedByTheOwner: () => [],
  }
  decisionsSettler(decisions as DecisionJournal, disk, FILE, () => NOW, noProjections(), line => logged.push(line))()
  return { steps, logged }
}

function add(disk: DecisionsDisk): { code: number, refused: string[] } {
  const refused: string[] = []
  const code = runDecisionsAdd(['--standing', '[owner] the third path'], {
    ...disk,
    decisions: FILE,
    now: () => NOW,
    record: () => {},
    out: () => {},
    err: line => refused.push(line),
  })
  return { code, refused }
}

function expectTheFirstSettleStartsProjecting(): void {
  expect(settle(false).steps).toContain(START)
}

function expectAFailedWriteLeavesTheTextOfAnotherProcess(): void {
  const files = new Map([[FILE, TWO_DECISIONS]])
  const write = vi.fn((file: string, text: string) => void files.set(file, text)).mockImplementationOnce((file) => {
    files.set(file, WRITTEN_BY_ANOTHER)
    throw new Error(DISK_REFUSAL)
  })
  expect(add(diskOf(files, { write })).code).toBe(1)
  expect(files.get(FILE)).toBe(WRITTEN_BY_ANOTHER)
}

it('M2a1f90f69bfef7aa5ffe7f6cfa073329f391e68a92bba9cb69d5386af9fc7f21', expectTheFirstSettleStartsProjecting)

it('M7a202c9d4db2f22c41defd03437ad64c88e982329e09a308c6e98514a9c60764', expectTheFirstSettleStartsProjecting)

it('Mfd2c3f13d9a2217742c7336fa1dc6531f6239bbcbe521059bebae6588c1b8117', () => {
  expect(settle(true).steps).not.toContain(START)
})

it('Mb2fbce2cf45f147e9ae4aa3f89a7617111da15a46c6ab1e9cc3e790c8471dc7a', expectTheFirstSettleStartsProjecting)

it('M74be451f990b102a2acc62f700d1aec99c11d69eaffb9b08126c1e8c363a02c0', () => {
  expect(settle(true).steps).toEqual([REDUCE, EXPIRE, REDUCE])
})

it('Ma564dc6056dd02ca31db3ec6a352669fd3a3b3f7bd8680c71144833456adda4b', () => {
  const write = vi.fn().mockThrow(DISK_REFUSAL)
  expect(settle(true, diskOf(new Map(), { write })).logged).toEqual([`[decisions] ${FILE} not rebuilt: ${DISK_REFUSAL}; the next tick tries again`])
})

it('M8a239f08f0ee97eb972f42630b06b717984b8983971e94b55ceb69d171f97d33', () => {
  expect(inForceNumbered(FILE, () => TWO_DECISIONS, 2, NOW)?.number).toBe(2)
})

it('Ma5e90f26683e02ad3c3d64ccaaf4fd8eb0d6b3a1e69274e33f1a0307d0c5dcd0', () => {
  expect(inForceNumbered(FILE, () => TWO_DECISIONS, 1, NOW)?.number).toBe(1)
})

it('M48dd567c276b57d31a1a841d9838d85a742f64ec879d8ef78222ad9a394619d0', () => {
  expect(add(diskOf(new Map([[FILE, TWO_DECISIONS]]), { lock: () => LOCK_REFUSAL }))).toEqual({ code: 1, refused: [`[decisions] ${LOCK_REFUSAL}`] })
})

it('M9970008444708110fba7b454c2b70422b6baba3baa037c741180644d088e5723', expectAFailedWriteLeavesTheTextOfAnotherProcess)

it('Me4c7608a31b845219b9f7cece92a092531f64d95bfd0078b60cf534b48c2bb29', expectAFailedWriteLeavesTheTextOfAnotherProcess)
