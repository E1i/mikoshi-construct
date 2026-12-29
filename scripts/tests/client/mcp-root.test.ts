import { execFileSync, spawnSync } from 'node:child_process'
import { chmodSync, existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import process from 'node:process'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, describe, expect, it } from 'vitest'
import { textSha } from '../../../src/card/text-sha.js'
import { CARD_ADMITTED, CARD_STARTED, PR_OPENED, WINDOW_REQUEST } from '../../core/events/events.js'
import { Rejection } from '../../core/events/stored-event.js'
import { BUS_DB_VARIABLE } from '../../core/layout/bus-path.js'
import { SESSION_VARIABLE } from '../../ports/client/claude/adapter.js'
import { openingItsDirectory } from '../bus/bus-fake-dirs.js'
import { busOnFakeStore } from '../bus/bus-fake.js'
import { projectionsOnTheFake } from '../bus/merge-bench.js'
import { claudeClient } from './claude-client.js'

const { appendEvent, openBus, reduce } = openingItsDirectory(busOnFakeStore(DatabaseSync, Rejection))
const REPO = path.resolve(import.meta.dirname, '../../..')
const TSX = import.meta.resolve('tsx')
const [CARD, PR] = [41, 77] as const
const LINE = `#${CARD} task-${CARD} [implement/ghosts/S/cheap/auto] · depends — · blocks —`
const BRANCH = `feat/task-${CARD}`
const QUESTION = 'Which of the two names stays?'
const SESSION = '0d538601-aaaa-4bbb-8ccc-1234567890ab'
const BODY = `card: ${LINE}\nbranch: ${BRANCH}\ntouches: docs/x.md, src/x.ts\ncontinue: stop\nwho: window\n\nDo x.\nPath (D-76): cheap, a fixture card\n`
const RUN_TIMEOUT = 120_000
const STUB_CHECK = `import { existsSync } from 'node:fs'\nimport process from 'node:process'\nconsole.log(JSON.stringify({ cwd: process.cwd(), entry: process.argv[2] }))\nif (existsSync('killed'))\n  process.kill(process.pid, 'SIGKILL')\n`

interface World {
  root: string
  repo: string
  origin: string
  bus: string
  seededTo: number
  tree: string
  clientRan: string
  env: NodeJS.ProcessEnv
}

const roots: string[] = []

afterEach(() => {
  for (const root of roots.splice(0))
    rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 })
})

function put(file: string, text: string): string {
  mkdirSync(path.dirname(file), { recursive: true })
  writeFileSync(file, text)
  return file
}

function program(file: string, text: string): void {
  chmodSync(put(file, `#!/bin/sh\n${text}\n`), 0o755)
}

function newWorld(): World {
  const root = realpathSync(mkdtempSync(path.join(tmpdir(), 'mcp-root-')))
  roots.push(root)
  const [repo, origin, bus, bin, clientRan] = ['main-tree', 'origin.git', 'bus/bus.db', 'bin', 'client-ran'].map(name => path.join(root, name)) as [string, string, string, string, string]
  program(path.join(bin, 'gh'), `case "$1 $2" in 'pr list') echo '[]';; 'pr create') echo https://github.com/o/r/pull/${PR};; *) exit 1;; esac`)
  program(path.join(bin, 'pnpm'), 'exit 0')
  program(path.join(bin, claudeClient.processes.isolationCommand()[0]!), `touch '${clientRan}'`)
  const identity = { GIT_AUTHOR_NAME: 'world', GIT_AUTHOR_EMAIL: 'world@example.invalid', GIT_COMMITTER_NAME: 'world', GIT_COMMITTER_EMAIL: 'world@example.invalid' }
  const env = { PATH: `${bin}${path.delimiter}${process.env.PATH}`, HOME: path.join(root, 'home'), TMPDIR: process.env.TMPDIR, NO_COLOR: '1', [SESSION_VARIABLE]: SESSION, [BUS_DB_VARIABLE]: bus, ...identity }
  const git = (cwd: string, ...args: string[]): string => execFileSync('git', ['-C', cwd, ...args], { env, encoding: 'utf8', stdio: 'pipe' })
  mkdirSync(env.HOME)
  git(root, 'init', '-q', '--bare', '-b', 'main', origin)
  git(root, 'init', '-q', '-b', 'main', repo)
  put(path.join(repo, 'package.json'), JSON.stringify({ name: 'world', type: 'module', files: ['src'] }))
  put(path.join(repo, 'scripts/ci/prepush-entry.ts'), 'export {}\n')
  put(path.join(repo, 'scripts/core/layout/built-entry.ts'), STUB_CHECK)
  git(repo, 'add', '-A')
  git(repo, 'commit', '-q', '-m', 'world')
  git(repo, 'remote', 'add', 'origin', origin)
  git(repo, 'push', '-q', 'origin', 'main')
  const db = openBus(bus)
  appendEvent(db, { ts: '2026-12-28T08:00:00.000Z', type: CARD_ADMITTED, actor: 'policy', cardId: CARD, pr: null, head: null, dedupeKey: `${CARD_ADMITTED}:${CARD}`, payload: { lane: 'lane-1', decision: 'auto', contour: 'cheap', depends: [], admission: `admission-${CARD}`, text: BODY, textSha: textSha(BODY) }, legacy: false })
  reduce(db, 'pending', projectionsOnTheFake())
  const seededTo = Number(db.prepare('SELECT max(id) AS id FROM events').get()!.id)
  db.close()
  return { root, repo, origin, bus, seededTo, tree: path.join(path.dirname(bus), 'bus', 'worktrees', String(CARD)), clientRan, env }
}

function run(world: World, script: string, args: readonly string[], input = ''): { status: number | null, stdout: string, stderr: string } {
  return spawnSync(process.execPath, ['--import', TSX, path.join(REPO, script), ...args], { cwd: world.repo, env: world.env, input, encoding: 'utf8' })
}

function tool(world: World, name: string, given: Record<string, unknown>): { isError: boolean, text: string } {
  const { status, stdout, stderr } = run(world, 'scripts/cli/intake-root.ts', ['mcp'], `${JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: given } })}\n`)
  expect(status, stderr).toBe(0)
  const { result } = JSON.parse(stdout) as { result: { isError: boolean, content: { text: string }[] } }
  return { isError: result.isError, text: result.content[0]!.text }
}

function eventsAfterTheSeed(world: World): { type: string, payload: Record<string, unknown> }[] {
  const db = openBus(world.bus)
  const rows = db.prepare('SELECT type, actor, card_id, pr, dedupe_key, payload FROM events WHERE id > ? ORDER BY id').all(world.seededTo)
  db.close()
  const withoutTheRun = (text: string): string => text
    .replaceAll(world.root, '<root>')
    .replaceAll(SESSION, '<session>')
    .replaceAll(/\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z/g, '<ts>')
    .replaceAll(/[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}/g, '<uuid>')
    .replaceAll(/\b[0-9a-f]{40}\b/g, '<sha>')
    .replaceAll(/worker:shift:\d+/g, 'worker:shift:<pid>')
  return rows.map(row => JSON.parse(withoutTheRun(JSON.stringify({ ...row, payload: JSON.parse(String(row.payload)) }))) as { type: string, payload: Record<string, unknown> })
}

describe('construct-intake mcp over the real calls', () => {
  it('writes the events the three CLI commands write, and pushes the branch of the card', () => {
    const [guest, cli] = [newWorld(), newWorld()]

    expect(tool(guest, 'take_card', { card: CARD })).toEqual({ isError: false, text: expect.any(String) })
    expect(JSON.parse(tool(guest, 'card_rules', { card: CARD }).text)).toMatchObject({ id: CARD, touches: ['docs/x.md', 'src/x.ts'] })
    put(path.join(guest.tree, 'docs/x.md'), 'x\n')
    expect(tool(guest, 'hand_in_evidence', { card: CARD })).toEqual({ isError: false, text: expect.stringContaining(`${PR}`) })
    expect(tool(guest, 'ask_question', { question: QUESTION, card: CARD })).toMatchObject({ isError: false })

    const started = run(cli, 'scripts/cli/task-start-root.ts', [BRANCH, '--card', LINE])
    expect(started.status, started.stderr).toBe(0)
    put(path.join(cli.tree, 'docs/x.md'), 'x\n')
    const opened = run(cli, 'scripts/nodes/launch/tree-pr-cli.ts', [String(CARD), cli.tree])
    expect(opened.status, opened.stdout + opened.stderr).toBe(0)
    const asked = run(cli, 'scripts/window/window-requests-root.ts', ['owner.wait', '--need', 'decision', '--text', QUESTION, '--card', String(CARD)])
    expect(asked.status, asked.stderr).toBe(0)

    const events = eventsAfterTheSeed(guest)
    expect(events.map(event => event.type)).toEqual([CARD_STARTED, PR_OPENED, WINDOW_REQUEST])
    expect(events.at(-1)!.payload).toEqual({ kind: 'owner.wait', need: 'decision', text: QUESTION, card: CARD })
    expect(events).toEqual(eventsAfterTheSeed(cli))
    expect(execFileSync('git', ['-C', guest.origin, 'show', `${BRANCH}:docs/x.md`], { encoding: 'utf8' })).toBe('x\n')
  }, RUN_TIMEOUT)

  it('runs the pre-push entry in the tree of the card, and names the signal that ended it', () => {
    const world = newWorld()
    expect(tool(world, 'take_card', { card: CARD })).toEqual({ isError: false, text: expect.any(String) })
    const ran = `{"cwd":"${world.tree}","entry":"scripts/ci/prepush-entry.ts"}`

    expect(tool(world, 'run_check', { card: CARD })).toEqual({ isError: false, text: ran })
    put(path.join(world.tree, 'killed'), '')
    expect(tool(world, 'run_check', { card: CARD })).toEqual({ isError: true, text: `${ran}\nthe check was ended by SIGKILL` })
  }, RUN_TIMEOUT)

  it('resumes no client session for a returned card: the card waits for the window', () => {
    const world = newWorld()
    expect(tool(world, 'take_card', { card: CARD })).toEqual({ isError: false, text: expect.any(String) })
    put(path.join(world.tree, 'src/x.ts'), 'export const X = 1\n')

    const answered = tool(world, 'hand_in_evidence', { card: CARD })

    expect(existsSync(world.clientRan)).toBe(false)
    expect(answered).toEqual({ isError: true, text: expect.stringContaining('did not run to its end, so the card waits for the window') })
    expect(eventsAfterTheSeed(world).map(event => event.type)).not.toContain(PR_OPENED)
  }, RUN_TIMEOUT)
})
