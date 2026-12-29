import { execFileSync, spawnSync } from 'node:child_process'
import { chmodSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import process from 'node:process'
import { DatabaseSync } from 'node:sqlite'
import { expect } from 'vitest'
import { textSha } from '../../../src/card/text-sha.js'
import { CARD_ADMITTED } from '../../core/events/events.js'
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
export const [CARD, PR] = [41, 77] as const
export const LINE = `#${CARD} task-${CARD} [implement/ghosts/S/cheap/auto] · depends — · blocks —`
export const BRANCH = `feat/task-${CARD}`
export const QUESTION = 'Which of the two names stays?'
const SESSION = '0d538601-aaaa-4bbb-8ccc-1234567890ab'
const BODY = `card: ${LINE}\nbranch: ${BRANCH}\ntouches: docs/x.md, src/x.ts\ncontinue: stop\nwho: window\n\nDo x.\nPath (D-76): cheap, a fixture card\n`
const MANIFEST = JSON.stringify({ name: 'world', type: 'module', files: ['src'] })
export const RUN_TIMEOUT = 120_000

export interface World {
  root: string
  repo: string
  origin: string
  bus: string
  seededTo: number
  tree: string
  clientRan: string
  pnpmRan: string
  env: NodeJS.ProcessEnv
}

const roots: string[] = []

export function dropWorlds(): void {
  for (const root of roots.splice(0))
    rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 })
}

export function put(file: string, text: string): string {
  mkdirSync(path.dirname(file), { recursive: true })
  writeFileSync(file, text)
  return file
}

function program(file: string, text: string): void {
  chmodSync(put(file, `#!/bin/sh\n${text}\n`), 0o755)
}

export function newWorld(tracked: Readonly<Record<string, string | null>>): World {
  const root = realpathSync(mkdtempSync(path.join(tmpdir(), 'mcp-root-')))
  roots.push(root)
  const [repo, origin, bus, bin, clientRan, pnpmRan] = ['main-tree', 'origin.git', 'bus/bus.db', 'bin', 'client-ran', 'pnpm-ran'].map(name => path.join(root, name)) as [string, string, string, string, string, string]
  program(path.join(bin, 'gh'), `case "$1 $2" in 'pr list') echo '[]';; 'pr create') echo https://github.com/o/r/pull/${PR};; *) exit 1;; esac`)
  program(path.join(bin, 'pnpm'), `echo "$PWD $*" >> '${pnpmRan}'\ntest -f package.json && touch pnpm-lock.yaml`)
  program(path.join(bin, claudeClient.processes.isolationCommand()[0]!), `touch '${clientRan}'`)
  const identity = { GIT_AUTHOR_NAME: 'world', GIT_AUTHOR_EMAIL: 'world@example.invalid', GIT_COMMITTER_NAME: 'world', GIT_COMMITTER_EMAIL: 'world@example.invalid' }
  const env = { PATH: `${bin}${path.delimiter}${process.env.PATH}`, HOME: path.join(root, 'home'), TMPDIR: process.env.TMPDIR, NO_COLOR: '1', [SESSION_VARIABLE]: SESSION, [BUS_DB_VARIABLE]: bus, ...identity }
  const git = (cwd: string, ...args: string[]): string => execFileSync('git', ['-C', cwd, ...args], { env, encoding: 'utf8', stdio: 'pipe' })
  mkdirSync(env.HOME)
  git(root, 'init', '-q', '--bare', '-b', 'main', origin)
  git(root, 'init', '-q', '-b', 'main', repo)
  for (const [file, text] of Object.entries({ 'package.json': MANIFEST, ...tracked })) {
    if (text !== null)
      put(path.join(repo, file), text)
  }
  git(repo, 'add', '-A')
  git(repo, 'commit', '-q', '-m', 'world')
  git(repo, 'remote', 'add', 'origin', origin)
  git(repo, 'push', '-q', 'origin', 'main')
  const db = openBus(bus)
  appendEvent(db, { ts: '2026-12-28T08:00:00.000Z', type: CARD_ADMITTED, actor: 'policy', cardId: CARD, pr: null, head: null, dedupeKey: `${CARD_ADMITTED}:${CARD}`, payload: { lane: 'lane-1', decision: 'auto', contour: 'cheap', depends: [], admission: `admission-${CARD}`, text: BODY, textSha: textSha(BODY) }, legacy: false })
  reduce(db, 'pending', projectionsOnTheFake())
  const seededTo = Number(db.prepare('SELECT max(id) AS id FROM events').get()!.id)
  db.close()
  return { root, repo, origin, bus, seededTo, tree: path.join(path.dirname(bus), 'bus', 'worktrees', String(CARD)), clientRan, pnpmRan, env }
}

export function run(world: World, script: string, args: readonly string[], input = ''): { status: number | null, stdout: string, stderr: string } {
  return spawnSync(process.execPath, ['--import', TSX, path.join(REPO, script), ...args], { cwd: world.repo, env: world.env, input, encoding: 'utf8' })
}

export function tool(world: World, name: string, given: Record<string, unknown>): { isError: boolean, text: string } {
  const { status, stdout, stderr } = run(world, 'scripts/cli/intake-root.ts', ['mcp'], `${JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: given } })}\n`)
  expect(status, stderr).toBe(0)
  const { result } = JSON.parse(stdout) as { result: { isError: boolean, content: { text: string }[] } }
  return { isError: result.isError, text: result.content[0]!.text }
}

export function eventsAfterTheSeed(world: World): { type: string, payload: Record<string, unknown> }[] {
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
