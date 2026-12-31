/* eslint-disable test/prefer-lowercase-title -- card #3645 asks each title to be the id of its mutation */
import type { BusEvent } from '../bus/bus-fake.js'
import { execFileSync, spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import process from 'node:process'
import { DatabaseSync } from 'node:sqlite'
import { expect, it, onTestFinished } from 'vitest'
import { textSha } from '../../../src/card/text-sha.js'
import { CARD_ADMITTED, MACHINE_LIMIT_CHANGED, PR_CLOSED, PR_OBSERVED } from '../../core/events/events.js'
import { Rejection } from '../../core/events/stored-event.js'
import { BUS_DB_VARIABLE } from '../../core/layout/bus-path.js'
import { MACHINE_DIR_VARIABLE, MACHINE_LIMIT_FILE } from '../../core/quality/machine-sessions.js'
import { busOnFakeStore } from '../bus/bus-fake.js'
import { projectionsOnTheFake } from '../bus/merge-bench.js'

const { appendEvent, openBus, reduce } = busOnFakeStore(DatabaseSync, Rejection)
const TSX = import.meta.resolve('tsx')
const INTAKE_ROOT = path.resolve(import.meta.dirname, '../../cli/intake-root.ts')
const RUN_LIMIT_MS = 120_000
const NOW = '2026-12-31T00:00:00.000Z'
const CARD = 41
const [OPEN_PR, CLOSED_PR] = [70, 71]
const NAMED_TEST = 'opens the door'
const WITNESS_FILE = 'tests/a.test.ts'
const WITNESSES = JSON.stringify([{ id: 'W1', run: `pnpm exec vitest run ${WITNESS_FILE} -t '${NAMED_TEST}'`, test: null, head: 'pass', base: 'fail', proves: 'the door opens' }])
const LINE = `#${CARD} open-the-door [implement/ghosts/S/cheap/auto] · depends — · blocks —`
const BODY = [
  `card: ${LINE}`,
  'branch: feat/open-the-door',
  `touches: src/a.ts, ${WITNESS_FILE}`,
  'continue: stop',
  'who: shift',
  '',
  'Open the door.',
  'Path (D-76): cheap, a fixture card',
  `witnesses: ${WITNESSES}`,
  '',
].join('\n')
const LIST_TOOLS = `${JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} })}\n`

interface World {
  root: string
  repo: string
  bus: string
  machine: string
}

interface Ran {
  status: number | null
  stdout: string
  stderr: string
}

function world(): World {
  const root = realpathSync(mkdtempSync(path.join(tmpdir(), 'intake-3645-')))
  onTestFinished(() => rmSync(root, { recursive: true, force: true }))
  const at = { root, repo: path.join(root, 'repo'), bus: path.join(root, 'bus.db'), machine: path.join(root, 'machine') }
  for (const dir of [at.repo, at.machine, path.join(root, 'home')])
    mkdirSync(dir)
  openBus(at.bus).close()
  return at
}

function onBus<T>(at: World, work: (db: DatabaseSync) => T): T {
  const db = openBus(at.bus)
  try {
    return work(db)
  }
  finally {
    db.close()
  }
}

function intake(at: World, args: readonly string[], { input = '', bus = at.bus }: { input?: string, bus?: string } = {}): Ran {
  const env = { PATH: process.env.PATH, HOME: path.join(at.root, 'home'), TMPDIR: process.env.TMPDIR, NO_COLOR: '1', [MACHINE_DIR_VARIABLE]: at.machine, [BUS_DB_VARIABLE]: bus }
  const { status, stdout, stderr } = spawnSync(process.execPath, ['--disable-warning=ExperimentalWarning', '--import', TSX, INTAKE_ROOT, ...args], { cwd: at.repo, env, input, encoding: 'utf8' })
  return { status, stdout, stderr }
}

function eventOf(type: BusEvent['type'], payload: BusEvent['payload'], fields: Partial<BusEvent> = {}): BusEvent {
  return { ts: NOW, type, actor: 'netwatch', cardId: CARD, pr: null, head: null, dedupeKey: `${type}:${fields.pr ?? CARD}`, payload, legacy: false, ...fields }
}

function admitted(): BusEvent {
  return eventOf(CARD_ADMITTED, { lane: 'lane-1', decision: 'auto', contour: 'cheap', depends: [], admission: `admission-${CARD}`, card: LINE, bodySha: textSha(BODY), text: BODY, textSha: textSha(BODY) }, { actor: 'worker:intake:s1' })
}

function seen(pr: number, head: string): BusEvent {
  return eventOf(PR_OBSERVED, { base: 'main', head, mergeable: 'clean', ci: 'green', auto_merge: false, draft: false }, { pr, head })
}

function committer(repo: string): (testName: string) => string {
  const git = (...args: string[]): string => execFileSync('git', ['-C', repo, '-c', 'user.name=t', '-c', 'user.email=t@example.invalid', '-c', 'commit.gpgsign=false', ...args], { encoding: 'utf8' }).trim()
  git('init', '-q', '-b', 'main')
  return (testName) => {
    for (const [file, text] of Object.entries({ 'src/a.ts': 'export const a = 1\n', [WITNESS_FILE]: `it('${testName}', () => {})\n` })) {
      mkdirSync(path.dirname(path.join(repo, file)), { recursive: true })
      writeFileSync(path.join(repo, file), text)
    }
    git('add', '-A')
    git('commit', '-q', '-m', testName)
    return git('rev-parse', 'HEAD')
  }
}

function expectTheExportPrintsTheAdmittedText(): void {
  const at = world()
  onBus(at, db => appendEvent(db, admitted()))
  expect(intake(at, ['--export', `#${CARD}`, '--plain'])).toEqual({ status: 0, stdout: BODY, stderr: '' })
}

function limitRun(): { sessions: unknown, events: Record<string, unknown>[] } {
  const at = world()
  const ran = intake(at, ['limit', '--sessions', '3'])
  expect(ran.status, ran.stderr).toBe(0)
  const { sessions } = JSON.parse(readFileSync(path.join(at.machine, MACHINE_LIMIT_FILE), 'utf8')) as { sessions: unknown }
  return { sessions, events: onBus(at, db => db.prepare('SELECT actor, card_id, legacy, payload FROM events WHERE type = ?').all(MACHINE_LIMIT_CHANGED)).map(row => ({ ...row, payload: JSON.parse(String(row.payload)) as unknown })) }
}

function expectTheLimitIsRecorded(): void {
  expect(limitRun()).toEqual({
    sessions: 3,
    events: [{ actor: 'worker:intake:limit', card_id: null, legacy: 0, payload: { who: 'owner', key: 'sessions', was: null, became: 3 } }],
  })
}

function expectTheServerListsItsTools(): void {
  const { status, stdout, stderr } = intake(world(), ['mcp'], { input: LIST_TOOLS })
  expect(status, stderr).toBe(0)
  expect(JSON.parse(stdout)).toMatchObject({ id: 1, result: { tools: expect.arrayContaining([expect.objectContaining({ name: expect.any(String) })]) } })
}

function expectEveryCommandRunsOnItsBus(): void {
  expectTheServerListsItsTools()
  expectTheLimitIsRecorded()
  expectTheExportPrintsTheAdmittedText()
}

function expectHelpOfTheNamedCommand(): void {
  const { status, stdout, stderr } = intake(world(), ['limit', '--help'])
  expect(status, stderr).toBe(0)
  expect(stdout).toContain('--sessions')
  expect(stdout).not.toContain('--admit')
}

it('M763c73096af7c6f95031a5ffdc430182c2bb61d613506a37c6819fd58e08fe5e', { timeout: RUN_LIMIT_MS }, () => {
  const at = world()
  const committed = committer(at.repo)
  execFileSync('git', ['-C', at.repo, 'update-ref', 'refs/remotes/origin/main', committed('stands on main')])
  const [open, closed] = [committed(NAMED_TEST), committed('stands on the closed one')]
  onBus(at, (db) => {
    for (const event of [admitted(), seen(CLOSED_PR, closed), eventOf(PR_CLOSED, { merged: false }, { pr: CLOSED_PR, head: closed }), seen(OPEN_PR, open)])
      appendEvent(db, event)
    reduce(db, 'pending', projectionsOnTheFake())
    expect(db.prepare('SELECT pr, state, head FROM prs ORDER BY pr').all()).toMatchObject([{ pr: OPEN_PR, state: 'open', head: open }, { pr: CLOSED_PR, state: 'closed', head: closed }])
  })
  const parked = path.join(at.root, `${CARD}.md`)
  writeFileSync(parked, BODY)
  const { status, stdout, stderr } = intake(at, ['--admit', parked, '--dry-run', '--plain'])
  expect(status, `${stdout}${stderr}`).toBe(0)
})

it('M62b46658b58afb0845227c9ff234f7ace43e49d0486e964340a3afbca8dfb1f3', { timeout: RUN_LIMIT_MS }, expectTheExportPrintsTheAdmittedText)

it('M6c2967d0cfb1b46c873c9c10b6046f9c97327a53c7159cab422ae5f55f282af7', { timeout: RUN_LIMIT_MS }, expectTheExportPrintsTheAdmittedText)

it('M7f1db121ff049a0be4bcc073a693bb55af3639fb141c73e2e2d6450fa14e016c', { timeout: RUN_LIMIT_MS }, expectTheExportPrintsTheAdmittedText)

it('Meae1f8ef8770a8c115715ddc756bea3ce815b21629e5805482d2fe61ba0a0921', { timeout: RUN_LIMIT_MS }, expectTheExportPrintsTheAdmittedText)

it('M7f70fe32f16648d0e3f062b6357bc45bcaba58d6da88f631ec2a14db3ff637a8', { timeout: RUN_LIMIT_MS }, expectTheLimitIsRecorded)

it('M80e18dfd430ea3db6b73fe44fd82f3818d15aede21129165f9c02df30a85c3a3', { timeout: RUN_LIMIT_MS }, expectTheLimitIsRecorded)

it('M608b6ce1313a810459d7528db0bc00c6f64ae278ca7241d3da67c3b5cf12f248', { timeout: RUN_LIMIT_MS }, expectTheLimitIsRecorded)

it('M980e7883420049c38a3f6c1ffdfddd1b7913902da85aa2997ddb6596b2a4d110', { timeout: RUN_LIMIT_MS }, expectEveryCommandRunsOnItsBus)

it('Mafc242ab16f5ffc2ca8ecf27bbda443ba8b545dea8baaa046c8f08559113da1b', { timeout: RUN_LIMIT_MS }, () => {
  for (const command of [['mcp'], ['limit', '--sessions', '3'], ['--export', `#${CARD}`]]) {
    const { status, stdout, stderr } = intake(world(), command, { input: LIST_TOOLS, bus: '' })
    expect({ command, status, stdout }).toEqual({ command, status: 1, stdout: '' })
    expect(stderr).toMatch(/^Refused: no bus at [^\n]+ No bus was created and no number assigned\.\n$/)
  }
})

it('Md9a8f0c29555178574bde72c65057c15e464eca24d5f4b69622a8fe06724cd34', { timeout: RUN_LIMIT_MS }, expectEveryCommandRunsOnItsBus)

it('Mc62bc3bce48d924293f5bbad6b5fbe9bc1e41c4ebc0d0fa1f20e1cb16c43cde4', { timeout: RUN_LIMIT_MS }, expectTheServerListsItsTools)

it('M67a3ccb90b6866110d1b6fde802996bbca863d4f4926430c98f12034053bf848', { timeout: RUN_LIMIT_MS }, expectHelpOfTheNamedCommand)

it('M8ff419990fbb468bc3e1e1b78095fcc161b2fec5629b59d43de90c4c5f93b8a2', { timeout: RUN_LIMIT_MS }, expectHelpOfTheNamedCommand)

it('M92f01bd96226e0858e676db56c384b35a68b692e366aae4f0f10c7dbe8dc31e5', { timeout: RUN_LIMIT_MS }, expectHelpOfTheNamedCommand)
