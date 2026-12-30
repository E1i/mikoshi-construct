import type { ProcessRow } from '../../../ports/process-table.js'
import type { ProcessMark } from '../../../ports/process/contract.js'
import { spawn } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, realpathSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import process from 'node:process'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { InMemoryProcessTable } from '../../../ports/process-table.js'
import { endStarted, followTree, systemPrograms, thisSystem } from '../../../ports/process/index.js'
import { posixProcesses } from '../../../ports/process/posix.js'
import { waitFor } from '../../wait-for.js'

const ARRIVAL_MS = 25_000
const ROW_MS = 60_000
const LONG_WAIT = `setInterval(() => {}, 1000)`
const WRITES_ITS_PID = `require('node:fs').writeFileSync(process.argv[1], String(process.pid)); ${LONG_WAIT}`
const STARTS_A_SESSION = `require('node:child_process').spawn(process.execPath, ['-e', ${JSON.stringify(WRITES_ITS_PID)}, process.argv[1]], { detached: true, stdio: 'ignore' })`

const roots: string[] = []
const pids: number[] = []

afterEach(() => {
  vi.restoreAllMocks()
  for (const pid of pids.splice(0)) {
    try {
      process.kill(pid, 'SIGKILL')
    }
    catch {}
  }
  for (const root of roots.splice(0))
    rmSync(root, { recursive: true, force: true })
})

function runs(pid: number): boolean {
  try {
    process.kill(pid, 0)
    return true
  }
  catch {
    return false
  }
}

function scratch(): string {
  const root = realpathSync(mkdtempSync(path.join(tmpdir(), 'process-port-')))
  roots.push(root)
  return root
}

async function pidIn(file: string): Promise<number> {
  await waitFor(() => existsSync(file) && readFileSync(file, 'utf8') !== '', () => `a pid in ${file}`, ARRIVAL_MS)
  const pid = Number(readFileSync(file, 'utf8'))
  pids.push(pid)
  return pid
}

async function gone(pid: number): Promise<void> {
  await waitFor(() => !runs(pid), () => `process ${pid} to be gone`, ARRIVAL_MS)
}

interface Family { leader: number, child: number, root: string }

async function familyWithAChildOfItsOwnSession(then: string): Promise<Family> {
  const root = scratch()
  const file = path.join(root, 'child')
  const leader = spawn(process.execPath, ['-e', `${STARTS_A_SESSION}; ${then}`, file], { cwd: root, detached: true, stdio: 'ignore' })
  pids.push(leader.pid!)
  return { leader: leader.pid!, child: await pidIn(file), root }
}

async function stranger(): Promise<number> {
  const file = path.join(scratch(), 'stranger')
  spawn(process.execPath, ['-e', WRITES_ITS_PID, file], { detached: true, stdio: 'ignore' })
  return pidIn(file)
}

async function markOf(pid: number): Promise<ProcessMark> {
  const state = thisSystem.stateOf(pid)
  if (state.kind !== 'running')
    throw new Error(`process ${pid} is ${state.kind}`)
  return state.mark
}

describe('ending real processes by a table that is given', () => {
  const STARTED = new Date().toString()
  const row = (pid: number, ppid: number): ProcessRow => ({ pid, ppid, pgid: pid, started: STARTED, command: 'node' })

  it('the child of its own session ends with its leader, and a process outside the tree stays', async () => {
    const outside = await stranger()
    const { leader, child } = await familyWithAChildOfItsOwnSession(LONG_WAIT)
    const system = posixProcesses({ platform: thisSystem.platform, sandboxProgram: null, workingFolder: thisSystem.workingFolder, keepAlive: thisSystem.keepAlive, table: new InMemoryProcessTable({ rows: [row(leader, process.pid), row(child, leader), row(outside, 1)] }) })
    system.signalGroup(leader, 'SIGCONT')
    expect(system.endTree(leader, 'SIGKILL')).toMatchObject({ kind: 'ended', refused: [] })
    await gone(leader)
    await gone(child)
    expect(runs(outside)).toBe(true)
  }, ROW_MS)
})

describe('ending what a process started, on the system this test runs on [needs ps]', () => {
  beforeEach(() => {
    expect(thisSystem.stateOf(process.pid)).toMatchObject({ kind: 'running' })
  })

  it('a kill of the process group leaves the child of its own session, the end of the whole tree leaves none', async () => {
    const byTheGroup = await familyWithAChildOfItsOwnSession(LONG_WAIT)
    thisSystem.signalGroup(byTheGroup.leader, 'SIGKILL')
    await gone(byTheGroup.leader)
    expect(runs(byTheGroup.child)).toBe(true)

    const outside = await stranger()
    const byTheTree = await familyWithAChildOfItsOwnSession(LONG_WAIT)
    expect(endStarted(byTheTree.leader).kind).toBe('ended')
    await gone(byTheTree.leader)
    await gone(byTheTree.child)
    expect(runs(outside)).toBe(true)
  }, ROW_MS)

  it('a request to stop reaches the child of its own session too', async () => {
    const { leader, child } = await familyWithAChildOfItsOwnSession(LONG_WAIT)
    expect(endStarted(leader, 'SIGTERM').kind).toBe('ended')
    await gone(leader)
    await gone(child)
  }, ROW_MS)

  it('a program started through the port ends its whole tree by its own handle, and a later end reaches a child the first one missed', async () => {
    const file = path.join(scratch(), 'child')
    const deaf = `process.on('SIGTERM', () => {}); ${WRITES_ITS_PID}`
    const program = systemPrograms.start(process.execPath, ['-e', `require('node:child_process').spawn(process.execPath, ['-e', ${JSON.stringify(deaf)}, process.argv[1]], { detached: true, stdio: 'ignore' }); ${LONG_WAIT}`, file], { detached: true })
    pids.push(program.pid!)
    const child = await pidIn(file)
    program.end!('SIGTERM')
    await program.exited
    expect(runs(child)).toBe(true)
    program.end!('SIGKILL')
    await gone(child)
  }, ROW_MS)

  it('a child of its own session is still known after its leader ended by itself', async () => {
    const { leader, child } = await familyWithAChildOfItsOwnSession(`setTimeout(() => process.exit(0), 3000)`)
    const followed = followTree(leader, 50)
    await gone(leader)
    followed.stop()
    expect(runs(child)).toBe(true)
    endStarted(leader, 'SIGKILL', { marks: followed.marks() })
    await gone(child)
  }, ROW_MS)

  it('a pid that a later process took again is not hit', async () => {
    const taken = await stranger()
    const { started } = await markOf(taken)
    const earlier = new Date(Date.parse(started) - 60_000).toISOString()
    expect(endStarted(taken, 'SIGKILL', { marks: [{ pid: taken, started: earlier }] })).toEqual({ kind: 'gone' })
    expect(runs(taken)).toBe(true)
    expect(thisSystem.stateOf(taken, earlier)).toEqual({ kind: 'gone' })
    expect(thisSystem.stateOf(taken, started)).toEqual({ kind: 'running', mark: { pid: taken, started } })
  }, ROW_MS)

  it.skipIf(thisSystem.workingFolder(process.pid).kind === 'unread')('the working folder of a process is the one it was started in', async () => {
    const { leader, root } = await familyWithAChildOfItsOwnSession(LONG_WAIT)
    expect(thisSystem.workingFolder(leader)).toEqual({ kind: 'folder', folder: root })
  }, ROW_MS)
})
