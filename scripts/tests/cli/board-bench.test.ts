import { spawnSync } from 'node:child_process'
import { chmodSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import process from 'node:process'
import { DatabaseSync } from 'node:sqlite'
import { afterAll, describe, expect, it } from 'vitest'

const ROOT = path.resolve(import.meta.dirname, '../../..')
const ENTRY = ['--disable-warning=ExperimentalWarning', 'scripts/core/layout/built-entry.ts', 'scripts/cli/board-page/bench.ts']
const BENCH_TIMEOUT = 180_000
const SNAPSHOT = 'bus.snapshot.db'
const dirs: string[] = []

afterAll(() => {
  for (const dir of dirs)
    rmSync(dir, { recursive: true, force: true })
})

function scratch(): string {
  const dir = mkdtempSync(path.join(tmpdir(), 'board-bench-test-'))
  dirs.push(dir)
  return dir
}

function bench(...args: string[]): { status: number | null, out: string } {
  const run = spawnSync(process.execPath, [...ENTRY, ...args], { cwd: ROOT, encoding: 'utf8' })
  return { status: run.status, out: `${run.stdout}${run.stderr}` }
}

function recorded(dir: string, name: string, full: number, cards: number): string {
  const file = path.join(dir, name)
  writeFileSync(file, JSON.stringify({ full: { p50: full, p95: full, runs: 1 }, cards: { p50: cards, p95: cards, runs: 1 } }))
  return file
}

function readOnlyBus(dir: string): string {
  const file = path.join(dir, SNAPSHOT)
  const db = new DatabaseSync(file)
  db.exec('PRAGMA user_version = 1')
  db.close()
  chmodSync(file, 0o444)
  return file
}

describe('the board build bench', () => {
  it('measures plans full and cards on a copy of the bus, never writing beside or into the given file', { timeout: BENCH_TIMEOUT }, () => {
    const [source, work] = [scratch(), scratch()]
    const bus = readOnlyBus(source)
    const [bytes, mtimeMs] = [readFileSync(bus), statSync(bus).mtimeMs]
    const out = path.join(work, 'run.json')
    const run = bench('--bus', bus, '--runs', '3', '--out', out, '--against', recorded(work, 'zero.json', 0, 0))
    expect(run.out).toMatch(/full p50 [\d.]+ ms · p95 [\d.]+ ms · 3 runs/)
    expect(run.out).toMatch(/cards p50 [\d.]+ ms · p95 [\d.]+ ms · 3 runs/)
    expect(run.status).toBe(1)
    const measured = JSON.parse(readFileSync(out, 'utf8')) as Record<string, { p50: number, p95: number, runs: number }>
    expect(Object.keys(measured).sort()).toEqual(['cards', 'full'])
    for (const plan of Object.values(measured)) {
      expect(plan.runs).toBe(3)
      expect(plan.p95).toBeGreaterThanOrEqual(plan.p50)
      expect(plan.p50).toBeGreaterThan(0)
    }
    expect(readdirSync(source)).toEqual([SNAPSHOT])
    expect(readFileSync(bus).equals(bytes)).toBe(true)
    expect(statSync(bus).mtimeMs).toBe(mtimeMs)
  })

  it('fails exactly when a plan p95 is more than 10% above the earlier run', { timeout: BENCH_TIMEOUT }, () => {
    const dir = scratch()
    const earlier = recorded(dir, 'earlier.json', 100, 200)
    expect(bench('--measured', recorded(dir, 'even.json', 110, 220), '--against', earlier).status).toBe(0)
    expect(bench('--measured', recorded(dir, 'faster.json', 50, 100), '--against', earlier).status).toBe(0)
    const full = bench('--measured', recorded(dir, 'full.json', 110.5, 200), '--against', earlier)
    expect(full.status).toBe(1)
    expect(full.out).toContain('full p95 110.5 ms is over 100.0 ms by more than 10%')
    expect(full.out).not.toContain('cards p95')
    const cards = bench('--measured', recorded(dir, 'cards.json', 100, 220.5), '--against', earlier)
    expect(cards.status).toBe(1)
    expect(cards.out).toContain('cards p95 220.5 ms is over 200.0 ms by more than 10%')
  })

  it('reports without comparing when no earlier run is given, and refuses a run count that is not a whole positive number', { timeout: BENCH_TIMEOUT }, () => {
    const dir = scratch()
    const alone = bench('--measured', recorded(dir, 'alone.json', 12.34, 5))
    expect(alone.status).toBe(0)
    expect(alone.out).toContain('[board:bench] full p50 12.3 ms · p95 12.3 ms · 1 runs')
    expect(alone.out).toContain('[board:bench] cards p50 5.0 ms · p95 5.0 ms · 1 runs')
    const refused = bench('--runs', '0', '--measured', recorded(dir, 'any.json', 1, 1))
    expect(refused.status).toBe(2)
    expect(refused.out).toContain('--runs takes a whole number of runs above 0')
  })
})
