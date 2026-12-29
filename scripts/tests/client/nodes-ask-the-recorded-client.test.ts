import { execFile, execFileSync } from 'node:child_process'
import { chmodSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import process from 'node:process'
import { pathToFileURL } from 'node:url'
import { promisify } from 'node:util'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { MANIFEST_FILE, MANIFEST_VERSION } from '../../../src/manifest.js'
import { roleStampOf } from '../../policy/role-contract.js'
import { codexAdapter } from '../../ports/client/codex/adapter.js'
import { factoryText } from '../../ports/repository-text.js'
import { claudeClient } from './claude-client.js'

const SCRIPTS = path.join(import.meta.dirname, '..', '..')
const FAKE = 'fake-client'
const UNKNOWN = 'no-such-client'
const LIFTS_THE_SETTINGS = '--settings=of-the-fake'
const CARD = 3540
const CHILD_LIMIT_MS = 120_000
const GIT_IDENTITY = ['-c', 'user.name=recorded-client', '-c', 'user.email=recorded-client@example.invalid', '-c', 'commit.gpgsign=false']
const NODES_THAT_START_SESSIONS = ['launch', 'answer', 'review'] as const

const run = promisify(execFile)
const homes: string[] = []

interface Asked {
  launch: string[]
  ladder: string | null
  launchRefusal: string | null
  launchIsolation: { level: string, why?: string } | null
  answer: string[]
  answerRefusal: string | null
  review: string[]
  reviewRefusal: string | null
  close: { kind: string, cwds: string[] }
  tick: { kind: string, cwds: string[] }
  treePr: string[]
  heartbeat: string[]
  heartbeatExit: number
  beats: number
}

const urlOf = (file: string): string => JSON.stringify(pathToFileURL(path.join(SCRIPTS, file)).href)

const PORT_WITH_A_FAKE = `import { ClientPort as Actual } from ${urlOf('ports/client/index.ts')}
import { codexAdapter } from ${urlOf('ports/client/codex/adapter.ts')}
export * from ${urlOf('ports/client/index.ts')}
export const asked = []
const fake = {
  ...codexAdapter,
  id: '${FAKE}',
  invocation: () => ({ command: '${FAKE}', args: [], env: {}, stdin: null }),
  processes: { ...codexAdapter.processes, processNames: ['${FAKE}'], isolationCommand: () => ['${FAKE}'], cardIsolationCommand: () => ['${FAKE}', '${LIFTS_THE_SETTINGS}'] },
  confinement: () => 'own',
}
export class ClientPort extends Actual {
  constructor(client, configOf) { super(client, configOf, [codexAdapter, fake]) }
  clientForRoleIn(root, role) {
    const choice = super.clientForRoleIn(root, role)
    asked.push(role + ':' + ('kind' in choice ? choice.kind : choice.adapter.id))
    return choice
  }
}
`

function hookFor(port: string): string {
  return `import { registerHooks } from 'node:module'
const actual = ${urlOf('ports/client/index.ts')}
const port = ${JSON.stringify(pathToFileURL(port).href)}
registerHooks({ resolve: (specifier, context, next) => {
  const resolved = next(specifier, context)
  return resolved.url.split('?')[0] === actual && context.parentURL?.split('?')[0] !== port ? { url: port, shortCircuit: true } : resolved
} })
`
}

function childFor(port: string): string {
  return `import process from 'node:process'
import { asked } from ${JSON.stringify(pathToFileURL(port).href)}
import { answerRunOfTheBus } from ${urlOf('nodes/answer/answer-root.ts')}
import { cwdsOfTheRecordedClients } from ${urlOf('nodes/close/close-root.ts')}
import { launchRunOfTheBus } from ${urlOf('nodes/launch/launch-root.ts')}
import { resumeOnTheRecordedClient } from ${urlOf('nodes/launch/tree-pr-cli.ts')}
import { reviewRunOfTheBus } from ${urlOf('nodes/review/review-root.ts')}
import { runHeartbeatOnTheRecordedClient } from ${urlOf('supervisor/heartbeat-root.ts')}
import { tablesOfTheTick } from ${urlOf('supervisor/run.ts')}

const askedDuring = async (work) => {
  asked.length = 0
  try { await work() } catch {}
  return [...new Set(asked)]
}
const [cwd, bus] = [process.cwd(), process.env.HOME + '/no-bus.db']
const [launch, answer, review] = [launchRunOfTheBus(bus, cwd), answerRunOfTheBus(bus, cwd), reviewRunOfTheBus(bus, cwd, [])]
let beats = 0
let heartbeatExit = null
const store = () => ({ recordSessionBeat: () => { beats += 1 }, close: () => {} })
const seen = {
  launch: await askedDuring(() => launch.starter.ports.client.id),
  launchRefusal: launch.clientRefusal('cheap'),
  launchIsolation: launch.clientRefusal('cheap') === null ? launch.isolation('launch') : null,
  ladder: launch.clientRefusal('ladder'),
  answer: await askedDuring(() => answer.answerer({ card: { worktree: cwd + '/gone' }, lease: { cardId: ${CARD} } })),
  answerRefusal: answer.clientRefusal(),
  review: await askedDuring(() => review.reviewer(undefined, undefined)),
  reviewRefusal: review.clientRefusal(),
  close: cwdsOfTheRecordedClients()(),
  tick: tablesOfTheTick().table.clientCwds(),
  treePr: await askedDuring(() => resumeOnTheRecordedClient(${CARD}, cwd, 'go on')),
  heartbeat: await askedDuring(() => { heartbeatExit = runHeartbeatOnTheRecordedClient(store, process.env, 'session-1', () => bus, () => new Date()) }),
}
process.stdout.write('\\n' + JSON.stringify({ ...seen, heartbeatExit, beats }) + '\\n')
`
}

function git(root: string, ...args: string[]): void {
  execFileSync('git', ['-C', root, ...GIT_IDENTITY, ...args], { stdio: 'ignore' })
}

function cardTreeOfARepositoryRecording(home: string, record: string | null): string {
  const checkout = path.join(home, 'checkout')
  const tree = path.join(home, 'tree')
  mkdirSync(checkout)
  git(checkout, 'init', '-q', '-b', 'main')
  git(checkout, 'commit', '-q', '--allow-empty', '-m', 'main')
  git(checkout, 'worktree', 'add', '-q', '-b', 'card', tree)
  if (record !== null)
    writeFileSync(path.join(checkout, MANIFEST_FILE), record)
  writeFileSync(path.join(tree, MANIFEST_FILE), recording({ id: 'written-by-the-card' }))
  return tree
}

function recording(client: unknown): string {
  return JSON.stringify({ manifestVersion: MANIFEST_VERSION, client })
}

function outerEnv(): NodeJS.ProcessEnv {
  return Object.fromEntries(Object.entries(process.env).filter(([name]) => !/^(?:CONSTRUCT_|CLAUDE|GIT_|MIKO_|VITEST|NODE_OPTIONS)/.test(name)))
}

async function askedWith(record: string | null): Promise<{ asked: Asked, stderr: string }> {
  const home = realpathSync(mkdtempSync(path.join(tmpdir(), 'recorded-client-')))
  homes.push(home)
  const tree = cardTreeOfARepositoryRecording(home, record)
  const [port, hook, child, bin] = ['port.mjs', 'hook.mjs', 'child.mjs', 'bin'].map(name => path.join(home, name)) as [string, string, string, string]
  writeFileSync(port, PORT_WITH_A_FAKE)
  writeFileSync(hook, hookFor(port))
  writeFileSync(child, childFor(port))
  mkdirSync(bin)
  writeFileSync(path.join(bin, 'lsof'), '#!/bin/sh\necho "n$*"\n')
  chmodSync(path.join(bin, 'lsof'), 0o755)
  const env = { ...outerEnv(), HOME: home, PATH: `${bin}${path.delimiter}${process.env.PATH ?? ''}`, CONSTRUCT_CARD: String(CARD), CONSTRUCT_ROLE_STAMP: JSON.stringify(roleStampOf('review', factoryText)) }
  const { stdout, stderr } = await run(process.execPath, ['--disable-warning=ExperimentalWarning', '--import', import.meta.resolve('tsx'), '--import', pathToFileURL(hook).href, child], { cwd: tree, encoding: 'utf8', timeout: CHILD_LIMIT_MS, env })
  return { asked: JSON.parse(stdout.trim().split('\n').at(-1)!) as Asked, stderr }
}

function namesListed({ kind, cwds }: Asked['close']): string[] {
  expect(kind).toBe('listed')
  return [...cwds.join(' ').matchAll(/-c (\S+)/g)].map(match => match[1]!)
}

const RECORDS = {
  fake: recording({ id: FAKE }),
  none: null,
  unknown: recording({ id: UNKNOWN }),
  unreadable: '{ "manifestVersion": ',
  reviewOnly: recording({ roles: { review: FAKE } }),
} as const

const seen = {} as Record<keyof typeof RECORDS, Awaited<ReturnType<typeof askedWith>>>

beforeAll(async () => {
  await Promise.all(Object.entries(RECORDS).map(async ([name, record]) => {
    seen[name as keyof typeof RECORDS] = await askedWith(record)
  }))
}, CHILD_LIMIT_MS)

afterAll(() => {
  for (const home of homes)
    rmSync(home, { recursive: true, force: true })
})

const claudeNames = claudeClient.processes.processNames
const [codexName] = codexAdapter.processes.processNames

describe('every node takes its client from the record of the repository checkout', () => {
  it('a record naming a fake client sends all seven places to that fake, whatever the card tree records', () => {
    const { asked } = seen.fake
    expect([asked.launch, asked.answer, asked.review, asked.treePr, asked.heartbeat]).toEqual([[`launch:${FAKE}`], [`answer:${FAKE}`], [`review:${FAKE}`], [`launch:${FAKE}`], [`review:${FAKE}`]])
    expect([asked.launchRefusal, asked.answerRefusal, asked.reviewRefusal]).toEqual([null, null, null])
    expect(namesListed(asked.close)).toEqual([...claudeNames, FAKE])
    expect(namesListed(asked.tick)).toEqual([...claudeNames, FAKE])
    expect([asked.heartbeatExit, asked.beats]).toEqual([0, 1])
  })

  it('the launch node judges the isolation of the card command its own client names, with no flag of Claude on it', () => {
    const { launchIsolation } = seen.fake.asked
    expect(launchIsolation).toMatchObject({ level: 'none', why: expect.stringContaining(`the session command ${FAKE} ${LIFTS_THE_SETTINGS} carries ${LIFTS_THE_SETTINGS},`) as unknown })
    for (const word of claudeClient.processes.cardIsolationCommand())
      expect(launchIsolation!.why).not.toContain(` ${word} `)
  })

  it('no record sends all seven places to Claude', () => {
    const { asked } = seen.none
    const claude = claudeClient.id
    expect([asked.launch, asked.answer, asked.review, asked.treePr, asked.heartbeat]).toEqual([[`launch:${claude}`], [`answer:${claude}`], [`review:${claude}`], [`launch:${claude}`], [`review:${claude}`]])
    expect([asked.launchRefusal, asked.ladder, asked.answerRefusal, asked.reviewRefusal]).toEqual([null, null, null, null])
    expect(namesListed(asked.close)).toEqual([...claudeNames])
    expect(namesListed(asked.tick)).toEqual([...claudeNames])
    expect([asked.heartbeatExit, asked.beats]).toEqual([0, 1])
  })

  it('a client recorded for one role moves that role alone, and close and tick still look for its sessions', () => {
    const { asked } = seen.reviewOnly
    expect([asked.launch, asked.answer, asked.review]).toEqual([[`launch:${claudeClient.id}`], [`answer:${claudeClient.id}`], [`review:${FAKE}`]])
    expect([namesListed(asked.close), namesListed(asked.tick)]).toEqual([[...claudeNames, FAKE], [...claudeNames, FAKE]])
  })

  it('an unknown id or an unreadable record is a refusal every node reads at its lease, and no root dies of it', () => {
    for (const [name, reason] of [['unknown', `no client adapter for id "${UNKNOWN}"`], ['unreadable', 'is unreadable: ']] as const) {
      const { asked } = seen[name]
      for (const node of NODES_THAT_START_SESSIONS)
        expect(asked[`${node}Refusal`], `${name} ${node}`).toContain(reason)
      expect(asked.ladder, name).toContain(reason)
      expect(namesListed(asked.close), name).toEqual([...claudeNames, codexName, FAKE])
      expect(namesListed(asked.tick), name).toEqual([...claudeNames, codexName, FAKE])
    }
  })

  it('a heartbeat on a refused client writes one line to stderr and no beat, and exits 0', () => {
    for (const name of ['unknown', 'unreadable'] as const) {
      const { asked, stderr } = seen[name]
      expect([asked.heartbeatExit, asked.beats], name).toEqual([0, 0])
      expect(stderr.split('\n').filter(line => line.startsWith('[heartbeat] client_refused: ')), name).toHaveLength(1)
    }
  })

  it('the ladder refuses a client whose capabilities name no ladder', () => {
    expect(seen.fake.asked.ladder).toBe(`the client ${FAKE} does not run the ladder (capabilities.ladder)`)
  })
})
