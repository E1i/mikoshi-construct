import { Buffer } from 'node:buffer'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { failureOf } from '../../ports/prepare-tree.js'

const ROOT = path.resolve(import.meta.dirname, '../../..')
const FORMER_COPIES = ['scripts/nodes/close/close-executor.ts', 'scripts/nodes/review/review-trees.ts']

function failed(message: string, stderr: unknown): Error {
  return Object.assign(new Error(message), { stderr })
}

describe('failureOf has one home in ports', () => {
  it('failureOf prefers stderr over the message', () => {
    expect(failureOf(failed('Command failed: git push', 'fatal: no upstream\n'))).toBe('fatal: no upstream')
  })

  it('reads a Buffer stderr as text', () => {
    expect(failureOf(failed('Command failed', Buffer.from('  denied  ')))).toBe('denied')
  })

  it('falls back to the message when stderr is blank or missing', () => {
    expect(failureOf(failed('the message', '  \n'))).toBe('the message')
    expect(failureOf(new Error('only a message'))).toBe('only a message')
  })

  it('stringifies a thrown value that is not an Error', () => {
    expect(failureOf('plain string')).toBe('plain string')
  })

  it.each(FORMER_COPIES)('%s declares no failureOf of its own', (file) => {
    expect(readFileSync(path.join(ROOT, file), 'utf8')).not.toMatch(/function failureOf\(/)
  })
})
