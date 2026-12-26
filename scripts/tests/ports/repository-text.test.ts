import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { factoryText, textUnder } from '../../ports/repository-text.js'

const REPO_ROOT = path.resolve(import.meta.dirname, '../../..')

describe('the text of a repository file', () => {
  let root: string

  beforeEach(() => {
    root = mkdtempSync(path.join(tmpdir(), 'repository-text-'))
  })

  afterEach(() => {
    rmSync(root, { recursive: true, force: true })
  })

  it('is read under the given root, an empty file as an empty text', () => {
    mkdirSync(path.join(root, 'docs'))
    writeFileSync(path.join(root, 'docs', 'one.md'), 'первый\n')
    writeFileSync(path.join(root, 'empty.md'), '')
    expect(textUnder(root)('docs/one.md')).toBe('первый\n')
    expect(textUnder(root)('empty.md')).toBe('')
  })

  it('is null for a file that is not there, and is read once the file appears', () => {
    const read = textUnder(root)
    expect(read('late.md')).toBeNull()
    writeFileSync(path.join(root, 'late.md'), 'late')
    expect(read('late.md')).toBe('late')
  })

  it('throws for a path that is there and cannot be read as a file', () => {
    mkdirSync(path.join(root, 'docs'))
    expect(() => textUnder(root)('docs')).toThrow('EISDIR')
  })

  it('of the factory is read under the root of this repository', () => {
    expect(factoryText('package.json')).toBe(readFileSync(path.join(REPO_ROOT, 'package.json'), 'utf8'))
    expect(factoryText('no-such-file.md')).toBeNull()
  })
})
