import type { ProgramAnswer } from '../../../ports/child-process.js'
import type { Isolation, IsolationFacts } from '../../../ports/isolation.js'
import { chmodSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { InMemoryPrograms } from '../../../ports/child-process.js'
import { FENCE_MECHANISM, fenceRefusalOn, runtimeIsolation } from '../../../ports/isolation.js'

const LINUX_FACTS: IsolationFacts = { managed: null, flag: null, local: null, project: null, user: null, platform: 'linux', sandboxExec: false, bwrap: false, socat: false, command: [] }

let root = ''
let bin = ''

beforeEach(() => {
  root = realpathSync.native(mkdtempSync(path.join(tmpdir(), 'linux-isolation-')))
  bin = path.join(root, 'bin')
  mkdirSync(bin)
  writeFileSync(path.join(bin, 'bwrap'), '')
  chmodSync(path.join(bin, 'bwrap'), 0o755)
})

afterEach(() => rmSync(root, { recursive: true, force: true }))

function readWith(answer: ProgramAnswer, { cwd = path.join(root, 'tree'), PATH = bin } = {}): { reading: Isolation, runs: number } {
  const programs = new InMemoryPrograms(() => answer)
  const reading = runtimeIsolation({ ...LINUX_FACTS, fenceRefusal: fenceRefusalOn('linux', { PATH }, cwd, programs) }, 'fence')
  return { reading, runs: programs.calls.length }
}

describe('the reading of our fence on Linux', () => {
  it('is partial after one rehearsal that passed, and says that localhost is its own', () => {
    expect(readWith({})).toEqual({ reading: { level: 'partial', mechanism: FENCE_MECHANISM, gaps: [expect.stringContaining('no write confinement of its own'), expect.stringContaining('a localhost of its own')] }, runs: 1 })
  })

  it('is none with the reason of the starter when the rehearsal fails, bubblewrap is missing or lies in the tree', () => {
    expect(readWith({ exitCode: 1, errors: 'bwrap: No permissions to create new namespace' }).reading).toEqual({ level: 'none', why: expect.stringContaining('No permissions to create new namespace') })
    expect(readWith({}, { PATH: '' })).toEqual({ reading: { level: 'none', why: expect.stringContaining('install the package bubblewrap') }, runs: 0 })
    expect(readWith({}, { cwd: root })).toEqual({ reading: { level: 'none', why: expect.stringContaining('install the package bubblewrap') }, runs: 0 })
  })

  it('is none while nobody rehearsed it', () => {
    expect(runtimeIsolation(LINUX_FACTS, 'fence')).toEqual({ level: 'none', why: expect.stringContaining('not rehearsed') })
  })

  it('a client that confines itself is read by its own backend and rehearses nothing', () => {
    expect(runtimeIsolation({ ...LINUX_FACTS, user: { sandbox: { enabled: true, allowUnsandboxedCommands: false } }, bwrap: true, socat: true, fenceRefusal: 'refused' })).toEqual({ level: 'full', mechanism: 'claude-code-sandbox', gaps: [] })
  })
})
