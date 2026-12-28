import type { Graph } from '../../ci/layers.js'
import type { LayerMap } from '../../core/quality/layer-map.js'
import { spawnSync } from 'node:child_process'
import { chmodSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import process from 'node:process'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { isSeal, narrowRun } from '../../ci/layers.js'
import { budgetLine, budgetOf, budgetPlan, readTestWeights, SIZE_BUDGET_SECONDS, SIZE_FLAG, UNSIZED_BUDGET_SECONDS, windowCardOf, windowPlan, WITNESS_FLAG } from '../../ci/select.js'
import { weightOf } from '../../ci/shard.js'

interface Round { card: number, commit: string, changed: string[], witnesses: string[] }

const TODAYS_ROUNDS: readonly Round[] = [
  { card: 2508, commit: '5e80c64c', changed: ['.changeset/answer-touches-at-the-edit.md'], witnesses: ['scripts/tests/nodes/answer/answer-touches-at-the-edit.test.ts'] },
  { card: 2517, commit: '984da46d', changed: ['.changeset/fast-lane-reading.md', 'scripts/nodes/merge/merge-candidates.ts', 'scripts/supervisor/composition.ts', 'scripts/tests/window/fast-lane.test.ts', 'scripts/window/window-prs.ts', 'src/card/risk.ts'], witnesses: ['scripts/tests/window/fast-lane.test.ts'] },
  { card: 2542, commit: '1646a08b', changed: ['contract/ratchet.json'], witnesses: ['scripts/tests/bus/replay-after-archive.test.ts'] },
]
const RECORDED_ROUND_SECONDS = { lowest: 1004, highest: 2005 }
const SIZES: readonly (string | undefined)[] = ['XS', 'S', 'M', 'L', undefined]
const CASES = TODAYS_ROUNDS.flatMap(round => SIZES.map(size => ({ ...round, size, label: size ?? 'unsized' })))

const WEIGHTS = readTestWeights()
const MEASURED_TESTS = Object.keys(WEIGHTS)
const MAP: LayerMap = { files: {}, folders: {} }

function roundGraph(round: Round): Graph {
  const subject = round.changed.find(file => !file.endsWith('.test.ts'))!
  const tests = [...new Set([...MEASURED_TESTS, ...round.witnesses])]
  return new Map<string, string[]>([
    ...round.changed.filter(file => !tests.includes(file)).map((file): [string, string[]] => [file, []]),
    ...tests.map((test): [string, string[]] => [test, [subject]]),
  ])
}

function plannedSeconds(tests: readonly string[]): number {
  return Math.round(tests.reduce((sum, test) => sum + weightOf(test, WEIGHTS), 0) * 10) / 10
}

describe('an answer round gate gets the same budget as the session gate of its card', () => {
  it('every size has its budget: XS and S 300 s, M 480 s, L 720 s, and a card whose size is unread the largest', () => {
    expect(SIZES.map(budgetOf)).toEqual([300, 300, 480, 720, 720])
    expect(UNSIZED_BUDGET_SECONDS).toBe(SIZE_BUDGET_SECONDS.L)
  })

  it('today\'s recorded round gates ran past every size budget', () => {
    expect(RECORDED_ROUND_SECONDS.lowest).toBeGreaterThan(Math.max(...Object.values(SIZE_BUDGET_SECONDS)))
    expect(RECORDED_ROUND_SECONDS.highest).toBeGreaterThanOrEqual(RECORDED_ROUND_SECONDS.lowest)
  })

  it.each(CASES)('the round of #$card as a $label card plans its own changes and witnesses within the budget of its size', (round) => {
    const graph = roundGraph(round)
    const reached = narrowRun(round.changed, graph, MAP).tests
    const tests = [...new Set([...reached, ...round.witnesses])]
    expect(plannedSeconds(tests)).toBeGreaterThan(budgetOf(round.size))
    const plan = budgetPlan(tests, round.witnesses, reached, WEIGHTS, budgetOf(round.size))
    expect(plan.kept.length).toBeGreaterThan(round.witnesses.length)
    expect(plan.kept).toEqual(expect.arrayContaining(round.witnesses))
    expect(plannedSeconds(plan.kept)).toBeLessThanOrEqual(budgetOf(round.size))
    expect(plan.seconds).toBeLessThan(RECORDED_ROUND_SECONDS.lowest)
    expect(plan.trimmed.length).toBeGreaterThan(0)
    expect(plan.kept.some(test => plan.trimmed.includes(test))).toBe(false)
  })
})

describe('the window gate is sized from the card the window names', () => {
  const round = TODAYS_ROUNDS[1]!
  const graph = roundGraph(round)
  const run = narrowRun(round.changed, graph, MAP)
  const witnessArgs = round.witnesses.flatMap(test => [WITNESS_FLAG, test])

  it('the window gate of an M card plans at 480 s', () => {
    const card = windowCardOf(['--window', SIZE_FLAG, 'M', ...witnessArgs])
    expect(card).toEqual({ size: 'M', witnesses: round.witnesses })
    const plan = windowPlan(run, round.changed, graph, card, WEIGHTS, MAP)
    expect(plan.budget).toMatchObject({ limit: 480, size: 'M' })
    expect(plan.budget.seconds).toBeLessThanOrEqual(480)
    expect(plannedSeconds(plan.run.tests.filter(test => !isSeal(test)))).toBeLessThanOrEqual(480)
    expect(plan.run.tests).toEqual(expect.arrayContaining(round.witnesses))
    expect(plan.budget.trimmed.length).toBeGreaterThan(0)
  })

  it('a window gate given no size stays at the unsized budget, and a size that is no card size is refused', () => {
    const card = windowCardOf(['--window', ...witnessArgs])
    expect(card).toEqual({ witnesses: round.witnesses })
    expect(windowPlan(run, round.changed, graph, card, WEIGHTS, MAP).budget.limit).toBe(UNSIZED_BUDGET_SECONDS)
    expect(() => windowCardOf(['--window', SIZE_FLAG, 'XL'])).toThrow(/XL is not a card size/)
  })

  it('the last --size the window passes is the size of the card', () => {
    expect(windowCardOf(['--window', SIZE_FLAG, 'S', SIZE_FLAG, 'M']).size).toBe('M')
    expect(windowCardOf(['--window', SIZE_FLAG, 'M', SIZE_FLAG, 'XS']).size).toBe('XS')
  })

  it('every --witness the window passes is a witness of the card, in order', () => {
    const witnesses = [round.witnesses[0]!, TODAYS_ROUNDS[0]!.witnesses[0]!, TODAYS_ROUNDS[2]!.witnesses[0]!]
    expect(windowCardOf(['--window', ...witnesses.flatMap(test => [WITNESS_FLAG, test])])).toEqual({ witnesses })
  })
})

const SELECT_ENTRY = fileURLToPath(new URL('../../ci/select.ts', import.meta.url))
const BASE_SHA = '0123456789abcdef0123456789abcdef01234567'

function fakeBin(dir: string, name: string, body: string): void {
  const file = path.join(dir, name)
  writeFileSync(file, `#!/bin/sh\n${body}\n`)
  chmodSync(file, 0o755)
}

function windowGateOutput(args: readonly string[]): string {
  const bin = mkdtempSync(path.join(tmpdir(), 'window-gate-bin-'))
  try {
    fakeBin(bin, 'git', `shift 2\ncase "$1" in\n  diff|ls-files) ;;\n  *) echo ${BASE_SHA} ;;\nesac\nexit 0`)
    fakeBin(bin, 'gh', `echo '[]'`)
    const run = spawnSync(process.execPath, ['--import', import.meta.resolve('tsx'), SELECT_ENTRY, '--window', ...args], { encoding: 'utf8', env: { ...process.env, PATH: `${bin}${path.delimiter}${process.env.PATH ?? ''}` } })
    expect(run.stderr).toBe('')
    expect(run.status).toBe(0)
    return run.stdout
  }
  finally {
    rmSync(bin, { recursive: true, force: true })
  }
}

describe('the --window CLI passes its arguments into the plan', () => {
  it('a window gate run with --size M prints the M budget, not the unsized one', () => {
    const output = windowGateOutput([SIZE_FLAG, 'M'])
    expect(output).toContain(budgetLine('window', { trimmed: [], seconds: 0, limit: SIZE_BUDGET_SECONDS.M!, size: 'M' }))
    expect(output).not.toContain(budgetLine('window', { trimmed: [], seconds: 0, limit: UNSIZED_BUDGET_SECONDS }))
  })
})
