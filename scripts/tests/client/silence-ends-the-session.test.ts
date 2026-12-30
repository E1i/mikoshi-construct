import type { TreePullRequests } from '../../core/repositories/tree-pull-request-repository.js'
import type { DetachedSpawn, StarterPorts } from '../../nodes/launch/launch-starter.js'
import type { SessionSpec } from '../../ports/client/contract.js'
import type { FenceParts, FenceSpec } from '../../ports/fence/fence-run.js'
import { closeSync, mkdirSync, openSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import process from 'node:process'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { parkingFileText } from '../../../src/card/parking.js'
import { BOARD_ALARM, CARD_STOPPED, CARD_WAITING } from '../../core/events/events.js'
import { ShiftCardStarter } from '../../nodes/launch/launch-starter.js'
import { launchLogPath, threadInTheLaunchLog } from '../../nodes/launch/report-collect.js'
import { claudeResume, waitOfTheReturned } from '../../nodes/launch/tree-pr-process.js'
import { policyOf } from '../../policy/role-contract.js'
import { InMemoryPrograms, processPrograms } from '../../ports/child-process.js'
import { codexAdapter } from '../../ports/client/codex/adapter.js'
import { CLIENT_SILENT_MS, FENCE_ENDED_A_SILENT_CLIENT, FENCE_STARTS_THE_CLIENT, UNDATED_LIMIT_RECHECK_MS } from '../../ports/client/contract.js'
import { machineParts, NOT_STARTED_EXIT, runFence, SILENT_CLIENT_EXIT, TIME_LIMIT_EXIT } from '../../ports/fence/fence-run.js'
import { clientInvocation } from '../../ports/session.js'
import { sessionFence } from '../../ports/shift-settings.js'
import { launchDirOf } from '../../ports/tree-publish.js'
import { sha } from '../bus/github-fake.js'
import { eventsOf, taskState } from '../bus/merge-bench.js'
import { fixtureFile, recordedStream, verifiedClient } from './described-clients.js'
import { NodesOnAStream } from './nodes-on-a-stream.js'

const CARD = 3599
const SESSION = 's-3599'
const SILENT_MS = 1500
const ROW_MS = 60_000
const SILENT = `\n${FENCE_STARTS_THE_CLIENT}\n${recordedStream('opencode-killed')}\n${FENCE_ENDED_A_SILENT_CLIENT}\n`
const NO_EVENT = `\n${FENCE_STARTS_THE_CLIENT}\n\n${FENCE_ENDED_A_SILENT_CLIENT}\n`
const KILLED = `\n${FENCE_STARTS_THE_CLIENT}\n${recordedStream('opencode-killed')}`
const LINES = { startLine: FENCE_STARTS_THE_CLIENT, silentLine: FENCE_ENDED_A_SILENT_CLIENT }
const openCode = verifiedClient('described-opencode')
const nodes = new NodesOnAStream(openCode, CARD, SESSION)

beforeEach(() => nodes.open())
afterEach(() => nodes.close())

interface Ran {
  exit: number
  log: string
}

async function fenced(script: string, over: Partial<FenceSpec> = {}, stdout: FenceParts['output'] | null = null): Promise<Ran> {
  const log = path.join(nodes.root, 'client.log')
  mkdirSync(path.join(nodes.root, 'client'), { recursive: true })
  const output = openSync(log, 'a')
  const programs = new InMemoryPrograms()
  programs.start = (_program, _args, options) => processPrograms.start('/bin/sh', ['-c', script], options)
  const parts: FenceParts = { ...machineParts(), platform: 'darwin', home: path.join(nodes.root, 'home'), env: { PATH: process.env.PATH }, programs, proxy: async () => ({ port: 4321, close: async () => {} }), output: stdout ?? output, say: () => {} }
  const spec: FenceSpec = {
    policy: { tree: nodes.tree, treeWritable: true, writes: [], protectedPaths: [], reads: [], hosts: [], sockets: [], localConnections: false },
    clientHome: path.join(nodes.root, 'client'),
    tools: [],
    identity: { name: 'Fence', email: 'fence@example.invalid' },
    limitMs: ROW_MS,
    watch: { silentMs: SILENT_MS, output: log, ...LINES },
    command: 'client',
    args: [],
    ...over,
  }
  try {
    return { exit: await runFence(spec, parts), log: readFileSync(log, 'utf8') }
  }
  finally {
    closeSync(output)
  }
}

describe('the fence over a client that may be silent for a time', () => {
  it('ends one that prints nothing, by an exit code of its own, and it is read as a limit with an unknown reset', async () => {
    const { exit, log } = await fenced('echo "{}"; sleep 300')
    expect(exit).toBe(SILENT_CLIENT_EXIT)
    expect([TIME_LIMIT_EXIT, NOT_STARTED_EXIT]).not.toContain(exit)
    expect(log).toBe(`\n${FENCE_STARTS_THE_CLIENT}\n{}\n\n${FENCE_ENDED_A_SILENT_CLIENT}\n`)
    const reading = openCode.reading({ session: '', cwd: '', stdoutPath: path.join(nodes.root, 'client.log'), stderrPath: null, exitCode: exit })
    expect(reading).toMatchObject({ end: 'failed', failure: FENCE_ENDED_A_SILENT_CLIENT, usageLimit: { kind: 'reached', resetsAt: { unmeasured: expect.any(String) as string } } })
  }, ROW_MS)

  it('leaves one that prints alone, past the time it may be silent, and gives its own exit code', async () => {
    const { exit, log } = await fenced('for each in 1 2 3 4 5 6 7 8 9 10 11 12; do echo "{}"; sleep 0.25; done; exit 7')
    expect(exit).toBe(7)
    expect(log).not.toContain(FENCE_ENDED_A_SILENT_CLIENT)
  }, ROW_MS)

  it('marks no output and watches nothing for a client that is not described', async () => {
    expect(await fenced('sleep 2; echo done', { watch: undefined })).toEqual({ exit: 0, log: 'done\n' })
  }, ROW_MS)

  it('opens the log itself when asked, so a start whose own output is dropped is read and watched there', async () => {
    const watch = { silentMs: SILENT_MS, output: path.join(nodes.root, 'client.log'), opensOutput: true, ...LINES } as const
    const printing = await fenced('for each in 1 2 3 4 5 6 7 8 9 10 11 12; do echo "{}"; sleep 0.25; done; exit 7', { watch }, 'dropped')
    expect(printing).toEqual({ exit: 7, log: `\n${FENCE_STARTS_THE_CLIENT}\n${'{}\n'.repeat(12)}` })
    const silent = await fenced('sleep 300', { watch }, 'dropped')
    expect(silent).toEqual({ exit: SILENT_CLIENT_EXIT, log: `${printing.log}${NO_EVENT}` })
  }, ROW_MS)

  it('refuses a time that is no time', async () => {
    expect((await fenced('echo no', { watch: { silentMs: 0, output: null, ...LINES } })).exit).toBe(NOT_STARTED_EXIT)
  })

  it('a silence an earlier start ended is not the reading of the next start', () => {
    const file = path.join(nodes.root, 'appended.log')
    writeFileSync(file, `${SILENT}\n${FENCE_STARTS_THE_CLIENT}\n${recordedStream('opencode-resume-after-kill')}`)
    const reading = openCode.reading({ session: '', cwd: '', stdoutPath: file, stderrPath: null, exitCode: 0 })
    expect(reading.end).toBe('completed')
    expect(reading.usageLimit).toBeUndefined()
  })
})

describe('the time a client may be silent reaches the fence from every start', () => {
  function fenceSpecIn(argv: readonly string[]): FenceSpec {
    return JSON.parse(argv.at(-1)!) as FenceSpec
  }

  it('is the constant of the core for a described client and is not named for Codex', () => {
    const spec: SessionSpec = { kind: 'start', role: 'launch', session: SESSION, cwd: nodes.tree, prompt: 'go', addDirs: [], pick: { model: null }, policy: policyOf('launch') }
    const codexBin = path.join(nodes.root, 'bin', codexAdapter.id)
    writeFileSync(codexBin, '#!/bin/sh\n', { mode: 0o755 })
    expect(CLIENT_SILENT_MS).toBe(30 * 60_000)
    expect(fenceSpecIn(clientInvocation(openCode, spec, { fence: sessionFence({ output: '/a/log' }) }).args).watch).toEqual({ silentMs: CLIENT_SILENT_MS, output: '/a/log', ...LINES })
    expect(fenceSpecIn(clientInvocation(codexAdapter, spec, { fence: sessionFence({ output: '/a/log' }) }).args)).not.toHaveProperty('watch')
  })

  it('launch hands over its log, answer and review the file of their stream', async () => {
    const spawned: DetachedSpawn[] = []
    const text = parkingFileText({ card: `#${CARD} a-card [implement/construct/S/cheap/auto] · depends — · blocks —`, branch: 'feat/a-card', touches: ['scripts/x.ts'], continue: 'stop', who: 'shift', body: 'unused' })
    const ports: Partial<StarterPorts> = { client: openCode, fence: sessionFence(), read: () => text, cut: () => nodes.tree, base: () => sha('b'), spawnDetached: (run) => {
      spawned.push(run)
      return 4242
    }, pgidOf: pid => pid, kill: () => {}, uuid: () => SESSION, envOf: () => ({}), prompt: () => 'go', cardSessions: () => [] }
    expect(new ShiftCardStarter({ launchDir: nodes.root, treePr: 'true' }, ports as StarterPorts, {}).start({ cardId: CARD, lane: null }).kind).toBe('started')
    expect(fenceSpecIn(spawned[0]!.args).watch).toEqual({ silentMs: CLIENT_SILENT_MS, output: launchLogPath(nodes.root, CARD), ...LINES })
    const { runs: [run] } = await nodes.answered(SILENT)
    expect(fenceSpecIn(run!.argv).watch?.output).toBe(run!.stdoutPath)
    const { reviews: [review] } = await nodes.reviewed(SILENT)
    expect(review!.fence?.output).toBe(review!.stdoutPath)
  })
})

describe('the return of a card to its session, on a described client', () => {
  const bus = { read: () => ({ session: SESSION, cardText: null }) } as unknown as TreePullRequests

  function returnedOver(log: string): { spec: FenceSpec, launchLog: string, busPath: string } {
    const busPath = path.join(nodes.root, 'bus', 'bus.db')
    const launchLog = launchLogPath(launchDirOf(process.env.HOME!, busPath), CARD)
    mkdirSync(path.dirname(launchLog), { recursive: true })
    writeFileSync(launchLog, log)
    const programs = new InMemoryPrograms(() => ({ exitCode: SILENT_CLIENT_EXIT }))
    expect(claudeResume(bus, openCode, busPath, {}, undefined, ROW_MS, programs)(CARD, nodes.tree, 'go on')).toBe(false)
    return { spec: JSON.parse(programs.calls[0]!.args.at(-1)!) as FenceSpec, launchLog, busPath }
  }

  it('hands the fence the launch log to open and to watch, and a silent end is read there as a limit', () => {
    const { spec, launchLog, busPath } = returnedOver(KILLED)
    expect(spec.watch).toEqual({ silentMs: CLIENT_SILENT_MS, output: launchLog, opensOutput: true, ...LINES })
    const waited = waitOfTheReturned(bus, openCode, busPath, {})
    expect(waited(CARD, nodes.tree)).toBeNull()
    writeFileSync(launchLog, `${KILLED}${NO_EVENT}`)
    expect(waited(CARD, nodes.tree)).toContain('usage-limit: its reset is not known')
  })

  it('resumes the session an earlier start named when the last one printed no event', () => {
    const named = openCode.reading({ session: '', cwd: '', stdoutPath: fixtureFile('opencode-killed.jsonl'), stderrPath: null, exitCode: null }).clientSession!
    expect(named).toMatch(/^ses_/)
    expect(returnedOver(`${KILLED}${NO_EVENT}${NO_EVENT}`).spec.args).toContain(named)
  })
})

describe('a node whose client was ended for its silence', () => {
  it('launch starts the card again after the next look, also when the silent start printed no event over a changed tree', () => {
    const launched = nodes.launched(`${KILLED}${NO_EVENT}`, { changed: ['src/shared.ts'] })
    expect(launched.pass()).toEqual([])
    launched.made.clock.advance(UNDATED_LIMIT_RECHECK_MS + 1000)
    launched.pass()
    expect(eventsOf(launched.made.db, CARD_STOPPED)).toEqual([])
    expect(launched.spawned).toMatchObject([{ session: `${SESSION}-next`, cwd: nodes.tree }])
  })

  it('a log whose starts name no session names none', () => {
    for (const log of ['', 'the client did not start\n', NO_EVENT, `${NO_EVENT}${NO_EVENT}`]) {
      writeFileSync(launchLogPath(nodes.root, CARD), log)
      expect(threadInTheLaunchLog(openCode, nodes.root, CARD)).toBeNull()
    }
  })

  it('launch waits and records no failure', () => {
    const launched = nodes.launched(SILENT)
    expect(launched.pass()).toEqual([])
    expect(eventsOf(launched.made.db, CARD_WAITING)).toMatchObject([{ code: 'usage-limit', detail: expect.stringContaining('its reset is not known') as string }])
    expect([...eventsOf(launched.made.db, CARD_STOPPED), ...eventsOf(launched.made.db, BOARD_ALARM)]).toEqual([])
  })

  it.each(['answered', 'reviewed'] as const)('a session that is %s releases its task and counts none', async (node) => {
    const { made, step, taskKey } = await nodes[node](SILENT)
    expect(step).toMatchObject({ kind: 'waiting', taskKey })
    expect(taskState(made.db, taskKey)).toMatchObject({ state: 'queued', failures: 0 })
  })
})
