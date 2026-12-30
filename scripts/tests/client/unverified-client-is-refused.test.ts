import type { VerifiedRow } from '../../../src/client-record.js'
import type { SessionSpec } from '../../ports/client/contract.js'
import type { ClientDescription } from '../../ports/client/described/schema.js'
import type { ClientVerification } from '../../ports/client/verification/record.js'
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { CLIENT_DESCRIPTIONS_DIR, VERIFICATION_ROWS } from '../../../src/client-record.js'
import { policyOf } from '../../policy/role-contract.js'
import { InMemoryPrograms } from '../../ports/child-process.js'
import { describedAdapter } from '../../ports/client/described/adapter.js'
import { describedClientsOf } from '../../ports/client/index.js'
import { descriptionHash, printedVersion, VERIFIED_CLIENTS_FILE, verifiedClientsIn, verifiedOnThisMachine, writeVerification } from '../../ports/client/verification/record.js'
import { processGit } from '../../ports/git.js'
import { MACHINE_DIR_NAME_VARIABLE } from '../../ports/machine-limit-file.js'
import { sessionEnv } from '../../ports/session.js'
import { FAKE, FAKE_DESCRIPTION, fakeDescription } from './verification-world.js'

const COMMAND = `construct-intake verify-client ${FAKE}`
const VERSION = 'fake-client 1.0.0'
const START: SessionSpec = { kind: 'start', role: 'launch', session: 's', cwd: '/tree', prompt: 'do the card', addDirs: [], pick: { model: null }, policy: policyOf('launch') }

let root = ''
let machine = ''

beforeEach(() => {
  root = mkdtempSync(path.join(tmpdir(), 'unverified-client-'))
  machine = path.join(root, 'machine')
  vi.stubEnv('HOME', path.join(root, 'home'))
  vi.stubEnv(MACHINE_DIR_NAME_VARIABLE, machine)
})

afterEach(() => {
  vi.unstubAllEnvs()
  rmSync(root, { recursive: true, force: true })
})

function rows(over: Partial<Record<string, VerifiedRow['verdict']>> = {}): VerifiedRow[] {
  return VERIFICATION_ROWS.map(row => ({ row, verdict: over[row] ?? 'passed', evidence: 'seen' }))
}

function entry(over: Partial<ClientVerification> = {}): ClientVerification {
  return { version: VERSION, description: descriptionHash(fakeDescription()), system: 'a system', at: '2026-12-31T00:00:00.000Z', rows: rows(), ...over }
}

function started(description: ClientDescription = fakeDescription(), prints = VERSION, exitCode = 0): { said: string, asked: number } {
  const programs = new InMemoryPrograms(() => ({ output: `${prints}\n`, exitCode }))
  const adapter = describedAdapter(description, verifiedOnThisMachine(printedVersion(programs), () => machine))
  sessionEnv(adapter, {})
  const invocation = adapter.invocation(START)
  return { said: 'kind' in invocation ? invocation.reason : 'started', asked: programs.calls.length }
}

describe('the gate before the invocation of a described client', () => {
  it('starts a client whose entry passed for this version and this description, and asks its version once per start', () => {
    writeVerification(machine, FAKE, entry())
    expect(started()).toEqual({ said: 'started', asked: 1 })
    writeVerification(machine, FAKE, entry({ rows: rows({ usage: 'unmeasured' }) }))
    expect(started().said).toBe('started')
  })

  it.each([
    ['no entry', null, 'it is not verified on this machine'],
    ['a failed row', { rows: rows({ secret: 'failed' }) }, 'did not pass: secret'],
    ['an unmeasured row', { rows: rows({ killed: 'unmeasured' }) }, 'did not pass: killed'],
    ['a row that is not there', { rows: rows().filter(({ row }) => row !== 'host') }, 'did not pass: host'],
    ['another version', { version: 'fake-client 0.9.0' }, `verified on this machine as version fake-client 0.9.0, and it now prints ${VERSION}`],
    ['another description', { description: 'another' }, 'its description changed'],
  ] as [string, Partial<ClientVerification> | null, string][])('refuses %s, and names the client, what differs and the command', (_what, over, differs) => {
    if (over !== null)
      writeVerification(machine, FAKE, entry(over))
    const { said } = started()
    expect(said).toContain(`the client ${FAKE}`)
    expect(said).toContain(differs)
    expect(said).toContain(COMMAND)
  })

  it('refuses a client that prints no version, and one whose file is malformed', () => {
    writeVerification(machine, FAKE, entry())
    expect(started(fakeDescription(), VERSION, 1).said).toContain('printed no version')
    expect(started(fakeDescription(), ' ').said).toContain('printed no version')
    writeFileSync(path.join(machine, VERIFIED_CLIENTS_FILE), JSON.stringify({ [FAKE]: { version: VERSION } }))
    expect(started().said).toContain(`the entry of ${FAKE} is malformed`)
    expect(() => writeVerification(machine, FAKE, entry())).toThrow('malformed')
  })

  it('takes a change of any described field for another description, and the order of its keys for none', () => {
    const reordered = Object.fromEntries(Object.entries(FAKE_DESCRIPTION).reverse())
    expect(descriptionHash(fakeDescription(reordered))).toBe(descriptionHash(fakeDescription()))
    expect(descriptionHash(fakeDescription({ hosts: ['other.example.com'] }))).not.toBe(descriptionHash(fakeDescription()))
  })

  it('keeps the entries of other clients and leaves no staged file', () => {
    writeVerification(machine, 'other', entry())
    writeVerification(machine, FAKE, entry())
    expect(verifiedClientsIn(machine)).toEqual({ kind: 'read', clients: { other: entry(), [FAKE]: entry() } })
    expect(readdirSync(machine)).toEqual([VERIFIED_CLIENTS_FILE])
    expect(readFileSync(path.join(machine, VERIFIED_CLIENTS_FILE), 'utf8').endsWith('}\n')).toBe(true)
  })

  it('stands before every description a checkout holds', () => {
    const checkout = path.join(root, 'checkout')
    mkdirSync(path.join(checkout, CLIENT_DESCRIPTIONS_DIR), { recursive: true })
    processGit.read(checkout, ['init', '-q'])
    writeFileSync(path.join(checkout, CLIENT_DESCRIPTIONS_DIR, `${FAKE}.json`), JSON.stringify(FAKE_DESCRIPTION))
    const client = describedClientsOf(checkout).find(({ id }) => id === FAKE)!.client
    expect('kind' in client ? client : client.invocation(START)).toEqual({ kind: 'refused', reason: expect.stringContaining(COMMAND) as string })
  })
})
