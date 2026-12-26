import { closeSync, existsSync, openSync, readFileSync, rmSync, unlinkSync, writeFileSync, writeSync } from 'node:fs'
import process from 'node:process'

export interface DecisionsDisk {
  exists: (file: string) => boolean
  read: (file: string) => string
  write: (file: string, text: string) => void
  remove: (file: string) => void
  lock: (file: string) => (() => void) | string
}

const LOCK_ATTEMPTS = 50
const LOCK_PAUSE_MS = 100

export function lockFileOf(file: string): string {
  return `${file}.lock`
}

function holderOf(lockFile: string): string {
  try {
    return readFileSync(lockFile, 'utf8').trim()
  }
  catch {
    return ''
  }
}

function pause(ms: number): void {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms)
}

function lockRefusal(lockFile: string): string {
  const holder = holderOf(lockFile)
  const named = /^[1-9]\d*$/.test(holder) ? `process ${holder}` : 'another decisions:add'
  return `${lockFile} is held by ${named}; nothing written. Run decisions:add again; if no decisions:add is running, remove ${lockFile} first`
}

export function takeFileLock(lockFile: string, attempts = LOCK_ATTEMPTS, pauseMs = LOCK_PAUSE_MS): (() => void) | string {
  for (let attempt = 0; attempt < attempts; attempt += 1) {
    try {
      const descriptor = openSync(lockFile, 'wx')
      writeSync(descriptor, String(process.pid))
      closeSync(descriptor)
      return () => rmSync(lockFile, { force: true })
    }
    catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST')
        throw error
      if (attempt + 1 < attempts)
        pause(pauseMs)
    }
  }
  return lockRefusal(lockFile)
}

export const decisionsDisk: DecisionsDisk = {
  exists: existsSync,
  read: file => readFileSync(file, 'utf8'),
  write: (file, text) => writeFileSync(file, text),
  remove: unlinkSync,
  lock: file => takeFileLock(lockFileOf(file)),
}
