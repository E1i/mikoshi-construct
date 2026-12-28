import { execFileSync } from 'node:child_process'
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import process from 'node:process'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { parkingFileText } from '../../../src/card/parking.js'
import { textSha } from '../../../src/card/text-sha.js'
import { CARD_ADMITTED } from '../../core/events/events.js'
import { Rejection } from '../../core/events/stored-event.js'
import { BUS_DB_VARIABLE } from '../../core/layout/bus-path.js'
import { cardBodiesOn } from '../../core/repositories/card-body-repository.js'
import { treeReportPath } from '../../core/session/places.js'
import { cardBodyReaderOf } from '../../intake/parking-reads.js'
import { killQuietly, psIdentity, psPgid, shellWord, ShiftCardStarter, spawnDetached } from '../../nodes/launch/launch-starter.js'
import { renderPrompt } from '../../nodes/launch/prompt.js'
import { OsProcessTable } from '../../ports/process-table.js'
import { sessionEnv } from '../../ports/session.js'
import { claudeClient } from '../client/claude-client.js'
import { waitFor } from '../wait-for.js'
import { busOnFakeStore, readOnlyPortOnFakeStore } from './bus-fake.js'
import { BUS_CONTRACT, projectionsOnTheFake } from './merge-bench.js'

const busPortAt = readOnlyPortOnFakeStore(existsSync, BUS_CONTRACT.openReadOnly)
const { appendEvent, openBus, reduce } = busOnFakeStore(DatabaseSync, Rejection)

const ARRIVAL_GUARD_MS = 25_000
const table = new OsProcessTable()

const roots: string[] = []
const groups: number[] = []

afterEach(() => {
  vi.unstubAllEnvs()
  for (const pgid of groups.splice(0)) {
    try {
      process.kill(-pgid, 'SIGKILL')
    }
    catch {}
  }
  for (const root of roots.splice(0))
    rmSync(root, { recursive: true, force: true })
})

const REPO = process.cwd()
const CARD_ID = 951
const BRANCH = `feat/card-${CARD_ID}`
const CARD_LINE = `#${CARD_ID} a-card [implement/netwatch/M/cheap/auto] · depends — · blocks —`

function git(cwd: string, args: string[]): string {
  return execFileSync('git', ['-C', cwd, ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] })
}

function script(file: string, text: string): string {
  writeFileSync(file, text)
  chmodSync(file, 0o755)
  return file
}

function alive(pid: number): boolean {
  try {
    process.kill(pid, 0)
    return true
  }
  catch {
    return false
  }
}

function launchLogText(log: string): string {
  return existsSync(log) ? readFileSync(log, 'utf8') : `no launch log at ${log}`
}

async function settledFile(file: string, log: string): Promise<string> {
  await waitFor(() => existsSync(file) && readFileSync(file, 'utf8') !== '', () => `the gh stub to write ${file}; the launch log:\n${launchLogText(log)}`, ARRIVAL_GUARD_MS)
  return readFileSync(file, 'utf8')
}

async function exited(pid: number): Promise<void> {
  await waitFor(() => !alive(pid), () => `process ${pid} to exit`, ARRIVAL_GUARD_MS)
}

function launchWorld(claudeExit: number, report = claudeExit === 0 ? 'result: done' : '') {
  const root = mkdtempSync(path.join(tmpdir(), 'bus-launch-pr-'))
  roots.push(root)
  const origin = path.join(root, 'origin.git')
  const seed = path.join(root, 'seed')
  const worktree = path.join(root, `mc-${CARD_ID}`)
  git(root, ['init', '-q', '--bare', '-b', 'main', origin])
  git(root, ['init', '-q', '-b', 'main', seed])
  writeFileSync(path.join(seed, 'README.md'), 'seed\n')
  git(seed, ['add', 'README.md'])
  git(seed, ['-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'commit.gpgsign=false', 'commit', '-q', '-m', 'seed'])
  git(seed, ['push', '-q', origin, 'main'])
  git(root, ['clone', '-q', origin, worktree])
  git(worktree, ['config', 'user.name', 't'])
  git(worktree, ['config', 'user.email', 't@t'])
  git(worktree, ['config', 'commit.gpgsign', 'false'])
  git(worktree, ['checkout', '-q', '-b', BRANCH])

  const cardText = parkingFileText({ card: CARD_LINE, branch: BRANCH, touches: ['scripts/bus/**', 'x.txt'], continue: 'stop', who: 'shift', body: 'Do the card.\nPath (D-76): cheap, a fixture card the stub closes in one run' })
  const busPath = path.join(root, 'bus.db')
  const db = openBus(busPath)
  try {
    appendEvent(db, { ts: '2026-10-21T00:00:00.000Z', type: CARD_ADMITTED, actor: 'policy', cardId: CARD_ID, pr: null, head: null, dedupeKey: `${CARD_ADMITTED}:${CARD_ID}`, payload: { lane: 'lane-x', decision: 'auto', contour: 'cheap', depends: [], admission: `admission-${CARD_ID}`, text: cardText, textSha: textSha(cardText) }, legacy: false })
    reduce(db, 'pending', projectionsOnTheFake())
  }
  finally {
    db.close()
  }

  const bin = path.join(root, 'bin')
  mkdirSync(bin)
  const ghArgs = path.join(root, 'gh-args.txt')
  script(path.join(bin, 'gh'), `#!/bin/sh\nif [ "$1 $2" = "pr list" ]; then echo '[]'; exit 0; fi\nif [ "$1 $2" = "pr create" ]; then printf '%s\\n' "$@" > '${ghArgs}.tmp'; mv '${ghArgs}.tmp' '${ghArgs}'; echo https://github.com/x/y/pull/77; exit 0; fi\nexit 1\n`)
  const launchDir = path.join(root, 'launch')
  const writeReport = report === '' ? '' : `mkdir -p .construct\nprintf '%s\\n' ${shellWord(report)} > ${shellWord(treeReportPath(worktree))}\n`
  const claude = script(path.join(root, 'claude-stub.sh'), `#!/bin/sh\ncat > /dev/null\nprintf 'green\\n' > x.txt\n${writeReport}exit ${claudeExit}\n`)

  const treePr = `${shellWord(process.execPath)} --import ${shellWord(import.meta.resolve('tsx'))} ${shellWord(path.join(REPO, 'scripts', 'nodes', 'launch', 'tree-pr-cli.ts'))}`
  vi.stubEnv(BUS_DB_VARIABLE, busPath)
  const env = { ...process.env, PATH: `${bin}${path.delimiter}${process.env.PATH ?? ''}` }
  const starter = new ShiftCardStarter(
    { launchDir, claude, treePr },
    {
      client: claudeClient,
      read: cardBodyReaderOf(cardBodiesOn(busPortAt(busPath))),
      cut: () => worktree,
      base: tree => git(tree, ['rev-parse', 'HEAD']).trim(),
      spawnDetached: (run) => {
        const pid = spawnDetached(run)
        groups.push(pid)
        return pid
      },
      pgidOf: pid => psPgid(pid, table),
      identityOf: pid => psIdentity(pid, table),
      kill: killQuietly,
      uuid: () => `session-${CARD_ID}`,
      envOf: id => sessionEnv(claudeClient, env, id),
      prompt: (task, at) => renderPrompt('card {{card}} in {{worktree}}, report {{report}}\n\n', task, at),
      changedPaths: () => [],
      readReport: () => null,
      cardSessions: () => [],
      readTranscript: () => null,
      treeFile: () => null,
    },
    env,
  )
  return { origin, worktree, ghArgs, log: path.join(launchDir, `log-${CARD_ID}.txt`), start: () => starter.start({ cardId: CARD_ID, lane: 'lane-x' }) }
}

describe('a card the bus launches', () => {
  it('a launched card reaches an open PR with no hand commit', async () => {
    const world = launchWorld(0)
    expect(world.start()).toMatchObject({ kind: 'started' })

    const args = (await settledFile(world.ghArgs, world.log)).split('\n')
    expect(args.slice(0, 2)).toEqual(['pr', 'create'])
    expect(args[args.indexOf('--body') + 1]).toBe(CARD_LINE)
    expect(git(world.origin, ['show', `${BRANCH}:x.txt`])).toBe('green\n')
    expect(git(world.worktree, ['status', '--porcelain'])).toBe('')
  })

  it('a launched card\'s PR body carries the matrix count line of its session report', async () => {
    const world = launchWorld(0, 'verification: run\n\n■ 2 □ 0 · 1')
    expect(world.start()).toMatchObject({ kind: 'started' })

    const args = await settledFile(world.ghArgs, world.log)
    expect(args.split('\n').slice(0, 2)).toEqual(['pr', 'create'])
    const body = args.slice(args.indexOf('--body\n') + '--body\n'.length).trimEnd().split('\n')
    expect({ first: body[0], last: body.slice(-2) }).toEqual({ first: CARD_LINE, last: ['', '■ 2 □ 0 · 1'] })
  })

  it('a launched session that exits non-zero leaves its tree uncommitted', async () => {
    const world = launchWorld(3)
    const start = world.start()
    expect(start).toMatchObject({ kind: 'started' })
    if (start.kind === 'started')
      await exited(start.card.pid)

    expect(git(world.worktree, ['status', '--porcelain'])).toBe('?? x.txt\n')
    expect(git(world.origin, ['branch', '--list', BRANCH])).toBe('')
    expect(existsSync(world.ghArgs)).toBe(false)
  })
})
