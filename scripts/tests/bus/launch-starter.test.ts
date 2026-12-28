import type { CardStart, StartedCard } from '../../nodes/launch/launch-executor.js'
import type { StarterPorts } from '../../nodes/launch/launch-starter.js'
import type { OwnerPlanned } from '../../nodes/launch/sandbox-contract.js'
import type { TreeFile } from '../../nodes/launch/session-journal.js'
import type { DiskReader } from '../../ports/disk.js'
import type { IsolationReader } from '../../ports/isolation.js'
import { execFileSync, spawnSync } from 'node:child_process'
import { chmodSync, existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { devNull, tmpdir } from 'node:os'
import path from 'node:path'
import process from 'node:process'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { parkingFileText } from '../../../src/card/parking.js'
import { textSha } from '../../../src/card/text-sha.js'
import { cardSessionsIn } from '../../core/card/card-bodies.js'
import { CARD_ADMITTED, CARD_ANSWERED, CARD_STARTED, CARD_STOPPED } from '../../core/events/events.js'
import { Rejection } from '../../core/events/stored-event.js'
import { BUS_DB_VARIABLE, GH_ACCOUNT_VARIABLE } from '../../core/layout/bus-path.js'
import { all as pullRequests } from '../../core/pr/pr-readings.js'
import { LaunchExecutor } from '../../nodes/launch/launch-executor.js'
import { chainedClient, launchArgv, launchEnv, ShiftCardStarter } from '../../nodes/launch/launch-starter.js'
import { renderPrompt } from '../../nodes/launch/prompt.js'
import { CLIENT_DENIED_WRITES, CLIENT_DIR, INSTALL_COMMAND, OWNER_PATCH_PLAN, SANDBOX_UNMET } from '../../nodes/launch/sandbox-contract.js'
import { importsReorderedOnly, sessionResult } from '../../nodes/launch/session-journal.js'
import { policyOf } from '../../policy/role-contract.js'
import { DISK_FLOOR_BYTES } from '../../ports/disk.js'
import { HTTPS_ORIGIN_ENV } from '../../ports/tree-publish.js'
import { SILENT_MS } from '../../supervisor/liveness-sites.js'
import { claudeClient } from '../client/claude-client.js'
import { admissionInOnFakeStore, busAdmissionOnFakeStore, busOnFakeStore, readOnlyPortOnFakeStore } from './bus-fake.js'
import { BUS_CONTRACT, cardBusOnTheFake, cardTransitionsOnTheFake as cardTransitions, eventsOf, LAUNCH_BUS, mergeBench } from './merge-bench.js'

const { appendEvent, leaseNext, openBus } = busOnFakeStore(DatabaseSync, Rejection)
const portAt = readOnlyPortOnFakeStore(existsSync, BUS_CONTRACT.openReadOnly)
const admissionIn = admissionInOnFakeStore(Rejection, cardBusOnTheFake)
const busAdmission = busAdmissionOnFakeStore(portAt, admissionIn)

function busCardSessions(busPath: string): (cardId: number) => string[] {
  return cardId => portAt(busPath)<string[]>([], db => [...new Set(cardSessionsIn(BUS_CONTRACT, db, cardId))])
}

const NO_FILE_CONFIG_ENV = { GIT_CONFIG_GLOBAL: devNull, GIT_CONFIG_NOSYSTEM: '1' }

function gitConfig(args: string[]): string {
  const { GIT_DIR: _gitDir, GIT_WORK_TREE: _workTree, ...outsideAnyRepository } = process.env
  return execFileSync('git', ['config', ...args], { encoding: 'utf8', cwd: tmpdir(), env: { ...outsideAnyRepository, ...NO_FILE_CONFIG_ENV, ...HTTPS_ORIGIN_ENV } }).replace(/\n$/, '')
}

describe('the launch env', () => {
  it('the launch env gives git a credential helper for https://github.com', () => {
    expect(gitConfig(['--get-urlmatch', 'credential.helper', 'https://github.com/E1i/mikoshi-construct.git'])).toBe('!gh auth git-credential')
    expect(gitConfig(['--get-all', 'credential.https://github.com.helper']).split('\n')).toEqual(['', '!gh auth git-credential'])
  })

  it('the launch env rewrites both ssh forms of a github origin to https', () => {
    expect(gitConfig(['--get-all', 'url.https://github.com/.insteadOf']).split('\n')).toEqual(['git@github.com:', 'ssh://git@github.com/'])
  })
})

const CARD = 1248
const TREE = '/trees/mc-1248'
const SESSION = 'sess-ended'
const LAUNCH_DIR = '/launch'
const MINUTE = 60_000
const T0 = Date.parse('2026-10-22T10:00:00.000Z')

function at(minutes: number): number {
  return T0 + minutes * MINUTE
}

function stamp(minutes: number): string {
  return new Date(at(minutes)).toISOString()
}

let toolIds = 0

function toolCall(minutes: number, name: string, input: Record<string, unknown>): string[] {
  const id = `toolu_${++toolIds}`
  return [
    JSON.stringify({ type: 'assistant', timestamp: stamp(minutes), message: { role: 'assistant', content: [{ type: 'tool_use', id, name, input }] } }),
    JSON.stringify({ type: 'user', timestamp: stamp(minutes), message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: id, content: 'ok' }] } }),
  ]
}

function transcript(...calls: string[][]): string {
  return [...calls.flat(), JSON.stringify({ type: 'system', timestamp: stamp(30) })].join('\n')
}

const SESSION_JOURNAL = transcript(
  toolCall(1, 'Write', { file_path: `${TREE}/src/written.ts`, content: 'one\ntwo\n' }),
  toolCall(2, 'Edit', { file_path: `${TREE}/src/written.ts`, old_string: 'two', new_string: 'three', replace_all: false }),
  toolCall(3, 'Edit', { file_path: `${TREE}/src/edited.ts`, old_string: 'old', new_string: 'the session line', replace_all: false }),
  toolCall(4, 'Edit', { file_path: `${TREE}/src/late.ts`, old_string: 'old', new_string: 'late line', replace_all: false }),
  toolCall(5, 'Edit', { file_path: `${TREE}/src/shelled.ts`, old_string: 'old', new_string: 'shelled line', replace_all: false }),
  toolCall(6, 'Bash', { command: 'python3 rewrite.py src/shelled.ts' }),
  toolCall(7, 'Edit', { file_path: `${TREE}/src/moved.ts`, old_string: 'old', new_string: 'moved line', replace_all: false }),
  toolCall(9, 'Write', { file_path: `${TREE}/src/linted.ts`, content: 'import { b } from \'./b\'\nimport type { A } from \'./a\'\n' }),
  toolCall(10, 'Edit', { file_path: `${TREE}/src/linted.ts`, old_string: '\'./b\'', new_string: '\'./b.js\'', replace_all: false }),
  toolCall(9, 'Write', { file_path: `${TREE}/src/reworked.ts`, content: 'import { b } from \'./b\'\nimport type { A } from \'./a\'\n' }),
  toolCall(9, 'Write', { file_path: `${TREE}/src/dashed.ts`, content: 'import { b } from \'./b\'\nimport type { A } from \'./a\'\nexport const dash = \'\\u2014\'\n' }),
  toolCall(9, 'Write', { file_path: `${TREE}/src/escaped.ts`, content: 'import { b } from \'./b\'\nimport type { A } from \'./a\'\nexport const dash = \'\\u2014\'\n' }),
  toolCall(9, 'Write', { file_path: `${TREE}/src/shuffled.ts`, content: 'import { b } from \'./b\'\nexport const x = 1\nexport const y = 2\n' }),
  toolCall(9, 'Write', { file_path: `${TREE}/src/retargeted.ts`, content: 'import { b } from \'./b\'\nimport type { A } from \'./a\'\n' }),
  toolCall(11, 'Bash', { command: 'pnpm lint:fix' }),
)

const TREE_FILES: Record<string, TreeFile> = {
  'src/written.ts': { content: 'one\nthree\n', mtimeMs: at(2) },
  'src/edited.ts': { content: 'head\nthe session line\ntail\n', mtimeMs: at(3) },
  'src/late.ts': { content: 'late line\n', mtimeMs: at(45) },
  'src/shelled.ts': { content: 'shelled line\nand more\n', mtimeMs: at(6) },
  'src/moved.ts': { content: 'moved line\n', mtimeMs: at(8) },
  'src/foreign.ts': { content: 'nobody here wrote this\n', mtimeMs: at(2) },
  'src/earlier.ts': { content: 'earlier\n', mtimeMs: at(1) },
  'src/linted.ts': { content: 'import type { A } from \'./a\'\nimport { b } from \'./b.js\'\n', mtimeMs: at(12) },
  'src/dashed.ts': { content: 'import type { A } from \'./a\'\nimport { b } from \'./b\'\nexport const dash = \'\u2014\'\n', mtimeMs: at(12) },
  'src/reworked.ts': { content: 'import type { A } from \'./a\'\nimport { b } from \'./b\'\nexport const added = b\n', mtimeMs: at(12) },
  'src/escaped.ts': { content: 'import type { A } from \'./a\'\nimport { b } from \'./b\'\nexport const dash = \'\\u2014\'\n', mtimeMs: at(12) },
  'src/shuffled.ts': { content: 'import { b } from \'./b\'\nexport const y = 2\nexport const x = 1\n', mtimeMs: at(12) },
  'src/retargeted.ts': { content: 'import type { A } from \'./a\'\nimport { b } from \'./c\'\n', mtimeMs: at(12) },
}

const EARLIER = 'sess-earlier'

const EARLIER_JOURNAL = transcript(
  toolCall(1, 'Write', { file_path: `${TREE}/src/earlier.ts`, content: 'earlier\n' }),
)

const earlierSession: Partial<StarterPorts> = {
  cardSessions: () => [EARLIER, SESSION],
  readTranscript: (worktree, session) => worktree !== TREE ? null : session === EARLIER ? EARLIER_JOURNAL : session === SESSION ? SESSION_JOURNAL : null,
}

const CARD_TEXT = parkingFileText({ card: `#${CARD} card-${CARD} [implement/netwatch/S/cheap/auto] · depends — · blocks —`, branch: `feat/card-${CARD}`, touches: ['src/**'], continue: 'auto', who: 'shift', body: 'Do the card.' })

function heldTree(changed: string[], overrides: Partial<StarterPorts> = {}): { start: () => CardStart, startQueued: () => CardStart, startFresh: () => CardStart, spawned: string[] } {
  const spawned: string[] = []
  const ports: StarterPorts = {
    client: claudeClient,
    read: cardId => cardId === CARD ? CARD_TEXT : null,
    cut: () => {
      throw new Error('a held tree is never cut')
    },
    base: () => 'b'.repeat(40),
    spawnDetached: (run) => {
      spawned.push(run.cwd)
      return 4242
    },
    pgidOf: pid => pid,
    identityOf: pid => ({ pid, pgid: pid, lstart: 'now' }),
    kill: () => {},
    uuid: () => 'sess-next',
    envOf: () => ({}),
    prompt: task => task.body,
    changedPaths: () => changed,
    readReport: file => file === path.join(LAUNCH_DIR, `report-${CARD}.md`) ? 'result: stopped at a boundary\nnotes.md holds the plan\n' : null,
    cardSessions: () => [SESSION],
    readTranscript: (worktree, session) => worktree === TREE && session === SESSION ? SESSION_JOURNAL : null,
    treeFile: file => TREE_FILES[path.relative(TREE, file)] ?? null,
    freshen: () => ({ kind: 'kept', why: 'the fake tree is not a git tree' }),
    ...overrides,
  }
  const starter = new ShiftCardStarter({ launchDir: LAUNCH_DIR, claude: 'claude', treePr: 'true' }, ports, process.env)
  const from: StartedCard = { session: SESSION, worktree: TREE, branch: `feat/card-${CARD}`, base: 'a'.repeat(40), pid: 1, pgid: 1, contour: 'cheap' }
  return {
    start: () => starter.continueFrom({ cardId: CARD, lane: 'lane-1' }, from),
    startQueued: () => starter.start({ cardId: CARD, lane: 'lane-1', continueIn: { worktree: TREE, base: null } }),
    startFresh: () => starter.start({ cardId: CARD, lane: 'lane-1' }),
    spawned,
  }
}

function treeWithCardLine(line: number): string {
  const tree = mkdtempSync(path.join(tmpdir(), 'start-line-'))
  mkdirSync(path.join(tree, '.claude'))
  writeFileSync(path.join(tree, '.claude', 'eddies.json'), JSON.stringify({ cardContextLine: 1_000_000, cardContextLineBySize: { S: line } }))
  return tree
}

describe('the start context of a launch', () => {
  it('a start prompt at or past the context warn line of the card\'s size is not spawned and names the size; one under it is spawned', () => {
    const trees = [1000, 1_000_000].map(treeWithCardLine)
    const outcomes = trees.map((tree) => {
      const held = heldTree([], { cut: () => tree, prompt: () => 'x'.repeat(6000), cardSessions: () => [] })
      return { outcome: held.startFresh(), spawned: held.spawned.length }
    })
    trees.forEach(tree => rmSync(tree, { recursive: true, force: true }))
    expect(outcomes[0]).toEqual({ outcome: { kind: 'refused', denial: { kind: 'technical', reason: 'start_failed', detail: expect.stringMatching(/about 2000 tokens before the spawn, at or past the context warn line 1000 \(cardContextLineBySize\.S\) of a S card, so the session is not spawned/) } }, spawned: 0 })
    expect(outcomes[1]).toMatchObject({ outcome: { kind: 'started' }, spawned: 1 })
  })
})

function refusedPaths(outcome: CardStart): string[] | undefined {
  return outcome.kind === 'refused' ? outcome.denial.paths : undefined
}

describe('the bus of a launch', () => {
  afterEach(() => {
    vi.unstubAllEnvs()
  })

  const LAUNCHING_BUS = path.join(tmpdir(), 'launching-bus', 'bus.db')

  it('the claude command of a launch runs without CONSTRUCT_BUS_DB, and tree-pr after it with the launching bus', () => {
    const probe = (name: string): string => `sh -c 'echo "${name}=\${${BUS_DB_VARIABLE}:-unset}"' ${name}`
    const args = launchArgv({ command: probe('claude'), treePr: probe('treepr'), cardId: CARD, worktree: TREE, report: '/r', exit: '/dev/null' }, [])
    const run = spawnSync('sh', args, { encoding: 'utf8', env: { ...process.env, [BUS_DB_VARIABLE]: LAUNCHING_BUS } })
    expect(run.stdout.split('\n')).toEqual(['claude=unset', `treepr=${LAUNCHING_BUS}`, ''])
  })

  it('a card session starts with --strict-mcp-config, so no MCP server of the owner\'s user config starts in it', () => {
    const probe = `sh -c 'printf "%s\\n" "$@"' claude`
    const { positional } = chainedClient(claudeClient, { kind: 'start', role: 'launch', session: SESSION, cwd: TREE, prompt: 'p', addDirs: [], pick: { model: null }, policy: policyOf('launch') }, 4)
    const args = launchArgv({ command: probe, treePr: 'true', cardId: CARD, worktree: TREE, report: '/r', exit: '/dev/null' }, positional)
    const run = spawnSync('sh', args, { encoding: 'utf8' })
    expect(run.stdout.split('\n')).toEqual(['--strict-mcp-config', '-p', '--session-id', SESSION, ''])
  })

  it('a launch takes the bus of the process that starts it back into the session env the card port dropped it from', () => {
    expect(launchEnv({ PATH: '/bin' }, { [BUS_DB_VARIABLE]: LAUNCHING_BUS })).toEqual({ PATH: '/bin', [BUS_DB_VARIABLE]: LAUNCHING_BUS })
    expect(launchEnv({ PATH: '/bin' }, {})).toEqual({ PATH: '/bin' })
  })

  it('start() spawns the launch with the launching bus though envOf names none', () => {
    vi.stubEnv(BUS_DB_VARIABLE, LAUNCHING_BUS)
    const envs: NodeJS.ProcessEnv[] = []
    const held = heldTree(['notes.md'], { spawnDetached: (run) => {
      envs.push(run.env)
      return 4242
    } })
    expect(held.startQueued()).toMatchObject({ kind: 'started' })
    expect(envs.map(env => env[BUS_DB_VARIABLE])).toEqual([LAUNCHING_BUS])
  })
})

describe('a start whose group cannot be read', () => {
  it('a start whose pgid cannot be read kills the whole process group', () => {
    const killed: number[] = []
    const held = heldTree(['notes.md'], {
      pgidOf: () => {
        throw new Error('spawnSync ps ENOBUFS')
      },
      kill: (target) => {
        killed.push(target)
      },
    })
    const outcome = held.startQueued()
    expect(outcome).toMatchObject({ kind: 'refused', denial: { detail: expect.stringContaining('ENOBUFS') } })
    expect(killed).toEqual([-4242])
  })
})

describe('the github account of a card session', () => {
  const ACTIVE_TOKEN = 'token-of-the-active-account'
  const REPO_TOKEN = 'token-of-repo-account'
  let bin: string

  beforeEach(() => {
    bin = mkdtempSync(path.join(tmpdir(), 'launch-gh-'))
    const gh = path.join(bin, 'gh')
    writeFileSync(gh, `#!/bin/sh\nif [ "$*" = "auth token" ]; then echo ${ACTIVE_TOKEN}; exit 0; fi\nif [ "$*" = "auth token --user repo-account" ]; then echo ${REPO_TOKEN}; exit 0; fi\necho "no oauth token found" >&2\nexit 1\n`)
    chmodSync(gh, 0o755)
    vi.stubEnv('PATH', `${bin}${path.delimiter}${process.env.PATH}`)
  })

  afterEach(() => {
    vi.unstubAllEnvs()
    rmSync(bin, { recursive: true, force: true })
  })

  function startedEnvs(): { outcome: CardStart, envs: NodeJS.ProcessEnv[] } {
    const envs: NodeJS.ProcessEnv[] = []
    const held = heldTree(['notes.md'], { spawnDetached: (run) => {
      envs.push(run.env)
      return 4242
    } })
    return { outcome: held.startQueued(), envs }
  }

  it('card session runs as the repo account while gh\'s active account is another one', () => {
    vi.stubEnv(GH_ACCOUNT_VARIABLE, 'repo-account')
    const { outcome, envs } = startedEnvs()
    expect(outcome).toMatchObject({ kind: 'started' })
    expect(envs.map(env => env.GH_TOKEN)).toEqual([REPO_TOKEN])
  })

  it('a card session whose account gh holds no token of is refused, naming the account, and never runs as the active one', () => {
    vi.stubEnv(GH_ACCOUNT_VARIABLE, 'gone-account')
    const { outcome, envs } = startedEnvs()
    expect(outcome).toMatchObject({ kind: 'refused', denial: { detail: expect.stringContaining('gone-account') } })
    expect(envs).toEqual([])
  })

  it('a factory with no recorded account adds no token to the session', () => {
    vi.stubEnv(GH_ACCOUNT_VARIABLE, '')
    expect(launchEnv({ PATH: '/bin' }, {})).toEqual({ PATH: '/bin' })
    expect(startedEnvs().envs.map(env => env.GH_TOKEN)).toEqual([undefined])
  })
})

describe('the held tree guard reads the session journal', () => {
  it('a file the card session changed by Write or Edit, whose content matches and which the report does not name, continues in the held tree', () => {
    const held = heldTree(['notes.md', 'src/written.ts', 'src/edited.ts'])

    expect(held.start()).toMatchObject({ kind: 'started', card: { worktree: TREE, session: 'sess-next' } })
    expect(held.spawned).toEqual([TREE])
  })

  it('a held tree continued from start() reads the journals of the sessions the bus records for the card', () => {
    const asked: number[] = []
    const held = heldTree(['src/written.ts'], {
      cardSessions: (cardId) => {
        asked.push(cardId)
        return [SESSION]
      },
    })

    expect(held.startQueued()).toMatchObject({ kind: 'started', card: { worktree: TREE } })
    expect(asked).toEqual([CARD])
  })

  it('a file an earlier session of the card changed and the last session did not continues in the held tree', () => {
    const held = heldTree(['notes.md', 'src/written.ts', 'src/earlier.ts'], earlierSession)

    expect(held.start()).toMatchObject({ kind: 'started', card: { worktree: TREE, session: 'sess-next' } })
    expect(held.startQueued()).toMatchObject({ kind: 'started', card: { worktree: TREE } })
    expect(held.spawned).toEqual([TREE, TREE])
  })

  it('a file outside the journals of every session of the card is refused by name', () => {
    const held = heldTree(['notes.md', 'src/earlier.ts', 'src/foreign.ts'], earlierSession)

    const outcome = held.start()

    expect(refusedPaths(outcome)).toEqual(['src/foreign.ts'])
    expect(outcome.kind === 'refused' && outcome.denial.detail).toContain(`src/foreign.ts (session ${EARLIER}: the session journal holds no Write or Edit of it; session ${SESSION}: the session journal holds no Write or Edit of it)`)
    expect(held.spawned).toEqual([])
  })

  it('a file an earlier session wrote and something changed after that session ended is refused by name', () => {
    const held = heldTree(['src/earlier.ts'], { ...earlierSession, treeFile: file => path.relative(TREE, file) === 'src/earlier.ts' ? { content: 'earlier\n', mtimeMs: at(45) } : null })

    expect(refusedPaths(held.start())).toEqual(['src/earlier.ts'])
    expect(held.spawned).toEqual([])
  })

  it('an unreadable transcript of an earlier session is a safe refusal', () => {
    const held = heldTree(['src/written.ts'], { cardSessions: () => [EARLIER, SESSION] })

    const outcome = held.start()

    expect(refusedPaths(outcome)).toEqual(['src/written.ts'])
    expect(outcome.kind === 'refused' && outcome.denial.detail).toContain(`the journal of session ${EARLIER} cannot be read`)
    expect(held.spawned).toEqual([])
  })

  it('a held tree the report names whole never reads a journal', () => {
    const held = heldTree(['notes.md'], {
      cardSessions: () => {
        throw new Error('the journal is read only for an unnamed path')
      },
    })

    expect(held.startQueued().kind).toBe('started')
  })

  it('a foreign file in neither the report nor the journal is refused by name', () => {
    const held = heldTree(['notes.md', 'src/written.ts', 'src/foreign.ts'])

    const outcome = held.start()

    expect(outcome).toMatchObject({ kind: 'refused', denial: { reason: 'held_tree_changed', paths: ['src/foreign.ts'] } })
    expect(outcome.kind === 'refused' && outcome.denial.detail).toContain('src/foreign.ts (the session journal holds no Write or Edit of it)')
    expect(held.spawned).toEqual([])
  })

  it('a file changed by a command of the session continues in the held tree', () => {
    const held = heldTree(['src/edited.ts', 'src/shelled.ts'])

    expect(held.start()).toMatchObject({ kind: 'started', card: { worktree: TREE } })
    expect(held.spawned).toEqual([TREE])
  })

  it('a file changed after the session ended or outside every command of it is refused by name', () => {
    const held = heldTree(['src/edited.ts', 'src/late.ts', 'src/moved.ts'])

    const outcome = held.start()

    expect(refusedPaths(outcome)).toEqual(['src/late.ts', 'src/moved.ts'])
    expect(outcome.kind === 'refused' && outcome.denial.detail).toContain('src/late.ts (it changed after the session ended)')
    expect(outcome.kind === 'refused' && outcome.denial.detail).toContain('src/moved.ts (it changed after the session\'s last Edit of it, outside every command of the session)')
    expect(held.spawned).toEqual([])
  })

  it('an unreadable transcript is a safe refusal, not an admission', () => {
    const unreadable: Partial<StarterPorts>[] = [{ readTranscript: () => null }, { readTranscript: () => '{"type":"assistant", truncated' }, { readTranscript: () => '' }]
    for (const overrides of unreadable) {
      const held = heldTree(['notes.md', 'src/written.ts', 'src/edited.ts'], overrides)

      expect(held.start()).toMatchObject({ kind: 'refused', denial: { reason: 'held_tree_changed', paths: ['src/written.ts', 'src/edited.ts'] } })
      expect(held.spawned).toEqual([])
    }
  })

  it('a path the session edited and lint --fix then reordered is owned and the card continues', () => {
    const held = heldTree(['src/linted.ts'])

    expect(held.start()).toMatchObject({ kind: 'started', card: { worktree: TREE } })
    expect(held.spawned).toEqual([TREE])
  })

  it('a path the session wrote with a \\u2014 escape in its journal and lint --fix then reordered is owned', () => {
    const held = heldTree(['src/dashed.ts'])

    expect(held.start()).toMatchObject({ kind: 'started', card: { worktree: TREE } })
    expect(held.spawned).toEqual([TREE])
  })

  it('a path changed beyond lint --fix after the last Edit still refuses the continuation', () => {
    const held = heldTree(['src/reworked.ts'])

    const outcome = held.start()

    expect(refusedPaths(outcome)).toEqual(['src/reworked.ts'])
    expect(outcome.kind === 'refused' && outcome.denial.detail).toContain('src/reworked.ts (its content differs from the session\'s last Write and the Edits after it)')
    expect(held.spawned).toEqual([])
  })

  it('a lint --fix result that matches but lands after the session ended is still refused', () => {
    const held = heldTree(['src/linted.ts'], { treeFile: file => path.relative(TREE, file) === 'src/linted.ts' ? { ...TREE_FILES['src/linted.ts']!, mtimeMs: at(45) } : null })

    expect(refusedPaths(held.start())).toEqual(['src/linted.ts'])
  })

  it('a path whose disk copy keeps the session\'s literal \\u2014 escape, imports reordered, is owned by the decoded comparison', () => {
    const held = heldTree(['src/escaped.ts'])

    expect(held.start()).toMatchObject({ kind: 'started', card: { worktree: TREE } })
    expect(held.spawned).toEqual([TREE])
  })

  it('a path reordered by lint --fix is owned when an earlier session on the card never touched it', () => {
    const held = heldTree(['src/earlier.ts', 'src/linted.ts'], earlierSession)

    expect(held.start()).toMatchObject({ kind: 'started', card: { worktree: TREE } })
    expect(held.spawned).toEqual([TREE])
  })

  it('a path whose non-import lines were moved after the last Write still refuses the continuation', () => {
    const held = heldTree(['src/shuffled.ts'])

    expect(refusedPaths(held.start())).toEqual(['src/shuffled.ts'])
    expect(held.spawned).toEqual([])
  })

  it('a path whose import line was changed after the last Write still refuses the continuation', () => {
    const held = heldTree(['src/retargeted.ts'])

    expect(refusedPaths(held.start())).toEqual(['src/retargeted.ts'])
    expect(held.spawned).toEqual([])
  })

  it('a held tree the bus records no session of is refused by name', () => {
    const held = heldTree(['notes.md', 'src/written.ts'], { cardSessions: () => [] })

    const outcome = held.startQueued()

    expect(refusedPaths(outcome)).toEqual(['src/written.ts'])
    expect(outcome.kind === 'refused' && outcome.denial.detail).toContain('the bus records no session that held the tree')
    expect(held.spawned).toEqual([])
  })
})

describe('the session result a lint --fix is compared against', () => {
  it('is the last Write with the Edits after it, and nothing when an Edit no longer applies or no Write is journaled', () => {
    expect(sessionResult([{ kind: 'write', content: 'a b a', at: 1 }, { kind: 'edit', oldString: 'a', newString: 'c', replaceAll: true, at: 2 }])).toBe('c b c')
    expect(sessionResult([{ kind: 'write', content: 'old', at: 1 }, { kind: 'write', content: 'a a', at: 2 }, { kind: 'edit', oldString: 'a', newString: '$&x', replaceAll: false, at: 3 }])).toBe('$&x a')
    expect(sessionResult([{ kind: 'write', content: 'a', at: 1 }, { kind: 'edit', oldString: 'z', newString: 'y', replaceAll: false, at: 2 }])).toBeNull()
    expect(sessionResult([{ kind: 'write', content: 'a', at: 1 }, { kind: 'edit', oldString: '', newString: 'prefix ', replaceAll: false, at: 2 }])).toBeNull()
    expect(sessionResult([{ kind: 'write', content: 'dash \\u2014', at: 1 }])).toBe('dash \u2014')
    expect(sessionResult([{ kind: 'edit', oldString: 'a', newString: 'b', replaceAll: false, at: 1 }])).toBeNull()
    expect(sessionResult([])).toBeNull()
  })
})

describe('an import block reordered and nothing else', () => {
  it('holds for the same text and for import lines permuted among themselves', () => {
    expect(importsReorderedOnly('import a from \'a\'\nx\n', 'import a from \'a\'\nx\n')).toBe(true)
    expect(importsReorderedOnly('import b from \'b\'\nimport type { A } from \'a\'\nx\n', 'import type { A } from \'a\'\nimport b from \'b\'\nx\n')).toBe(true)
    expect(importsReorderedOnly('import {\n  b,\n} from \'b\'\nimport a from \'a\'\nx\n', 'import a from \'a\'\nimport {\n  b,\n} from \'b\'\nx\n')).toBe(true)
  })

  it('fails for a moved non-import line, a changed import line or a different line count', () => {
    expect(importsReorderedOnly('import a from \'a\'\nx\ny\n', 'import a from \'a\'\ny\nx\n')).toBe(false)
    expect(importsReorderedOnly('import a from \'a\'\nx\n', 'x\nimport a from \'a\'\n')).toBe(false)
    expect(importsReorderedOnly('import b from \'b\'\nimport a from \'a\'\n', 'import a from \'a\'\nimport b from \'c\'\n')).toBe(false)
    expect(importsReorderedOnly('import b from \'b\'\nimport a from \'a\'\n', 'import a from \'a\'\nimport b from \'b\'\nx\n')).toBe(false)
  })

  it('fails when the disk copy is the session\'s result with a line appended after it', () => {
    expect(importsReorderedOnly('import a from \'a\'\nx\n', 'import a from \'a\'\nx\n\nextra\n')).toBe(false)
  })

  it('fails when the disk copy keeps the lines but breaks a multi-line import apart', () => {
    expect(importsReorderedOnly('import {\n  a,\n} from \'x\'\nimport b from \'b\'\n', 'import b from \'b\'\nimport {\n} from \'x\'\n  a,\n')).toBe(false)
    expect(importsReorderedOnly('import b from \'b\'\nimport {\n} from \'x\'\n  a,\n', 'import {\n  a,\n} from \'x\'\nimport b from \'b\'\n')).toBe(false)
  })

  it('fails for moved non-import lines after a dynamic import, an import.meta line or an import-equals line', () => {
    expect(importsReorderedOnly('import a from \'a\'\nimport(\'./setup.js\')\nexport const x = 1\nexport const y = 2\n', 'import a from \'a\'\nimport(\'./setup.js\')\nexport const y = 2\nexport const x = 1\n')).toBe(false)
    expect(importsReorderedOnly('import.meta.env\nexport const x = 1\nexport const y = 2\n', 'import.meta.env\nexport const y = 2\nexport const x = 1\n')).toBe(false)
    expect(importsReorderedOnly('import x = require(\'y\')\nexport const x = 1\nexport const y = 2\n', 'import x = require(\'y\')\nexport const y = 2\nexport const x = 1\n')).toBe(false)
  })

  it('holds for a multi-line import with a default specifier moved past a single-line one', () => {
    expect(importsReorderedOnly('import d, {\n  a,\n} from \'x\'\nimport b from \'b\'\n', 'import b from \'b\'\nimport d, {\n  a,\n} from \'x\'\n')).toBe(true)
  })
})

describe('the sessions of a card on the bus', () => {
  it('are the sessions its card.started and card.answered events name, in order and once each', () => {
    const root = mkdtempSync(path.join(tmpdir(), 'card-sessions-'))
    const busPath = path.join(root, 'bus.db')
    const db = openBus(busPath)
    const event = (id: number, type: string, cardId: number, payload: Record<string, unknown>): void => {
      appendEvent(db, { ts: stamp(id), type, actor: 'worker:launch:launch-1', cardId, pr: null, head: null, dedupeKey: `test:${id}`, payload, legacy: false })
    }
    try {
      event(1, CARD_STARTED, CARD, { session: EARLIER })
      event(2, CARD_ANSWERED, CARD, { session: 'sess-answer' })
      event(3, CARD_STARTED, CARD + 1, { session: 'sess-other-card' })
      event(4, CARD_STARTED, CARD, {})
      event(5, CARD_STOPPED, CARD, { session: 'sess-stopped' })
      event(6, CARD_STARTED, CARD, { session: SESSION })
      event(7, CARD_STARTED, CARD, { session: EARLIER })
      db.close()

      expect(busCardSessions(busPath)(CARD)).toEqual([EARLIER, 'sess-answer', SESSION])
      expect(busCardSessions(path.join(root, 'absent.db'))(CARD)).toEqual([])
    }
    finally {
      rmSync(root, { recursive: true, force: true })
    }
  })
})

const SANDBOX_CARD = 2877
const SANDBOX_GATE = 'pnpm run gate'
const sandboxRoots: string[] = []

afterEach(() => {
  for (const root of sandboxRoots.splice(0))
    rmSync(root, { recursive: true, force: true })
})

interface SandboxLaunch {
  started: string
  reason: string | null
  detail: string | null
  cut: number
  spawned: number
  settings: string
  body: string
}

function launchOnContract(touches: string[], ownerPlan: { path: string, plan: string }[] = []): SandboxLaunch {
  const root = mkdtempSync(path.join(tmpdir(), 'sandbox-contract-'))
  sandboxRoots.push(root)
  const tree = path.join(root, `mc-${SANDBOX_CARD}`)
  mkdirSync(tree)
  writeFileSync(path.join(tree, 'construct.json'), `${JSON.stringify({ harness: { command: 'pnpm run quality' }, shift: { prepush: [SANDBOX_GATE] } })}\n`)
  const text = parkingFileText({ card: `#${SANDBOX_CARD} sandbox-card [implement/construct/S/cheap/auto] · depends — · blocks —`, branch: `feat/card-${SANDBOX_CARD}`, touches, continue: 'stop', who: 'shift', body: 'Do the card.' })
  const seen = { cut: 0, spawned: 0, settings: '', body: '' }
  const ports: StarterPorts = {
    client: claudeClient,
    read: () => text,
    cut: () => {
      seen.cut += 1
      return tree
    },
    base: () => 'b'.repeat(40),
    spawnDetached: (run) => {
      seen.spawned += 1
      seen.settings = run.args.join(' ')
      return 4242
    },
    pgidOf: () => 4242,
    identityOf: pid => ({ pid, pgid: pid, lstart: 'now' }),
    kill: () => {},
    uuid: () => `session-${SANDBOX_CARD}`,
    envOf: () => ({}),
    prompt: (task, places) => {
      seen.body = task.body
      return renderPrompt('card {{card}} in {{worktree}}, report {{report}}\n\n', task, places)
    },
    changedPaths: () => [],
    readReport: () => null,
    cardSessions: () => [],
    readTranscript: () => null,
    treeFile: () => null,
    admissionOf: () => ({ closure: [], ownerPlan }),
  }
  const start = new ShiftCardStarter({ launchDir: path.join(root, 'launch'), treePr: 'true' }, ports, {}).start({ cardId: SANDBOX_CARD, lane: null })
  const denial = start.kind === 'refused' ? start.denial : null
  return { started: start.kind, reason: denial?.reason ?? null, detail: denial?.detail ?? null, ...seen }
}

describe('a launch runs on the sandbox its card contract derives', () => {
  it('starts a session whose settings grant the gate commands, and the install when package.json is in the touches', () => {
    const plain = launchOnContract(['scripts/nodes/launch/**'])
    expect(plain.started).toBe('started')
    expect(plain.settings).toContain(`Bash(${SANDBOX_GATE})`)
    expect(plain.settings).not.toContain(INSTALL_COMMAND)
    const manifest = launchOnContract(['package.json', 'scripts/nodes/launch/**'])
    expect(manifest.started).toBe('started')
    expect(manifest.settings).toContain(`Bash(${INSTALL_COMMAND})`)
    expect(manifest.settings).toContain(`Bash(${SANDBOX_GATE})`)
  })

  it('tells the session that the owner patch flow carries a hooks path planned at admission', () => {
    const launched = launchOnContract(['scripts/construct/eddies.mjs'], [{ path: `${CLIENT_DIR}/hooks/eddies.mjs`, plan: OWNER_PATCH_PLAN }])
    expect(launched.started).toBe('started')
    expect(launched.body).toContain(`The owner patch flow carries ${CLIENT_DIR}/hooks/eddies.mjs`)
  })

  it('refuses a contract the sandbox cannot meet with its reason, before any tree is cut or session spawned', () => {
    for (const denied of CLIENT_DENIED_WRITES) {
      const unmet = denied.endsWith('.json') ? denied : `${denied}/**`
      const launched = launchOnContract(['scripts/nodes/launch/**', unmet])
      expect(launched, unmet).toMatchObject({ started: 'refused', reason: SANDBOX_UNMET, cut: 0, spawned: 0 })
      expect(launched.detail).toContain(`its contract writes ${unmet}`)
    }
  })
})

const ADMITTED_CARD = 9101
const HOOK_PLANNED = `${CLIENT_DIR}/hooks/guard.mjs`
const SKILL_IN_CLOSURE = `${CLIENT_DIR}/skills/x/SKILL.md`
const fullySandboxed: IsolationReader = () => ({ level: 'full', mechanism: 'claude-code-sandbox', gaps: [] })
const roomyDisk: DiskReader = () => ({ bavail: 1, bsize: DISK_FLOOR_BYTES })

function admittedCardText(cardId: number): string {
  return parkingFileText({ card: `#${cardId} card-${cardId} [implement/netwatch/S/cheap/auto] · depends — · blocks —`, branch: `feat/card-${cardId}`, touches: ['scripts/bus/**'], continue: 'stop', who: 'shift', body: 'Do the card.' })
}

function launchOnTheBus(closure: string[], ownerPlan: OwnerPlanned[]) {
  const cardId = ADMITTED_CARD
  const root = mkdtempSync(path.join(tmpdir(), 'sandbox-bus-'))
  sandboxRoots.push(root)
  const tree = path.join(root, `mc-${cardId}`)
  mkdirSync(tree)
  const bench = mergeBench()
  const seen = { cut: 0, spawned: 0, body: '' }
  const ports: StarterPorts = {
    client: claudeClient,
    read: read => read === cardId ? admittedCardText(cardId) : null,
    cut: () => {
      seen.cut += 1
      return tree
    },
    base: () => 'b'.repeat(40),
    spawnDetached: () => {
      seen.spawned += 1
      return 4343
    },
    pgidOf: () => 4343,
    identityOf: pid => ({ pid, pgid: pid, lstart: 'now' }),
    kill: () => {},
    uuid: () => `sess-${cardId}`,
    envOf: () => ({}),
    prompt: (task) => {
      seen.body = task.body
      return task.body
    },
    changedPaths: () => [],
    readReport: () => null,
    cardSessions: () => [],
    readTranscript: () => null,
    treeFile: () => null,
    admissionOf: busAdmission(bench.busPath),
  }
  const starter = new ShiftCardStarter({ launchDir: path.join(root, 'launch'), treePr: 'true' }, ports, {})
  const executor = new LaunchExecutor({ launches: LAUNCH_BUS.launches(bench.db), env: {}, cards: cardTransitions(), silentMs: SILENT_MS, starter, clock: bench.clock.now, disk: roomyDisk, isolation: fullySandboxed })
  const text = admittedCardText(cardId)
  appendEvent(bench.db, { ts: bench.clock.now().toISOString(), type: CARD_ADMITTED, actor: 'policy', cardId, pr: null, head: null, dedupeKey: `${CARD_ADMITTED}:${cardId}`, payload: { lane: 'netwatch', decision: 'auto', contour: 'cheap', depends: [], admission: `admission-${cardId}`, text, textSha: textSha(text), closure, ownerPlan }, legacy: false })
  bench.tick()
  const recorded = admissionIn(bench.db, cardId)
  const lease = leaseNext(bench.db, pullRequests(bench.db), bench.clock.now().toISOString(), 'launch', 'worker:launch:worker-1')
  const outcome = executor.launch(lease!)
  const stopped = eventsOf(bench.db, CARD_STOPPED)
  bench.close()
  return { outcome, recorded, stopped, ...seen }
}

describe('a launch on the bus reads the closure its admission recorded', () => {
  it('reads closure and ownerPlan off the card.admitted event, and tells the session about a planned hooks path', () => {
    const launched = launchOnTheBus([], [{ path: HOOK_PLANNED, plan: OWNER_PATCH_PLAN }])
    expect(launched.recorded).toMatchObject({ closure: [], ownerPlan: [{ path: HOOK_PLANNED, plan: OWNER_PATCH_PLAN }] })
    expect(launched.outcome).toMatchObject({ kind: 'started' })
    expect(launched.body).toContain(`The owner patch flow carries ${HOOK_PLANNED}`)
  })

  it('withdraws a launch whose recorded closure the sandbox cannot meet, and stops the card with its reason and paths', () => {
    const launched = launchOnTheBus([SKILL_IN_CLOSURE], [])
    expect(launched.outcome).toMatchObject({ kind: 'denied', denial: { reason: SANDBOX_UNMET, paths: [SKILL_IN_CLOSURE] }, next: 'withdrawn' })
    expect(launched).toMatchObject({ cut: 0, spawned: 0 })
    expect(launched.stopped).toEqual([expect.objectContaining({ reason: 'fault', paths: [SKILL_IN_CLOSURE], detail: expect.stringContaining(`${SANDBOX_UNMET}: card #${ADMITTED_CARD} is not launched`) })])
  })
})
