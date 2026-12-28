import type { CardEvent } from '../src/card/grammar.js'
import type { CardEventPort, IntakeResult } from '../src/commands/intake/index.js'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { runsOf } from '../src/card/grammar.js'
import { parseParkingFile } from '../src/card/parking.js'
import { runIntake } from '../src/commands/intake/index.js'

const roots: string[] = []

afterEach(() => {
  for (const root of roots.splice(0))
    rmSync(root, { recursive: true, force: true })
})

interface World { repo: string, parking: string, draft: string }

function world(files: Record<string, string>, touches: string[]): World {
  const root = mkdtempSync(path.join(tmpdir(), 'intake-covering-'))
  roots.push(root)
  const repo = path.join(root, 'repo')
  for (const [file, text] of Object.entries(files)) {
    mkdirSync(path.dirname(path.join(repo, file)), { recursive: true })
    writeFileSync(path.join(repo, file), text)
  }
  const draft = path.join(root, 'draft.json')
  writeFileSync(draft, JSON.stringify({ choices: [], choicesChecked: 'the drafted paths were read', cards: [{ name: 'covered-card', kind: 'implement', milestone: 'runner', size: 'S', contour: 'cheap', decision: 'owner', who: 'shift', touches, task: 'Change the code.', witnesses: ['`pnpm run quality` is green'] }] }))
  return { repo, parking: path.join(root, 'parking'), draft }
}

function intake(w: World, events?: CardEventPort): IntakeResult {
  return runIntake({ draft: w.draft, taken: '-', parking: w.parking, dir: w.repo, dryRun: false, autoConfirm: false, readStdin: () => '12', events })
}

function parked(w: World, bus?: readonly CardEvent[]): { touches: string[], runs: string[] } {
  const text = bus === undefined ? readFileSync(path.join(w.parking, '13.md'), 'utf8') : String(bus.at(-1)?.payload.text)
  const parsed = parseParkingFile('13.md', text)
  return parsed.kind === 'parked' ? { touches: parsed.parked.task.touches, runs: runsOf(parsed.parked.task.body) } : { touches: [], runs: [] }
}

describe('intake puts the tests that cover the touched files into runs, not touches', () => {
  it('a card that changes a script in package.json runs tests/contributing-scripts.test.ts and tests/harness-membership.test.ts', () => {
    const w = world({
      'package.json': '{ "scripts": {} }\n',
      'CONTRIBUTING.md': '# Contributing\n',
      'tests/contributing-scripts.test.ts': 'import { packageScripts } from \'./package-scripts.js\'\n',
      'tests/package-scripts.ts': 'export const packageScripts = {}\n',
      'tests/harness-membership.test.ts': 'export {}\n',
    }, ['package.json'])
    expect(intake(w).status).toBe('written')
    expect(parked(w)).toEqual({ touches: ['package.json', 'CONTRIBUTING.md', 'tests/harness-membership.test.ts'], runs: ['tests/contributing-scripts.test.ts'] })
  })

  it('a card that changes the fields of the card.answered event runs scripts/tests/bus/answer-queue.test.ts', () => {
    const w = world({
      'scripts/core/decisions/inbox.ts': 'export const CARD_ANSWERED = \'card.answered\'\n',
      'scripts/nodes/answer/answer-executor.ts': 'import { CARD_ANSWERED } from \'../../core/decisions/inbox.js\'\n\nexport const answered = { type: CARD_ANSWERED }\n',
      'scripts/tests/bus/answer-queue.test.ts': 'import { AnswerExecutor } from \'../../nodes/answer/answer-executor.js\'\nimport { CARD_ANSWERED } from \'../../core/decisions/inbox.js\'\n',
    }, ['scripts/nodes/answer/answer-executor.ts'])
    expect(intake(w).status).toBe('written')
    expect(parked(w)).toEqual({ touches: ['scripts/nodes/answer/answer-executor.ts'], runs: ['scripts/tests/bus/answer-queue.test.ts'] })
  })

  it('a card that changes src/card/risk.ts runs tests/intake-confirm-gate.test.ts and tests/intake-split-signal.test.ts', () => {
    const w = world({
      'src/card/risk.ts': 'export const RISK_PREFIX = \'risk: \'\n',
      'src/commands/intake/confirm.ts': 'import { SEAM_PREFIX } from \'../../card/risk.js\'\n',
      'src/commands/intake/index.ts': 'import { awaitsConfirmation } from \'./confirm.js\'\n',
      'tests/intake-confirm-gate.test.ts': 'import { runIntake } from \'../src/commands/intake/index.js\'\n',
      'tests/intake-split-signal.test.ts': 'import { SEAM_PREFIX } from \'../src/card/risk.js\'\n',
      'tests/ui.test.ts': 'import { createUi } from \'../src/ui/console.js\'\n',
      'src/ui/console.ts': 'export function createUi() {}\n',
    }, ['src/card/risk.ts'])
    expect(intake(w).status).toBe('written')
    expect(parked(w)).toEqual({ touches: ['src/card/risk.ts'], runs: ['tests/intake-confirm-gate.test.ts', 'tests/intake-split-signal.test.ts'] })
  })

  it('a card that changes scripts/nodes/review/review-worker.ts runs scripts/tests/bus/review-worker.test.ts without a person', () => {
    const w = world({
      'scripts/nodes/review/review-worker.ts': 'export function runReviewWorker() {}\n',
      'scripts/tests/bus/review-worker.test.ts': 'import {\n  runReviewWorker,\n} from \'../../nodes/review/review-worker.js\'\n',
      'scripts/tests/bus/merge-worker.test.ts': 'import { runMergeWorker } from \'../../nodes/merge/merge-worker.js\'\n',
      'scripts/nodes/merge/merge-worker.ts': 'export function runMergeWorker() {}\n',
    }, ['scripts/nodes/review/review-worker.ts'])
    const bus: CardEvent[] = []
    expect(intake(w, event => bus.push(event)).status).toBe('written')
    expect(parked(w, bus)).toEqual({ touches: ['scripts/nodes/review/review-worker.ts'], runs: ['scripts/tests/bus/review-worker.test.ts'] })
    expect(bus).toMatchObject([{ cardId: 13, payload: { confirmation: 'none' } }])
  })

  it('a card that changes a module of an application runs the registry test of its app tests folder that imports it, and no other', () => {
    const w = world({
      'apps/api/src/storage/schema.ts': 'export const MIGRATIONS = []\n',
      'apps/api/tests/storage/migrations.test.ts': 'import { MIGRATIONS } from \'../../src/storage/schema.js\'\n',
      'apps/api/tests/storage/names-it.test.ts': 'export const about = \'schema.ts\'\n',
    }, ['apps/api/src/storage/schema.ts'])
    expect(intake(w).status).toBe('written')
    expect(parked(w)).toEqual({ touches: ['apps/api/src/storage/schema.ts'], runs: ['apps/api/tests/storage/migrations.test.ts'] })
  })

  it('covering tests do not count toward the touches signal of the complexity seam', () => {
    const tests = Object.fromEntries(Array.from({ length: 8 }, (_, at) => [`scripts/tests/shift/part-${at}/covering.test.ts`, 'import { runShift } from \'../../../ladder/ladder.js\'\n']))
    const w = world({ 'scripts/ladder/ladder.ts': 'export function runShift() {}\n', ...tests }, ['scripts/ladder/ladder.ts'])
    expect(intake(w).status).toBe('written')
    expect(parked(w)).toEqual({ touches: ['scripts/ladder/ladder.ts'], runs: Object.keys(tests) })
    expect(readFileSync(path.join(w.parking, '13.md'), 'utf8')).not.toContain('seam: ')
  })

  it('covering tests do not raise a risk seam on a card whose own touches stand at one level', () => {
    const w = world({ 'src/materialize/plan.ts': 'export function plan() {}\n', 'scripts/tests/init-world.test.ts': 'import { plan } from \'../../src/materialize/plan.js\'\n' }, ['src/materialize/plan.ts'])
    expect(intake(w).status).toBe('written')
    expect(parked(w)).toEqual({ touches: ['src/materialize/plan.ts'], runs: ['scripts/tests/init-world.test.ts'] })
    const text = readFileSync(path.join(w.parking, '13.md'), 'utf8')
    expect(text).not.toContain('seam: risk')
    expect(text).not.toContain('slice: ')
  })

  it('a directory holding more than six covering tests is run as one mask', () => {
    const tests = Object.fromEntries(Array.from({ length: 7 }, (_, at) => [`scripts/tests/bus/covering-${at}.test.ts`, 'import { runReviewWorker } from \'../../nodes/review/review-worker.js\'\n']))
    const w = world({ 'scripts/nodes/review/review-worker.ts': 'export function runReviewWorker() {}\n', 'scripts/tests/ci/one.test.ts': 'import \'../../nodes/review/review-worker.js\'\n', ...tests }, ['scripts/nodes/review/review-worker.ts'])
    expect(intake(w).status).toBe('written')
    expect(parked(w)).toEqual({ touches: ['scripts/nodes/review/review-worker.ts'], runs: ['scripts/tests/bus/**', 'scripts/tests/ci/one.test.ts'] })
  })
})
