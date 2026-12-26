import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { decisionsDisk, lockFileOf, takeFileLock } from '../../ports/decisions-disk.js'

let root: string
let file: string

beforeEach(() => {
  root = mkdtempSync(path.join(tmpdir(), 'decisions-disk-'))
  file = path.join(root, 'owner-decisions.md')
})

afterEach(() => rmSync(root, { recursive: true, force: true }))

function released(lock: ReturnType<typeof takeFileLock>): void {
  if (typeof lock === 'string')
    throw new Error(lock)
  lock()
}

function refusalOf(lock: string, holder: string): string {
  return `${lock} is held by ${holder}; nothing written. Run decisions:add again; if no decisions:add is running, remove ${lock} first`
}

describe('the disk of the decisions file', () => {
  it('writes, reads and removes a file', () => {
    expect(decisionsDisk.exists(file)).toBe(false)
    decisionsDisk.write(file, '- D-1 · один\n')
    expect(decisionsDisk.exists(file)).toBe(true)
    expect(decisionsDisk.read(file)).toBe('- D-1 · один\n')
    decisionsDisk.remove(file)
    expect(existsSync(file)).toBe(false)
  })

  it('takes the lock beside the file under its own process and gives it back', () => {
    const release = decisionsDisk.lock(file)
    expect(readFileSync(lockFileOf(file), 'utf8')).toBe(String(process.pid))
    released(release)
    expect(existsSync(lockFileOf(file))).toBe(false)
    released(decisionsDisk.lock(file))
  })

  it('is locked by one holder at a time, and the refusal names the holder and the way out', () => {
    const lock = lockFileOf(file)
    const release = takeFileLock(lock)
    expect(takeFileLock(lock, 2, 0)).toBe(refusalOf(lock, `process ${process.pid}`))
    released(release)
    released(takeFileLock(lock, 1, 0))
  })

  it('a stale lock with no process in it is refused and left as it was', () => {
    const lock = lockFileOf(file)
    writeFileSync(lock, '')
    expect(takeFileLock(lock, 1, 0)).toBe(refusalOf(lock, 'another decisions:add'))
    expect(readFileSync(lock, 'utf8')).toBe('')
  })

  it('waits between its attempts and not after the last one', () => {
    const lock = lockFileOf(file)
    writeFileSync(lock, '')
    const started = performance.now()
    takeFileLock(lock, 3, 40)
    expect(performance.now() - started).toBeGreaterThanOrEqual(75)
    const alone = performance.now()
    takeFileLock(lock, 1, 60_000)
    expect(performance.now() - alone).toBeLessThan(30_000)
  })

  it('a lock that cannot be made for another reason than a holder is thrown', () => {
    expect(() => takeFileLock(path.join(root, 'nowhere', 'x.lock'), 1, 0)).toThrow('ENOENT')
  })
})
