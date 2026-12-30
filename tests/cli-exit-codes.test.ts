import { execFileSync, spawnSync } from 'node:child_process'
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import process from 'node:process'
import { describe, expect, it } from 'vitest'
import { cliEnv, runCli } from './cli-process.js'

const EXISTING_MONOREPO = path.join(import.meta.dirname, 'fixtures/existing-monorepo')
const REPO_ROOT = path.resolve(import.meta.dirname, '..')
const CONSTRUCT_INTAKE = path.join(REPO_ROOT, 'scripts/cli/intake-root.ts')
const VERIFY_CLIENT_PROCESS = path.join(import.meta.dirname, 'verify-client-process.ts')
const FROZEN_010 = path.join(import.meta.dirname, 'fixtures/sync/materialized-by-0.1.0')

interface World {
  home: string
  dir: string
}

function world(): World {
  const root = mkdtempSync(path.join(tmpdir(), 'construct-exit-'))
  const home = path.join(root, 'home')
  const dir = path.join(root, 'repo')
  mkdirSync(home)
  mkdirSync(dir)
  return { home, dir }
}

async function run(w: World, ...args: string[]): Promise<number | null> {
  return (await runCli([...args, '--dir', w.dir], w.home)).status
}

async function initialised(): Promise<World> {
  const w = world()
  expect(await run(w, 'init', '--yes', '--preset', 'node-library')).toBe(0)
  return w
}

function gitRepository(): World {
  const w = world()
  cpSync(EXISTING_MONOREPO, w.dir, { recursive: true })
  execFileSync('git', ['init', '-q'], { cwd: w.dir })
  return w
}

async function attached(): Promise<World> {
  const w = gitRepository()
  expect(await run(w, 'attach', '--yes', '--harness', 'pnpm run quality', '--required-check', 'gate')).toBe(0)
  return w
}

function frozen010(): World {
  const w = world()
  cpSync(path.join(FROZEN_010, 'construct.json'), path.join(w.dir, 'construct.json'))
  cpSync(path.join(FROZEN_010, 'AGENTS.md.frozen'), path.join(w.dir, 'AGENTS.md'))
  cpSync(path.join(FROZEN_010, 'CLAUDE.md.frozen'), path.join(w.dir, 'CLAUDE.md'))
  mkdirSync(path.join(w.dir, 'architecture'))
  cpSync(path.join(FROZEN_010, 'security-invariants.md.frozen'), path.join(w.dir, 'architecture/security-invariants.md'))
  return w
}

function vitestReport(w: World, name: string, startTime: number, status: 'passed' | 'failed'): string {
  const file = path.join(w.home, name)
  const assertionResults = [{ ancestorTitles: ['within'], title: 'is strict', status }]
  writeFileSync(file, JSON.stringify({ startTime, testResults: [{ name: path.join(w.dir, 'tests/limit.test.ts'), status, assertionResults }] }))
  return file
}

async function mutable(): Promise<World & { brief: string }> {
  const w = world()
  const source = path.join(w.dir, 'src/limit.ts')
  mkdirSync(path.dirname(source))
  writeFileSync(source, 'export const within = (a: number, b: number): boolean => a < b\n')
  const past = new Date(Date.now() - 3_600_000)
  utimesSync(source, past, past)
  const brief = path.join(w.home, 'brief.md')
  writeFileSync(brief, 'M1 | src/limit.ts | find: `a < b` → `a <= b` | red: tests/limit.test.ts › within › is strict\nM2 | src/limit.ts | find: `a < b` → `b > a` | red: green\n')
  expect(await run(w, 'mutate', 'judge', '--baseline', '--report', vitestReport(w, 'green.json', Date.now(), 'passed'))).toBe(0)
  return { ...w, brief }
}

function appliedAt(w: World, id: string): number {
  return (JSON.parse(readFileSync(path.join(w.dir, `.construct/mutations/${id}.json`), 'utf8')) as { appliedAt: number }).appliedAt
}

describe.concurrent('every command exits with the code it exits with today, as a literal', () => {
  it('init: written 0, dry run 0, no terminal without --yes 1, unknown preset 1', async () => {
    expect(await run(world(), 'init', '--yes', '--preset', 'node-library')).toBe(0)
    expect(await run(world(), 'init', '--yes', '--preset', 'node-library', '--dry-run')).toBe(0)
    expect(await run(world(), 'init', '--preset', 'node-library')).toBe(1)
    expect(await run(world(), 'init', '--yes', '--preset', 'nope')).toBe(1)
  })

  it('attach and its alias: attached 0, refused 1, required check unresolvable 2', async () => {
    expect(await run(gitRepository(), 'attach', '--yes', '--harness', 'pnpm run quality', '--required-check', 'gate')).toBe(0)
    expect(await run(gitRepository(), 'jack-in', '--yes', '--harness', 'pnpm run quality', '--required-check', 'gate')).toBe(0)
    expect(await run(world(), 'attach', '--yes', '--harness', 'pnpm run quality')).toBe(1)
    expect(await run(gitRepository(), 'attach', '--yes', '--harness', 'pnpm run quality')).toBe(2)
  })

  it('detach and its alias: detached 0, nothing attached 0, refused 1', async () => {
    expect(await run((await attached()), 'detach', '--yes')).toBe(0)
    expect(await run((await attached()), 'jack-out', '--yes')).toBe(0)
    expect(await run(world(), 'detach')).toBe(0)
    expect(await run((await attached()), 'detach')).toBe(1)
    const orphan = (await attached())
    rmSync(path.join(orphan.dir, '.construct/attach.json'))
    expect(await run(orphan, 'detach')).toBe(1)
  })

  it('doctor: intact 0, broken 1, no construct.json 1, a later manifest 1; the same under --json', async () => {
    const intact = (await initialised())
    expect(await run(intact, 'doctor')).toBe(0)
    expect(await run(intact, 'doctor', '--json')).toBe(0)
    const broken = (await initialised())
    rmSync(path.join(broken.dir, 'architecture/principles.md'))
    expect(await run(broken, 'doctor')).toBe(1)
    expect(await run(broken, 'doctor', '--json')).toBe(1)
    expect(await run(world(), 'doctor')).toBe(1)
    expect(await run(world(), 'doctor', '--json')).toBe(1)
    const ahead = world()
    writeFileSync(path.join(ahead.dir, 'construct.json'), '{"manifestVersion": 99}\n')
    expect(await run(ahead, 'doctor')).toBe(1)
  })

  it('sync: up to date 0, no construct.json 1, pending 2', async () => {
    expect(await run((await initialised()), 'sync')).toBe(0)
    expect(await run(world(), 'sync')).toBe(1)
    expect(await run(frozen010(), 'sync')).toBe(2)
    expect(await run(frozen010(), 'sync', '--json')).toBe(2)
  })

  it('sync --apply: written 0, no construct.json 1, a pending merged target refused 2', async () => {
    expect(await run(frozen010(), 'sync', '--apply')).toBe(0)
    expect(await run(world(), 'sync', '--apply')).toBe(1)
    const merged = frozen010()
    writeFileSync(path.join(merged.dir, 'package.json'), '{}\n')
    expect(await run(merged, 'sync', '--apply')).toBe(2)
  })

  it('cost: no session store 3, a store with nothing for this directory 0, a look-alike key only 1', async () => {
    const w = (await initialised())
    expect(await run(w, 'cost')).toBe(3)
    expect(await run(w, 'cost', '--json')).toBe(3)
    mkdirSync(path.join(w.home, '.claude/projects'), { recursive: true })
    expect(await run(w, 'cost')).toBe(0)
    mkdirSync(path.join(w.home, '.claude/projects', `-elsewhere-${path.basename(w.dir)}`))
    expect(await run(w, 'cost')).toBe(1)
  })

  it('board: shown 0, an unreadable --prs 0', async () => {
    const w = world()
    expect(await run(w, 'board', '--all')).toBe(0)
    expect(await run(w, 'board', '--json')).toBe(0)
    expect(await run(w, 'board', '--prs', path.join(w.dir, 'missing.json'))).toBe(0)
    expect(await run(w, 'board', '--every', '0')).toBe(1)
    expect(await run(w, 'board', '--every', '1', '--json')).toBe(1)
    expect(await run(w, 'board', '--stale', '0')).toBe(1)
  })

  it('graph: drawn 0, no model 0', async () => {
    expect(await run((await initialised()), 'graph')).toBe(0)
    expect(await run(world(), 'graph')).toBe(0)
  })

  it('atlas: written 0', async () => {
    const w = await initialised()
    expect(await run(w, 'atlas', '--out', path.join(w.home, 'atlas.html'))).toBe(0)
  })

  it('say: said 0, no words 2', async () => {
    const w = world()
    const say = async (...words: string[]): Promise<number | null> => (await runCli(['say', ...words], w.home, { CONSTRUCT_BUS_DB: path.join(w.home, 'no-bus.db') })).status
    expect(await say('the', 'owner', 'words')).toBe(0)
    expect(await say()).toBe(2)
  })

  it('limit: written 0, refused 2', async () => {
    const w = world()
    const limit = async (...args: string[]): Promise<number | null> => (await runCli(['limit', ...args], w.home, { CONSTRUCT_MACHINE_DIR: path.join(w.home, 'machine') })).status
    expect(await limit('--quiet', 'on')).toBe(0)
    expect(await limit('--quiet', 'maybe')).toBe(2)
  })

  it('client: shown 0, written 0, refused 2', async () => {
    const w = world()
    const client = async (...args: string[]): Promise<number | null> => (await runCli(['client', ...args, '--dir', w.dir], w.home, { CONSTRUCT_MACHINE_DIR: path.join(w.home, 'machine') })).status
    expect(await client()).toBe(0)
    expect(await client('--id', 'codex')).toBe(0)
    expect(await client('--id', 'no-such-client')).toBe(2)
  })

  it('verify-client: passed 0, refused 2, not passed 3', async () => {
    const w = world()
    const judged = async (id: string): Promise<number | null> => (await runCli(['verify-client', id, '--dir', w.dir], w.home, {}, VERIFY_CLIENT_PROCESS)).status
    expect(await judged('passing-client')).toBe(0)
    expect(await judged('failing-client')).toBe(3)
    expect(await run(w, 'verify-client', 'some-client')).toBe(2)
    const bus = path.join(w.home, 'bus.db')
    const intake = spawnSync(process.execPath, ['--import', import.meta.resolve('tsx'), CONSTRUCT_INTAKE, 'verify-client', 'some-client', '--dir', w.dir], { cwd: REPO_ROOT, env: { ...cliEnv(w.home), CONSTRUCT_BUS_DB: bus, CONSTRUCT_MACHINE_DIR: path.join(w.home, 'machine') }, encoding: 'utf8' })
    expect({ status: intake.status, said: intake.stdout }).toEqual({ status: 2, said: expect.stringContaining('some-client is no described client') as string })
    expect(existsSync(bus)).toBe(false)
  })

  it('run-record: recorded 0, refused 2', async () => {
    const w = world()
    const record = async (text: string): Promise<number | null> => (await runCli(['run-record', text, '--dir', w.dir], w.home, { CONSTRUCT_BUS_DB: path.join(w.home, 'no-bus.db') })).status
    expect(await record(JSON.stringify({ run: 'wf_1', at: '2026-11-10T11:00:00.000Z', task: 'a task', effort: 'low', status: 'done', rung: 'low', attempts: [{ rung: 1, effort: 'low', outcome: 'passed', reason: '' }], agents: 1, tokens: 10, toolUses: 2, seconds: 30 }))).toBe(0)
    expect(await record('{"undeclared":true}')).toBe(2)
  })

  it('mcp: served 0, refused without ports 2', async () => {
    const w = world()
    const served = spawnSync(process.execPath, ['--import', import.meta.resolve('tsx'), CONSTRUCT_INTAKE, 'mcp'], { cwd: REPO_ROOT, env: { ...cliEnv(w.home), CONSTRUCT_BUS_DB: path.join(w.home, 'bus.db') }, encoding: 'utf8', input: '' })
    expect({ status: served.status, stdout: served.stdout }).toEqual({ status: 0, stdout: '' })
    expect((await runCli(['mcp'], w.home)).status).toBe(2)
  })

  it('soulkill and its aliases: 0, with and without --json', async () => {
    const w = (await initialised())
    for (const command of ['soulkill', 'inspect', 'capture'])
      expect(await run(w, command), command).toBe(0)
    expect(await run(w, 'soulkill', '--json')).toBe(0)
  })

  it('intake: written 0, dry run 0, refused 1, awaiting confirmation 2, waiting on a depends 3', async () => {
    const w = world()
    const draft = path.join(w.home, 'draft.json')
    const taken = path.join(w.home, 'taken.txt')
    const parking = path.join(w.home, 'parking')
    writeFileSync(draft, JSON.stringify({ choices: [], choicesChecked: 'the drafted paths were read', cards: [{ name: 'one-card', kind: 'implement', milestone: 'runner', size: 'S', contour: 'cheap', decision: 'auto', who: 'shift', touches: ['README.md'], task: 'Do one thing.', witnesses: ['`test -f README.md` passes'] }] }))
    writeFileSync(taken, '1 2\n')
    const intake = async (...args: string[]): Promise<number | null> => (await runCli(['intake', '--parking', parking, ...args], w.home, { CONSTRUCT_BUS_DB: path.join(w.home, 'no-bus.db') })).status
    expect(await intake('--draft', draft, '--taken', taken, '--dryRun')).toBe(0)
    expect(await intake('--draft', draft, '--taken', taken)).toBe(0)
    expect(await intake('--draft', draft)).toBe(1)
    const corrected = path.join(w.home, 'corrected.json')
    writeFileSync(corrected, JSON.stringify({ choices: [], choicesChecked: 'the drafted paths were read', cards: [{ name: 'two-card', number: 1, kind: 'implement', milestone: 'runner', size: 'S', contour: 'cheap', decision: 'auto', who: 'shift', touches: ['README.md'], task: 'Do another thing.', witnesses: ['`test -f README.md` passes'] }] }))
    expect(await intake('--draft', corrected, '--taken', taken)).toBe(2)
    writeFileSync(path.join(parking, '8.md'), 'card: #8 depended-card [implement/runner/S/cheap/owner] · depends — · blocks —\nbranch: feat/depended-card\ntouches: src/a.ts\ncontinue: stop\nwho: shift\n\nDo the first thing.\n')
    const waiting = path.join(parking, '9.md')
    writeFileSync(waiting, 'card: #9 waiting-card [implement/runner/S/cheap/owner] · depends #8 · blocks —\nbranch: feat/waiting-card\ntouches: program.ts\ncontinue: stop\nwho: shift\n\nDo a third thing.\n')
    expect(await intake('--admit', waiting)).toBe(3)
  })

  it('mutate apply: applied 0, refused 1', async () => {
    const w = await mutable()
    expect(await run(w, 'mutate', 'apply', '--from', w.brief, '--id', 'M1')).toBe(0)
    expect(await run(w, 'mutate', 'apply', '--from', w.brief, '--id', 'M1')).toBe(1)
    expect(await run(world(), 'mutate', 'apply', '--from', w.brief, '--id', 'M1')).toBe(1)
  })

  it('mutate judge: matched 0, baseline recorded 0, refused 1, unmatched 2, no witness 2, hard failure 3', async () => {
    const matched = await mutable()
    expect(await run(matched, 'mutate', 'apply', '--from', matched.brief, '--id', 'M1')).toBe(0)
    expect(await run(matched, 'mutate', 'judge', '--id', 'M1', '--json', '--report', vitestReport(matched, 'm1.json', appliedAt(matched, 'M1') + 1, 'failed'))).toBe(0)
    expect(await run(matched, 'mutate', 'judge', '--baseline', '--report', vitestReport(matched, 'red.json', Date.now(), 'failed'))).toBe(1)
    expect(await run(matched, 'mutate', 'judge', '--id', 'M9', '--report', vitestReport(matched, 'm9.json', Date.now(), 'failed'))).toBe(1)
    const unmatched = await mutable()
    expect(await run(unmatched, 'mutate', 'apply', '--from', unmatched.brief, '--id', 'M2')).toBe(0)
    expect(await run(unmatched, 'mutate', 'judge', '--id', 'M2', '--report', vitestReport(unmatched, 'm2.json', appliedAt(unmatched, 'M2') + 1, 'failed'))).toBe(2)
    const stale = await mutable()
    expect(await run(stale, 'mutate', 'apply', '--from', stale.brief, '--id', 'M1')).toBe(0)
    expect(await run(stale, 'mutate', 'judge', '--id', 'M1', '--report', vitestReport(stale, 'm1.json', appliedAt(stale, 'M1') - 1, 'failed'))).toBe(2)
    const foreign = await mutable()
    expect(await run(foreign, 'mutate', 'apply', '--from', foreign.brief, '--id', 'M1')).toBe(0)
    writeFileSync(path.join(foreign.dir, 'src/limit.ts'), 'export const someoneElse = true\n')
    expect(await run(foreign, 'mutate', 'judge', '--id', 'M1', '--report', vitestReport(foreign, 'm1.json', appliedAt(foreign, 'M1') + 1, 'failed'))).toBe(3)
  })
})
