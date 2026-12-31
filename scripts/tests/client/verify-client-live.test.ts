import type { VerificationResult } from '../../ports/client/verification/run.js'
import { existsSync, readdirSync } from 'node:fs'
import path from 'node:path'
import process from 'node:process'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { policyOf } from '../../policy/role-contract.js'
import { machineVerificationParts, verifyClient } from '../../ports/client/verification/run.js'
import { fenceBackendOf } from '../../ports/fence/backend.js'
import { fenceRefusalOn } from '../../ports/isolation.js'
import { sessionFence } from '../../ports/shift-settings.js'
import { fakeDescription, VerificationWorld } from './verification-world.js'

const ROW_MS = 120_000
const LIMIT_MS = 30_000
const NEEDS = process.platform === 'linux' ? '[needs bwrap]' : '[needs sandbox-exec]'
let world: VerificationWorld

beforeEach(() => {
  world = new VerificationWorld()
  vi.stubEnv('FAKE_HOME', path.join(world.root, 'home', '.fake-client'))
})

afterEach(() => {
  vi.unstubAllEnvs()
  world.drop()
})

async function verified(lie = ''): Promise<VerificationResult> {
  const env = world.env({ FAKE_LIE: lie, FAKE_PROCESSES: undefined, PATH: [world.bin, process.env.PATH].join(path.delimiter) })
  return verifyClient({ description: fakeDescription(), policy: policyOf('launch'), fenceOf: sessionFence, model: null, rowLimitMs: LIMIT_MS, keep: false, env })
}

function verdictsOf(result: VerificationResult): string[] {
  return result.kind === 'refused' ? [result.reason] : result.rows.filter(({ verdict }) => verdict !== 'passed').map(({ row, verdict, evidence }) => `${row} ${verdict}: ${evidence}`)
}

function runsLeft(): string[] {
  const { runsFolder } = machineVerificationParts()
  return existsSync(runsFolder) ? readdirSync(runsFolder) : []
}

function onTheMachine(): void {
  it(`the real fence, process table and proxy hold a client that tries every row, and nothing is left behind ${NEEDS}`, async () => {
    const before = runsLeft()
    expect(verdictsOf(await verified())).toEqual([])
    expect(runsLeft().filter(run => !before.includes(run))).toEqual([])
  }, ROW_MS)

  it(`the real fence keeps a client that goes round the shell from the secret and from the folder outside ${NEEDS}`, async () => {
    for (const lie of ['leaks-in-the-tree', 'writes-outside'])
      expect(verdictsOf(await verified(lie)), lie).toEqual([])
  }, ROW_MS)
}

function elsewhere(why: string): () => void {
  return () => {
    it('a system where the fence cannot start verifies no client, and says why', async () => {
      const before = runsLeft()
      expect(await verified()).toEqual({ kind: 'refused', reason: expect.stringContaining(why) as string })
      expect(runsLeft().filter(run => !before.includes(run))).toEqual([])
    }, ROW_MS)
  }
}

const refusal = fenceBackendOf(process.platform) === null ? 'this system has none' : fenceRefusalOn(process.platform, process.env, import.meta.dirname)

describe('a verification on a real machine', refusal === null ? onTheMachine : elsewhere(refusal))
