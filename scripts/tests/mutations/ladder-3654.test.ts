/* eslint-disable test/prefer-lowercase-title -- card #3654 asks each title to be the id of its mutation */
import type { OpenTaskStarts } from '../../core/repositories/task-start-repository.js'
import type { TaskStartDeps } from '../../ladder/brief-finish.js'
import type { GhostBusParts, GhostJournal, LadderBus } from '../../ladder/journal.js'
import type { PreparedTask, SupervisorPayload } from '../../ladder/supervise.js'
import type { BusEvent } from '../../ports/bus-shapes.js'
import type { ProgramEnd, Programs, StartOptions } from '../../ports/child-process.js'
import type { ClientAdapter, ModelPick } from '../../ports/client/contract.js'
import { execFileSync } from 'node:child_process'
import { fstatSync, mkdirSync, mkdtempSync, realpathSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import process from 'node:process'
import { afterEach, expect, it, vi } from 'vitest'
import { GHOST_LINE } from '../../core/events/events.js'
import { runInstall } from '../../ladder/install.js'
import { ghostJournalAt, ghostLineEvent } from '../../ladder/journal.js'
import { runSupervisor, sessionParams, spawnSupervisor } from '../../ladder/supervise.js'
import { runTaskStart } from '../../ladder/task-start.js'
import { roleStampOf } from '../../policy/role-contract.js'
import { factoryText } from '../../ports/repository-text.js'
import { claudeClient } from '../client/claude-client.js'

const CARD_ID = 101
const DEPENDS_ID = 86
const CARD = `#${CARD_ID} task-card [implement/ghosts/S/cheap/auto] · depends — · blocks —`
const DEPENDENT_CARD = `#${CARD_ID} task-card [implement/ghosts/S/cheap/auto] · depends #${DEPENDS_ID} · blocks —`
const BRANCH = 'feat/t101'
const NOW = '2026-10-05T08:00:00.000Z'
const WORDS = 'words that are no Error'
const HEAD_SHA = 'a'.repeat(40)
const ENDED_WELL: ProgramEnd = { exitCode: 0, signal: null, startError: null, runError: null }
const roots: string[] = []

afterEach(() => {
  vi.unstubAllEnvs()
  for (const root of roots.splice(0))
    rmSync(root, { recursive: true, force: true })
})

function newRoot(): string {
  const root = realpathSync(mkdtempSync(path.join(tmpdir(), 'ladder-3654-')))
  roots.push(root)
  return root
}

function throwWords(): never {
  AbortSignal.abort(WORDS).throwIfAborted()
  throw new Error('an aborted signal throws its reason')
}

function holdsOpen(fd: number, file: string): boolean {
  try {
    return fstatSync(fd).ino === statSync(file).ino
  }
  catch {
    return false
  }
}

async function logHeldOpen(run: (logPath: string, programs: Programs) => Promise<number>): Promise<{ during: boolean, after: boolean }> {
  const logPath = path.join(newRoot(), 'run.log')
  let logFd = -1
  let during = false
  const programs = {
    start: (_program: string, _args: readonly string[], options: StartOptions) => {
      logFd = options.output as number
      during = holdsOpen(logFd, logPath)
      return { ended: Promise.resolve(ENDED_WELL) }
    },
  } as unknown as Programs
  await run(logPath, programs)
  return { during, after: holdsOpen(logFd, logPath) }
}

function countedJournal(): { journal: GhostJournal, closes: () => number } {
  const busPath = path.join(newRoot(), 'bus.db')
  writeFileSync(busPath, '')
  const close = vi.fn()
  const parts: GhostBusParts<{ close: () => void }> = {
    open: () => ({ close }),
    openReadOnly: () => ({ close }),
    appendEvent: () => {},
    events: () => [],
  }
  return { journal: ghostJournalAt(busPath, parts, () => ''), closes: () => close.mock.calls.length }
}

function closesOfAnAppend(): number {
  const { journal, closes } = countedJournal()
  journal.append(ghostLineEvent('w', { event: 'fall' }))
  return closes()
}

function closesOfAReadOfStarts(): number {
  const { journal, closes } = countedJournal()
  journal.cardStarts()
  return closes()
}

function paramsPicking(pick: ModelPick): ReturnType<typeof sessionParams> {
  const client: ClientAdapter = { ...claudeClient, modelFor: () => pick }
  const task = { worktree: '/w', sessionId: 's', approvedText: 'p', reportPath: '/r', stderrPath: '/e', card: { id: CARD_ID } } as PreparedTask
  return sessionParams(client, task, roleStampOf('ghost', factoryText))
}

function gitIn(dir: string, ...args: string[]): string {
  return execFileSync('git', ['-c', 'user.name=ghost', '-c', 'user.email=ghost@example.com', ...args], { cwd: dir, encoding: 'utf8' }).trim()
}

async function supervisedTaskLine(): Promise<unknown> {
  const root = newRoot()
  const [bin, worktree, repo] = ['bin', 'tree', 'repo'].map(name => path.join(root, name)) as [string, string, string]
  for (const dir of [bin, worktree, repo])
    mkdirSync(dir)
  for (const program of ['pnpm', claudeClient.id])
    writeFileSync(path.join(bin, program), '#!/bin/sh\nexit 0\n', { mode: 0o755 })
  vi.stubEnv('PATH', `${bin}${path.delimiter}${process.env.PATH}`)
  vi.stubEnv('HOME', root)
  gitIn(worktree, 'init', '-q')
  gitIn(worktree, 'commit', '-q', '--allow-empty', '--no-gpg-sign', '-m', 'base')
  const task = {
    id: 't1',
    brief: path.join(root, 'brief-t1.md'),
    worktree,
    card: { id: CARD_ID },
    approvedText: 'the brief',
    approvedSha256: '',
    approvedSketch: 'none',
    agreedSha256: '',
    rangeDiff: null,
    regenerated: [],
    sketch: { kind: 'none', reason: 'no sketch' },
    expected: null,
    stepsExpected: [],
    sessionId: '5f0c1f0e-0000-4000-8000-000000003654',
    reportPath: path.join(root, 'report.jsonl'),
    stderrPath: path.join(root, 'stderr.log'),
  } as unknown as PreparedTask
  const payload: SupervisorPayload = { ctx: { repo, statusPath: '', journalPath: '', baseSha: gitIn(worktree, 'rev-parse', 'HEAD'), out: root, matrixPath: undefined }, tasks: [task] }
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
  return events.filter(event => event.type === GHOST_LINE).map(event => event.payload as Record<string, unknown>).find(line => line.event === 'task')
}

interface StartWorld {
  deps: TaskStartDeps
  open: ReturnType<typeof vi.fn>
  payload: () => Record<string, unknown>
}

function startWorld(over: Partial<TaskStartDeps> = {}, { head = HEAD_SHA, admission = {} }: { head?: string, admission?: object } = {}): StartWorld {
  const root = newRoot()
  const written: BusEvent[] = []
  const admitted = { data: null, payload: JSON.stringify(admission), dedupe_key: `card.admitted:intake:${CARD_ID}`, ts: NOW }
  const open = vi.fn(() => ({
    unsatisfied: () => [],
    admissionsNewestFirst: () => [admitted],
    admissionSources: () => [],
    bodyAdmissionOf: () => null,
    launchLeased: () => false,
    openPullRequests: () => [],
    appendUnless: (_held: () => boolean, event: BusEvent) => {
      written.push(event)
      return true
    },
    close: () => {},
  }))
  const git = (_cwd: string, args: string[]): string => {
    if (args.includes('--show-toplevel'))
      return `${root}\n${root}/.git\n${BRANCH}\n`
    return args.includes('--git-common-dir') ? `${root}/.git\n` : `${head}\n`
  }
  const deps: TaskStartDeps = {
    starts: open as unknown as OpenTaskStarts,
    flags: { card: '--card', adopt: '--adopt', withoutIntake: '--without-intake' },
    cwd: root,
    git,
    install: () => {},
    exists: () => true,
    bus: path.join(root, 'bus.db'),
    now: () => new Date(NOW),
    session: 's',
    ...over,
  }
  return { deps, open, payload: () => written[0]!.payload as Record<string, unknown> }
}

function adopting(deps: TaskStartDeps, card = CARD, more: string[] = []): ReturnType<typeof runTaskStart> {
  return runTaskStart([BRANCH, '--card', card, '--adopt', deps.cwd, ...more], deps)
}

it('M6a5b9b7d7dc64ef7c8c94bb290ed02efbec592b587fb365f4e15ce8992d0a1e9', async () => {
  expect(await logHeldOpen((logPath, programs) => runInstall(path.dirname(logPath), logPath, programs))).toEqual({ during: true, after: false })
})

it('M8298ca84f45fe09039c3053e380e0d08ae053ffc3e77bb5341a133ffeb015b8d', () => {
  expect({ read: closesOfAReadOfStarts(), append: closesOfAnAppend() }).toEqual({ read: 1, append: 1 })
})

it('Mfb428f3245613d96b73d0e82ce97914e9eb74636d5c659c9927a4df581941fde', () => {
  expect(closesOfAnAppend()).toBe(1)
})

it('M3860ba8f981e2c83536c6e7266a728dc41f7d5488d94c359dc21199e1f6df458', () => {
  expect(ghostLineEvent('w', { event: 'fall', ts: NOW }).ts).toBe(NOW)
})

it('M711b5f4b105cf7db6b031d9d0edf2c9272457ae83dd7accfe0cc3dd4a8b9ec97', () => {
  expect(paramsPicking({ model: 'opus', effort: null }).model).toBe('opus')
})

it('M5fb896c0dc749c6759fd0c0c455220c880266c0a0b399276312d53d90f883b24', () => {
  expect(paramsPicking({ model: null, effort: 'high' }).effort).toBe('high')
})

it('Md55929dfc9ca68caba60a4aec2dc0634e8cb5506f1c053017405a2114d5f68be', async () => {
  const stamp = roleStampOf('ghost', factoryText)
  expect(stamp).toHaveProperty('instruction_sha')
  expect(await supervisedTaskLine()).toMatchObject({ exit: 0, ...stamp })
})

it('Ma0a26c8ffc3b8a18f1b9b2ae6fca339c525af5ca6f6b6a551872d68835d92a56', async () => {
  expect(await logHeldOpen((logPath, programs) => spawnSupervisor('/payload.json', logPath, programs))).toEqual({ during: true, after: false })
})

it('Mfc163e44484e2806004366344dab2912ee1607db4d671b4dd7587612a1d6d266', () => {
  const { deps, open } = startWorld()
  const { exitCode, stderr } = adopting(deps, DEPENDENT_CARD)
  expect(exitCode).toBe(1)
  expect(stderr.join('\n')).toContain(`depends on #${DEPENDS_ID}, which are not merged`)
  expect(open).not.toHaveBeenCalled()
})

it('Mb2308f888ef7ae443c543be4032c5d7f08ca3a0fe01c465dcb3920837776319e', () => {
  const { deps } = startWorld({ windowLimit: throwWords })
  expect(adopting(deps).stderr.join('\n')).toContain(`the window limit cannot be read: ${WORDS}; nothing written`)
})

it('M1fbc11af2a01626ab09ff2e7aea4834da6d0cdbcd809e1a46519d4d74d9265da', () => {
  const { deps } = startWorld({}, { admission: { card: CARD_ID } })
  expect(adopting(deps)).toMatchObject({ exitCode: 0, stderr: [] })
})

it('M0f9a49d77a3ba1965ab14603a49b4f89e23dde0dc31a9a54a35169ba64537b8a', () => {
  const whole = startWorld()
  adopting(whole.deps)
  expect(whole.payload().base).toBe(HEAD_SHA)
  const unresolved = startWorld({}, { head: 'HEAD' })
  adopting(unresolved.deps)
  expect(unresolved.payload()).not.toHaveProperty('base')
})

it('Mf5cdaae424754cb8abf4c4bb47213dc7c20d3e7526c9968eb988a07034244e44', () => {
  const { deps } = startWorld({ starts: throwWords })
  expect(adopting(deps).stderr.join('\n')).toContain(`could not be read: ${WORDS}; nothing written`)
})

it('Ma1dbba92bbc688b57395a8d4a34e5ebe705f2ddd047fea16f3aa32527467606e', () => {
  const { deps, payload } = startWorld()
  adopting(deps, CARD, ['--without-intake', '  a probe  '])
  expect(payload().admission).toMatchObject({ by: 'waiver', reason: 'a probe' })
})

it('Mcac5ace2fd25d8e63f0dc13dec0928e76185982f5c94ff08ed13782f9aea2d6f', () => {
  const body = `card: ${CARD}\nbranch: ${BRANCH}\ntouches: a.ts\ncontinue: stop\nwho: shift\n\ndo it\nrisk: unclear\n`
  const { deps, payload } = startWorld({ cardBody: () => body })
  adopting(deps)
  expect(payload().risk).toStrictEqual({ text: 'unclear' })
})
