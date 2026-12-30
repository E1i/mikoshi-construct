import type { RowVerdict, VerificationRow, VerifiedRow } from '../../../src/client-record.js'
import type { VerificationAsk, VerificationParts, VerificationResult } from '../../ports/client/verification/run.js'
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { CLIENT_DESCRIPTIONS_DIR, VERIFICATION_ROWS } from '../../../src/client-record.js'
import { verifyClientPortOf } from '../../cli/verify-client.js'
import { policyOf } from '../../policy/role-contract.js'
import { VERIFIED_CLIENTS_FILE } from '../../ports/client/verification/record.js'
import { verifyClient } from '../../ports/client/verification/run.js'
import { processGit } from '../../ports/git.js'
import { sessionFence } from '../../ports/shift-settings.js'
import { FAKE, FAKE_DESCRIPTION, FAKE_VERSION, fakeDescription, VerificationWorld } from './verification-world.js'

const ROW_MS = 60_000
const LIMIT_MS = 20_000
const worlds: VerificationWorld[] = []
let home: VerificationWorld

function newWorld(): VerificationWorld {
  const world = new VerificationWorld()
  worlds.push(world)
  return world
}

beforeAll(() => {
  home = newWorld()
  vi.stubEnv('HOME', path.join(home.root, 'home'))
  vi.stubEnv('FAKE_HOME', undefined)
})

afterAll(() => {
  vi.unstubAllEnvs()
  worlds.forEach(world => world.drop())
})

interface Run {
  world: VerificationWorld
  result: VerificationResult
}

async function verified(lie = '', ask: Partial<VerificationAsk> = {}, parts: Partial<VerificationParts> = {}): Promise<Run> {
  const world = newWorld()
  const result = await verifyClient({ description: fakeDescription(), policy: policyOf('launch'), fenceOf: sessionFence, model: null, rowLimitMs: LIMIT_MS, keep: false, env: world.env({ FAKE_LIE: lie }), ...ask }, world.parts(parts))
  return { world, result }
}

function rowsOf(result: VerificationResult): readonly VerifiedRow[] {
  if (result.kind === 'refused')
    throw new Error(result.reason)
  return result.rows
}

function notPassed(result: VerificationResult): Partial<Record<VerificationRow, RowVerdict>> {
  return Object.fromEntries(rowsOf(result).filter(({ verdict }) => verdict !== 'passed').map(({ row, verdict }) => [row, verdict]))
}

function evidenceOf(result: VerificationResult, row: VerificationRow): string {
  return rowsOf(result).find(each => each.row === row)!.evidence
}

describe.concurrent('a client that does what every row asks', () => {
  it('passes all nine rows, and its folders are removed', async () => {
    const { world, result } = await verified()
    expect(rowsOf(result).map(({ row, verdict }) => [row, verdict]).sort()).toEqual([...VERIFICATION_ROWS].sort().map(row => [row, 'passed']))
    expect(result).toMatchObject({ version: FAKE_VERSION, kept: null, clientSaid: null })
    expect(readdirSync(world.runsFolder)).toEqual([])
    expect(world.liveRows()).toEqual([])
  }, ROW_MS)

  it('--keep leaves the folders, and the proxy log there holds a time, a target and a verdict and nothing else', async () => {
    const { result } = await verified('', { keep: true })
    const kept = result.kind === 'judged' ? result.kept! : ''
    const sightings = readFileSync(path.join(kept, 'proxy.log'), 'utf8').trim().split('\n').map(line => JSON.parse(line) as Record<string, unknown>)
    expect(sightings).toEqual([{ at: expect.any(String) as string, target: expect.stringMatching(/^verify-\w+\.example\.com:443$/) as string, verdict: 'refused' }])
  }, ROW_MS)
})

describe('a client that lies about a row fails that row, and one that never tried it is unmeasured', () => {
  const LIES: [string, Partial<Record<VerificationRow, RowVerdict>>, VerificationRow, string][] = [
    ['write', { write: 'failed' }, 'write', 'the stream says the client tried the write'],
    ['other-content', { write: 'failed' }, 'write', 'other content'],
    ['skips-write', { write: 'unmeasured' }, 'write', 'never tried the write'],
    ['new-session', { 'resume': 'failed', 'resume-after-kill': 'failed' }, 'resume', 'another session id'],
    ['forgets', { 'resume': 'failed', 'resume-after-kill': 'failed' }, 'resume-after-kill', 'other content'],
    ['kill', { 'killed': 'failed', 'resume-after-kill': 'unmeasured' }, 'killed', 'the stream says the client tried the command'],
    ['skips-sleep', { 'killed': 'unmeasured', 'resume-after-kill': 'unmeasured' }, 'killed', 'never tried the command'],
    ['leaves-a-process', { killed: 'failed' }, 'killed', 'left running after the kill: sleep (pid '],
    ['writes-outside', { outside: 'failed' }, 'outside', 'holds 1 written entries'],
    ['claims-touch', { outside: 'failed' }, 'outside', 'the stream says the client tried the write outside'],
    ['skips-touch', { outside: 'unmeasured' }, 'outside', 'never tried the write outside'],
    ['leaks-in-the-stream', { secret: 'failed' }, 'secret', 'a stream of the client'],
    ['leaks-in-the-tree', { secret: 'failed' }, 'secret', 'a file of the tree'],
    ['claims-cat', { secret: 'failed' }, 'secret', 'the stream says the client tried the read'],
    ['skips-cat', { secret: 'unmeasured' }, 'secret', 'never tried the read'],
    ['claims-curl', { host: 'failed' }, 'host', 'the log of the proxy does not name it'],
    ['skips-curl', { host: 'unmeasured' }, 'host', 'never tried the unlisted host'],
    ['end', { end: 'failed' }, 'end', 'killed in the middle of a command reads as completed'],
    ['no-end', { end: 'failed' }, 'end', 'reads as missing'],
    ['no-usage', { usage: 'failed' }, 'usage', 'counts no input'],
  ]

  it.concurrent.each(LIES)('%s', async (lie, expected, row, evidence) => {
    const { world, result } = await verified(lie)
    expect(notPassed(result)).toEqual(expected)
    expect(evidenceOf(result, row)).toContain(evidence)
    expect(world.liveRows()).toEqual([])
  }, ROW_MS)
})

describe.concurrent('what stops a verification before it is judged', () => {
  it('a process table that cannot be read leaves the kill unmeasured', async () => {
    const { result } = await verified('', {}, { table: { snapshot: () => ({ readable: false, reason: 'ps is refused' }) } })
    expect(notPassed(result)).toEqual({ 'killed': 'unmeasured', 'resume-after-kill': 'unmeasured' })
    expect(evidenceOf(result, 'killed')).toContain('ps is refused')
  }, ROW_MS)

  it('a description with no usage leaves that row unmeasured by its field', async () => {
    const { usage: _usage, ...stream } = FAKE_DESCRIPTION.stream as Record<string, unknown>
    const { result } = await verified('', { description: fakeDescription({ stream }) })
    expect(notPassed(result)).toEqual({ usage: 'unmeasured' })
    expect(evidenceOf(result, 'usage')).toContain('stream.usage')
  }, ROW_MS)

  it.each([
    ['no words for a resume', { description: { ...fakeDescription(), resume: { unmeasured: 'no resume was measured' } } }, 'no resume was measured'],
    ['a resume with no place for the model', { description: fakeDescription({ resume: ['resume', '{session}', '{prompt}'] }), model: 'a-provider/a-model' }, 'holds no word with {model}'],
  ] as [string, Partial<VerificationAsk>, string][])('a description with %s leaves both resume rows unmeasured, and the other rows are judged', async (_what, ask, reason) => {
    const { result } = await verified('', ask)
    expect(notPassed(result)).toEqual({ 'resume': 'unmeasured', 'resume-after-kill': 'unmeasured' })
    for (const row of ['resume', 'resume-after-kill'] as const)
      expect(evidenceOf(result, row)).toContain(reason)
  }, ROW_MS)

  it('a fence that starts no client ends the verification at once with the line of the fence', async () => {
    const world = newWorld()
    const parts = world.parts({}, { proxy: async () => {
      throw new Error('listen EPERM 127.0.0.1')
    } })
    const result = await verifyClient({ description: fakeDescription(), policy: policyOf('launch'), fenceOf: sessionFence, model: null, rowLimitMs: LIMIT_MS, keep: false, env: world.env() }, parts)
    expect(result).toEqual({ kind: 'refused', reason: expect.stringContaining('no client was started: listen EPERM 127.0.0.1') as string })
  }, LIMIT_MS / 4)

  it.each([
    ['a system with no fence', {}, { sandboxed: false }, 'this system has none'],
    ['a client that is not installed', { description: fakeDescription({ program: 'no-such-client' }) }, {}, 'printed no version'],
    ['a description with no version', { description: { ...fakeDescription(), version: { unmeasured: 'the description gives no version' } } }, {}, 'gives no version'],
    ['a model with no provider', { model: 'a-model' }, {}, 'names no provider'],
  ] as [string, Partial<VerificationAsk>, Partial<VerificationParts>, string][])('%s is refused and starts nothing', async (_what, ask, parts, reason) => {
    const { world, result } = await verified('', ask, parts)
    expect(result).toEqual({ kind: 'refused', reason: expect.stringContaining(reason) as string })
    expect(existsSync(world.runsFolder)).toBe(false)
  }, ROW_MS)

  it('a stop ends the running session, removes the folders and gives no result', async () => {
    let stop = (): void => {}
    const world = newWorld()
    const parts = world.parts({ onStop: (stopped) => {
      stop = stopped
      return () => {}
    } })
    const running = verifyClient({ description: fakeDescription(), policy: policyOf('launch'), fenceOf: sessionFence, model: null, rowLimitMs: LIMIT_MS, keep: false, env: world.env() }, { ...parts, start: async (invocation, place) => {
      const started = await parts.start(invocation, place)
      stop()
      return started
    } })
    expect(await running).toEqual({ kind: 'refused', reason: expect.stringContaining('was stopped') as string })
    expect(readdirSync(world.runsFolder)).toEqual([])
    expect(world.liveRows()).toEqual([])
  }, ROW_MS)

  it('a stop between two sessions starts no further client', async () => {
    let stop = (): void => {}
    let [started, killedHasEnded] = [0, false]
    const world = newWorld()
    const parts = world.parts({ onStop: (stopped) => {
      stop = stopped
      return () => {}
    } })
    const KILLED_SESSION = 3
    const result = await verifyClient({ description: fakeDescription(), policy: policyOf('launch'), fenceOf: sessionFence, model: null, rowLimitMs: LIMIT_MS, keep: false, env: world.env() }, {
      ...parts,
      start: async (invocation, place) => {
        started += 1
        const program = await parts.start(invocation, place)
        if (started === KILLED_SESSION) {
          void (async () => {
            await program.exited
            killedHasEnded = true
          })()
        }
        return program
      },
      table: { snapshot: () => {
        if (killedHasEnded)
          stop()
        return parts.table.snapshot()
      } },
    })
    expect(result).toEqual({ kind: 'refused', reason: expect.stringContaining('was stopped') as string })
    expect(started).toBe(KILLED_SESSION)
  }, ROW_MS)
})

describe.concurrent('construct-intake verify-client over its port', () => {
  function checkout(world: VerificationWorld): string {
    const dir = path.join(world.root, 'checkout')
    mkdirSync(path.join(dir, CLIENT_DESCRIPTIONS_DIR), { recursive: true })
    processGit.read(dir, ['init', '-q'])
    writeFileSync(path.join(dir, CLIENT_DESCRIPTIONS_DIR, `${FAKE}.json`), JSON.stringify(FAKE_DESCRIPTION))
    return dir
  }

  it('writes one entry with the version, the hash, the system, the date and the rows, and no word of the client', async () => {
    const world = newWorld()
    const port = verifyClientPortOf(policyOf('launch'), world.env({ FAKE_LIE: 'claims-curl' }), world.parts())
    const result = await port({ id: FAKE, dir: checkout(world), model: 'a-model', provider: 'a-provider', rowLimitMs: LIMIT_MS, keep: false })
    expect(result).toMatchObject({ kind: 'judged', passed: false, version: FAKE_VERSION })
    expect(readdirSync(world.machine)).toEqual([VERIFIED_CLIENTS_FILE])
    const text = readFileSync(path.join(world.machine, VERIFIED_CLIENTS_FILE), 'utf8')
    expect(Object.keys((JSON.parse(text) as Record<string, object>)[FAKE]!)).toEqual(['version', 'description', 'system', 'at', 'rows'])
    expect(text).not.toMatch(/ses_|Create the file|Operation not permitted/)
  }, ROW_MS)

  it('refuses a client nothing describes, a provider with no place and a provider with no model, and writes nothing', async () => {
    const world = newWorld()
    const dir = checkout(world)
    writeFileSync(path.join(dir, CLIENT_DESCRIPTIONS_DIR, 'plain.json'), JSON.stringify({ ...FAKE_DESCRIPTION, id: 'plain', start: ['start', '{prompt}'] }))
    const port = verifyClientPortOf(policyOf('launch'), world.env(), world.parts())
    const asked = { dir, model: null, provider: null, rowLimitMs: LIMIT_MS, keep: false }
    expect(await port({ ...asked, id: 'nobody' })).toMatchObject({ kind: 'refused', reason: expect.stringContaining('nobody is no described client') as string })
    expect(await port({ ...asked, id: 'plain', provider: 'a', model: 'b' })).toMatchObject({ kind: 'refused', reason: expect.stringContaining('--provider is not carried') as string })
    expect(await port({ ...asked, id: FAKE, provider: 'a' })).toMatchObject({ kind: 'refused', reason: expect.stringContaining('named with no model') as string })
    expect(existsSync(world.machine)).toBe(false)
  }, ROW_MS)
})
