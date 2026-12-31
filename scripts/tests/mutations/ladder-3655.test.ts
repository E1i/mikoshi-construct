/* eslint-disable test/prefer-lowercase-title -- card #3655 asks each title to be the id of its mutation */
import type { CostEventReads, CostEventRow } from '../../../src/commands/cost/bus.js'
import type { OpenTaskStarts } from '../../core/repositories/task-start-repository.js'
import type { TaskStartDeps } from '../../ladder/brief-finish.js'
import type { BusEvent } from '../../ports/bus-shapes.js'
import { mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, expect, it } from 'vitest'
import { cardTurnsOf } from '../../../src/commands/cost/bus.js'
import { labelledAgentCost } from '../../../src/commands/cost/claude-code.js'
import { CARD_STARTED } from '../../core/events/events.js'
import { gitIn, runTaskStart } from '../../ladder/task-start.js'

const CARD_ID = 101
const CARD = `#${CARD_ID} task-card [implement/ghosts/S/cheap/auto] · depends — · blocks —`
const BRANCH = 'feat/t101'
const DASHED_BRANCH = '-t101'
const NOW = '2026-10-05T08:00:00.000Z'
const HEAD_SHA = 'a'.repeat(40)
const MILLION = 1_000_000
const REFUSED_IN_WORDS = ['rev-parse', '--verify', 'refs/heads/no-such-branch']
const REFUSED_WITHOUT_A_WORD = ['rev-parse', '--verify', '--quiet', 'refs/heads/no-such-branch']
const roots: string[] = []

afterEach(() => {
  for (const root of roots.splice(0))
    rmSync(root, { recursive: true, force: true })
})

function newRoot(): string {
  const root = realpathSync(mkdtempSync(path.join(tmpdir(), 'ladder-3655-')))
  roots.push(root)
  return root
}

interface Adopted {
  result: ReturnType<typeof runTaskStart>
  payload: Record<string, unknown> | undefined
}

function adopted(over: Partial<TaskStartDeps> = {}, branch = BRANCH): Adopted {
  const root = newRoot()
  const written: BusEvent[] = []
  const starts = (() => ({
    unsatisfied: () => [],
    admissionsNewestFirst: () => [{ data: null, payload: '{}', dedupe_key: `card.admitted:intake:${CARD_ID}`, ts: NOW }],
    admissionSources: () => [],
    bodyAdmissionOf: () => null,
    launchLeased: () => false,
    openPullRequests: () => [],
    appendUnless: (_held: () => boolean, event: BusEvent) => {
      written.push(event)
      return true
    },
    close: () => {},
  })) as unknown as OpenTaskStarts
  const git = (_cwd: string, args: string[]): string => {
    if (args.includes('--show-toplevel'))
      return `${root}\n${root}/.git\n${branch}\n`
    return args.includes('--git-common-dir') ? `${root}/.git\n` : `${HEAD_SHA}\n`
  }
  const deps: TaskStartDeps = {
    starts,
    flags: { card: '--card', adopt: '--adopt', withoutIntake: '--without-intake' },
    cwd: root,
    git,
    install: () => {},
    exists: () => true,
    bus: path.join(root, 'bus.db'),
    now: () => new Date(NOW),
    session: 's',
    ...over,
  }
  const result = runTaskStart([branch, '--card', CARD, '--adopt', root], deps)
  return { result, payload: written[0]?.payload as Record<string, unknown> | undefined }
}

function startedFields(over: Partial<TaskStartDeps> = {}): string[] {
  const { result, payload } = adopted(over)
  expect(result).toMatchObject({ exitCode: 0, stderr: [] })
  return Object.keys(payload!)
}

function gitFailure(args: string[]): Error & { status?: number } {
  const root = newRoot()
  gitIn(root, ['init', '-q'])
  try {
    gitIn(root, args)
  }
  catch (error) {
    return error as Error
  }
  throw new Error(`git ${args.join(' ')} did not fail`)
}

function expectGitsOwnWords(): void {
  const { message } = gitFailure(REFUSED_IN_WORDS)
  expect(message).toMatch(/^fatal: /)
}

function expectTheErrorItself(): void {
  const failure = gitFailure(REFUSED_WITHOUT_A_WORD)
  expect(failure.message).not.toBe('')
  expect(failure.status).toBe(1)
}

function dollarsFor(model: string, usage: Record<string, number>): number | null {
  const transcript = path.join(newRoot(), 'agent.jsonl')
  writeFileSync(transcript, `${JSON.stringify({ message: { id: 'm', role: 'assistant', model, usage } })}\n`)
  return labelledAgentCost(new Map([['agent', [transcript]]]), 'agent')!.dollars
}

it('M0463eb07b3499587d4e4eef434b60f3706381df75d45fef01295786a995aef22', () => {
  const body = `card: ${CARD}\nbranch: ${BRANCH}\ntouches: a.ts\ncontinue: stop\nwho: shift\n\ndo it\n`
  const fields = startedFields({ cardBody: () => body })
  expect(fields).toContain('who')
  expect(fields).not.toContain('risk')
})

it('Madf284c02de244fd43021919f134ac9d67af61c802a22b53d39f1d00da1a98e1', () => {
  const { result, payload } = adopted({}, DASHED_BRANCH)
  expect(result.exitCode).toBe(1)
  expect(result.stderr.join('\n')).toContain(`branch '${DASHED_BRANCH}' must not be empty, hold whitespace or start with '-'`)
  expect(payload).toBeUndefined()
})

it('Ma62a94cc00862ecdde8c2835bf21e97ceed499ca489b017ce88ad77256ef242d', () => {
  expect(startedFields({ session: undefined })).not.toContain('session')
})

it('Mc386ee55568e43f3d75efcec2239c8b0ce315c5f4747e393cb930dc2daf5f036', () => {
  expect(startedFields()).not.toContain('tree_origin')
})

it('Mfa4ae4f4ada1165476d289b56dc1f59f9724bf6f3bb2a8e468ee76cd19ada820', () => {
  expect(startedFields()).not.toContain('shift')
})

it('Mbcfb38c9d1e36f96e74754a9eaf09e73a934533e7d5f470bc02996902b3d2dcf', () => {
  const { result } = adopted()
  expect(result.exitCode).toBe(0)
  expect(result.stdout.join('\n')).not.toContain('tree_origin')
})

it('M4da80b05347c5c46d6f7d60dcd546ebb2656a3c386b014abc7229cbb15a6a224', () => {
  const { message } = gitFailure(REFUSED_IN_WORDS)
  expect(message).toBe(message.trim())
})

it('Me2e6c2604a967efb04f49c152f996e0f1e1ca45dbd1b30e4d0c4d31d34b78afc', () => {
  expectGitsOwnWords()
})

it('M7da2c9ddd430d5e29c51d47aeb853c907d649af3edfd1d4af946fee32513ea38', () => {
  expectGitsOwnWords()
  expectTheErrorItself()
})

it('Mbc484e613519fec8a043a72d37ac356f58a5e34a05ce9a3e9c11872f89c27d15', () => {
  expectTheErrorItself()
})

it('Mccd732c4db13c6d0bd55193c48da439f3868ed8cee10a860a78d6c7413fe051a', () => {
  expectGitsOwnWords()
})

it('Mfd77bab13f0930b78e7fb8753b830ad4f4333b1d23fded84fca63af975ca5d97', () => {
  const timed: CostEventRow = { type: CARD_STARTED, ts: NOW, card_id: CARD_ID, pr: null, payload: '{}', data: null }
  const reads = { events: () => [{ ...timed, ts: null }, timed] } as unknown as CostEventReads
  expect(cardTurnsOf(reads, [CARD_STARTED])).toEqual([{ card_id: CARD_ID, type: CARD_STARTED, ts: NOW, payload: '{}' }])
})

it('M8494083f65281c88b2845495c4215037107bc6db2e3c731ef92bd8695daa74a8', () => {
  expect(dollarsFor('claude-mythos-5-2', { input_tokens: MILLION })).toBeCloseTo(8)
})

it('Mb8081a6f069d0690df25f1369953cb8843b319c73b00bc8a3c6249fb01a23312', () => {
  expect(dollarsFor('claude-mythos-5-2', { cache_read_input_tokens: MILLION })).toBeCloseTo(0.2)
})

it('Mb7c94a7dfe84563136906ca1013c701d8d0fdc06a82875fd1eb6e4db38dbe467', () => {
  expect(dollarsFor('claude-fable-5-1', { cache_read_input_tokens: MILLION })).toBeCloseTo(0.25)
})
