import type { JournalEntry, LadderBus } from '../../ladder/journal.js'
import type { EndedTask, PreparedTask, SupervisorPayload } from '../../ladder/supervise.js'
import type { BusEvent } from '../../ports/bus-shapes.js'
import type { RoleStamp } from '../../ports/client/contract.js'
import { execFileSync, spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import process from 'node:process'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { MANIFEST_FILE, MANIFEST_VERSION } from '../../../src/manifest.js'
import { GHOST_LINE } from '../../core/events/events.js'
import { cardFellEvent, endLadderSession, fallEvent, resultPathOf, runSupervisor, sessionParams, SUPERVISE_PATH, supervisorStartOptions } from '../../ladder/supervise.js'
import { roleStampOf } from '../../policy/role-contract.js'
import { factoryText } from '../../ports/repository-text.js'
import { heartbeatOf, ROLE_STAMP_VARIABLE } from '../../supervisor/heartbeat.js'
import { claudeClient } from '../client/claude-client.js'

const NONE_ASKED = { asked_model: 'client-default', asked_effort: 'client-default' }

afterEach(() => {
  vi.unstubAllEnvs()
})

describe('supervisorStartOptions', () => {
  it('w2: starts the supervisor in a process group of its own, with no stdin from the window', () => {
    expect(supervisorStartOptions(7)).toEqual({ detached: true, input: 'dropped', output: 7, errors: 7 })
  })
})

describe('resultPathOf', () => {
  it('puts the result beside the payload', () => {
    expect(resultPathOf('/out/ghost-launch-x.json')).toBe('/out/ghost-launch-x.result.json')
  })
})

describe('sessionParams', () => {
  it('a Ghost session sees its card in CONSTRUCT_CARD', () => {
    const params = sessionParams(claudeClient, { worktree: '/w', sessionId: 's', approvedText: 'p', reportPath: '/r', stderrPath: '/e', card: { id: 641 } } as never, roleStampOf('ghost', factoryText))
    expect(params.env?.CONSTRUCT_CARD).toBe('641')
  })

  it('a Ghost session beats under its own role, not under the role of the ladder that launched it', () => {
    vi.stubEnv(ROLE_STAMP_VARIABLE, JSON.stringify(roleStampOf('ladder', factoryText)))
    const params = sessionParams(claudeClient, { worktree: '/w', sessionId: 's', approvedText: 'p', reportPath: '/r', stderrPath: '/e', card: { id: 641 } } as never, roleStampOf('ghost', factoryText))
    expect(heartbeatOf(params.env!, 's')?.stamp).toEqual({ ...roleStampOf('ghost', factoryText), ...NONE_ASKED })
  })
})

describe('cardFellEvent', () => {
  it('carries the journal fall line\'s card, kind and ts, written by the ladder of its session', () => {
    const ts = '2026-10-12T17:00:00.000Z'
    expect(fallEvent(890, 'ladder-not-done', ts)).toEqual({ event: 'fall', card: 890, kind: 'ladder-not-done', ts })
    expect(cardFellEvent(890, 'ladder-not-done', ts, 's1')).toMatchObject({ ts, type: 'card.fell', actor: 'worker:ladder:s1', cardId: 890, payload: { kind: 'ladder-not-done' }, legacy: false })
  })
})

describe('endLadderSession', () => {
  const CARD = 2858

  async function fallsAfter(closingResult: string, stamp: RoleStamp = roleStampOf('ghost', factoryText)): Promise<{ falls: Array<{ card: number, kind: string, session: string }>, closed: string[], entries: JournalEntry[] }> {
    const dir = mkdtempSync(path.join(tmpdir(), 'end-ladder-session-'))
    const reportPath = path.join(dir, 'report.jsonl')
    writeFileSync(reportPath, `${JSON.stringify({ type: 'result', subtype: 'success', is_error: false, result: closingResult, num_turns: 3 })}\n`)
    const task: EndedTask = {
      id: 't1',
      worktree: dir,
      sessionId: 'ladder-s',
      reportPath,
      stderrPath: path.join(dir, 'stderr.log'),
      card: { id: CARD } as EndedTask['card'],
      sketch: { kind: 'none', reason: 'no sketch' },
      agreedSha256: '',
      approvedSha256: '',
      approvedSketch: 'none',
      rangeDiff: null,
      expected: null,
    }
    const falls: Array<{ card: number, kind: string, session: string }> = []
    const closed: string[] = []
    const entries: JournalEntry[] = []
    await endLadderSession(claudeClient, { repo: dir, baseSha: 'base' }, task, {
      code: 1,
      stamp,
      installCode: 0,
      matrixRow: null,
      runs: { kind: 'file', runsPath: path.join(dir, 'missing-runs.jsonl') },
      runsMark: { event: 0, line: 0 },
    }, {
      close: async (outcome, entry) => {
        closed.push(outcome)
        entries.push(entry)
      },
      recordFall: (card, kind, session) => falls.push({ card, kind, session }),
    })
    return { falls, closed, entries }
  }

  it('a ladder that stopped with a plain closing result records one fall of its card', async () => {
    const { falls, closed } = await fallsAfter('tests stayed red after two rounds')
    expect(falls).toEqual([{ card: CARD, kind: 'ladder-not-done', session: 'ladder-s' }])
    expect(closed).toHaveLength(1)
  })

  it('a ladder that stopped on a host fault named in its closing result records no fall', async () => {
    const { falls } = await fallsAfter('git push failed: Could not resolve host: github.com')
    expect(falls).toEqual([])
  })

  it('a line whose instruction could not be read says why in place of the hash', async () => {
    const unread: RoleStamp = { role: 'ghost', role_version: 7, instruction_unread: 'the file is missing' }
    const { entries } = await fallsAfter('done', unread)
    expect(entries).toHaveLength(1)
    expect(entries[0]).toMatchObject(unread)
    expect(entries[0]).not.toHaveProperty('instruction_sha')
  })
})

const CHILD_LIMIT_MS = 60_000

describe('the line of a supervised Ghost', () => {
  const STAMP_FILE = 'session-stamp.json'

  function gitIn(dir: string, ...args: string[]): string {
    return execFileSync('git', ['-c', 'user.name=ghost', '-c', 'user.email=ghost@example.com', ...args], { cwd: dir, encoding: 'utf8' }).trim()
  }

  function preparedIn(root: string, worktree: string): PreparedTask {
    return {
      id: 't1',
      brief: path.join(root, 'brief-t1.md'),
      worktree,
      card: { id: 3113 },
      approvedText: 'the brief',
      approvedSha256: '',
      approvedSketch: 'none',
      agreedSha256: '',
      rangeDiff: null,
      regenerated: [],
      sketch: { kind: 'none', reason: 'no sketch' },
      expected: null,
      stepsExpected: [],
      sessionId: '5f0c1f0e-0000-4000-8000-000000003113',
      reportPath: path.join(root, 'report.jsonl'),
      stderrPath: path.join(root, 'stderr.log'),
    } as unknown as PreparedTask
  }

  function supervisedByTheEntry(client: Record<string, unknown> | null): { status: number | null, stderr: string, argv: string[] | null, stamp: Record<string, unknown> | null, line: string | null } {
    const root = realpathSync(mkdtempSync(path.join(tmpdir(), 'recorded-ghost-')))
    const [bin, worktree, repo] = ['bin', 'tree', 'repo'].map(name => path.join(root, name)) as [string, string, string]
    for (const dir of [bin, worktree, repo])
      mkdirSync(dir)
    writeFileSync(path.join(bin, 'pnpm'), '#!/bin/sh\nexit 0\n', { mode: 0o755 })
    writeFileSync(path.join(bin, claudeClient.id), `#!/bin/sh\nprintf '%s\\0' "$@" > argv\nprintf '%s' "$${ROLE_STAMP_VARIABLE}" > ${STAMP_FILE}\n`, { mode: 0o755 })
    for (const dir of [worktree, repo]) {
      gitIn(dir, 'init', '-q')
      gitIn(dir, 'commit', '-q', '--allow-empty', '--no-gpg-sign', '-m', 'base')
    }
    if (client !== null)
      writeFileSync(path.join(repo, MANIFEST_FILE), JSON.stringify({ manifestVersion: MANIFEST_VERSION, client }))
    const payload: SupervisorPayload = { ctx: { repo, statusPath: '', journalPath: '', baseSha: gitIn(worktree, 'rev-parse', 'HEAD'), out: root, matrixPath: undefined }, tasks: [preparedIn(root, worktree)] }
    const payloadPath = path.join(root, 'payload.json')
    writeFileSync(payloadPath, JSON.stringify(payload))
    const { status, stderr } = spawnSync(process.execPath, ['--disable-warning=ExperimentalWarning', '--import', import.meta.resolve('tsx'), SUPERVISE_PATH, payloadPath], { cwd: repo, encoding: 'utf8', timeout: CHILD_LIMIT_MS, env: { ...process.env, HOME: root, PATH: `${bin}${path.delimiter}${process.env.PATH}`, CONSTRUCT_BUS_DB: path.join(root, 'bus.db') } })
    const written = (file: string): string | null => existsSync(file) ? readFileSync(file, 'utf8') : null
    const result = written(resultPathOf(payloadPath))
    const stamp = written(path.join(worktree, STAMP_FILE))
    return { status, stderr, argv: written(path.join(worktree, 'argv'))?.split('\0') ?? null, stamp: stamp === null ? null : JSON.parse(stamp) as Record<string, unknown>, line: result === null ? null : (JSON.parse(result) as { line: string }[])[0]!.line }
  }

  it('a Ghost starts on the model construct.json of the checkout records, and on none when it records none', () => {
    const recorded = supervisedByTheEntry({ model: 'opus' })
    expect(recorded.argv, recorded.stderr).toEqual(expect.arrayContaining(['--model', 'opus']))
    expect(recorded.stamp).toMatchObject({ role: 'ghost', asked_model: 'opus', asked_effort: 'client-default' })
    const unrecorded = supervisedByTheEntry(null)
    expect(unrecorded.argv, unrecorded.stderr).not.toContain('--model')
    expect(unrecorded.stamp).toMatchObject({ role: 'ghost', ...NONE_ASKED })
  }, 2 * CHILD_LIMIT_MS)

  it('a recorded model that is not offered, or a client that is not known, starts no Ghost and says why', () => {
    const unoffered = supervisedByTheEntry({ model: 'no-such-model' })
    expect([unoffered.status, unoffered.argv], unoffered.stderr).toEqual([1, null])
    expect(unoffered.line).toContain('session failed: the model no-such-model is not offered')
    const unknown = supervisedByTheEntry({ id: 'no-such-client' })
    expect([unknown.status, unknown.argv, unknown.line]).toEqual([1, null, null])
    expect(unknown.stderr).toContain('[ladder] client_refused: no client adapter for id "no-such-client"')
  }, 2 * CHILD_LIMIT_MS)

  async function supervisedLine(commands: { pnpm: string, claude: string }): Promise<{ line: Record<string, unknown>, sessionStamp: unknown }> {
    const root = mkdtempSync(path.join(tmpdir(), 'supervised-ghost-'))
    const bin = path.join(root, 'bin')
    const worktree = path.join(root, 'tree')
    const repo = path.join(root, 'repo')
    for (const dir of [bin, worktree, repo])
      mkdirSync(dir)
    for (const [name, script] of Object.entries(commands))
      writeFileSync(path.join(bin, name), `#!/bin/sh\n${script}\n`, { mode: 0o755 })
    vi.stubEnv('PATH', `${bin}${path.delimiter}${process.env.PATH}`)
    vi.stubEnv('HOME', root)
    gitIn(worktree, 'init', '-q')
    gitIn(worktree, 'commit', '-q', '--allow-empty', '--no-gpg-sign', '-m', 'base')
    const baseSha = gitIn(worktree, 'rev-parse', 'HEAD')
    const payload: SupervisorPayload = {
      ctx: { repo, statusPath: '', journalPath: '', baseSha, out: root, matrixPath: undefined },
      tasks: [preparedIn(root, worktree)],
    }
    const payloadPath = path.join(root, 'payload.json')
    writeFileSync(payloadPath, JSON.stringify(payload))
    const events: BusEvent[] = []
    const bus: LadderBus = {
      busPath: path.join(root, 'bus.db'),
      journal: { append: event => events.push(event), ghostLines: () => '', cardStarts: () => [] },
      runs: { lastEventId: () => 0, lastRun: () => null },
    }
    const exitCode = process.exitCode
    await runSupervisor([payloadPath], claudeClient, bus)
    process.exitCode = exitCode
    const lines = events.filter(event => event.type === GHOST_LINE).map(event => event.payload as Record<string, unknown>).filter(line => line.event === 'task')
    expect(lines).toHaveLength(1)
    const stampFile = path.join(worktree, STAMP_FILE)
    return { line: lines[0]!, sessionStamp: existsSync(stampFile) ? JSON.parse(readFileSync(stampFile, 'utf8')) : null }
  }

  it('the line of a Ghost session names the version of its contract and the hash of its instruction', async () => {
    const { line, sessionStamp } = await supervisedLine({ pnpm: 'exit 0', claude: `printf '%s' "$${ROLE_STAMP_VARIABLE}" > ${STAMP_FILE}` })
    const stamp = roleStampOf('ghost', factoryText)
    expect(stamp).toHaveProperty('instruction_sha')
    expect(line).toMatchObject({ exit: 0, ...stamp })
    expect(sessionStamp).toEqual({ ...stamp, ...NONE_ASKED })
  })

  it('a task that started no session has no role stamp', async () => {
    const { line, sessionStamp } = await supervisedLine({ pnpm: 'exit 1', claude: `echo '{}' > ${STAMP_FILE}` })
    expect(line).toMatchObject({ session: null, install: 1, role: null, role_version: null, instruction_sha: null })
    expect(sessionStamp).toBeNull()
  })
})
