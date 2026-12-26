import { mkdirSync, mkdtempSync, realpathSync, symlinkSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { repositoryFilesAt } from '../src/detect/repository-files.js'

const MODIFIED = new Date('2026-01-01T00:00:00Z')

function directoryWith(files: Record<string, string>): string {
  const root = realpathSync(mkdtempSync(path.join(tmpdir(), 'repository-files-')))
  for (const [file, body] of Object.entries(files)) {
    mkdirSync(path.dirname(path.join(root, file)), { recursive: true })
    writeFileSync(path.join(root, file), body)
  }
  return root
}

describe('the repository reader answers for one file', () => {
  it('gives the presence, the text and the time of a file that is there', () => {
    const root = directoryWith({ 'src/a.ts': 'export const a = 1\n' })
    utimesSync(path.join(root, 'src/a.ts'), MODIFIED, MODIFIED)
    const files = repositoryFilesAt(root)
    expect(files.exists('src/a.ts')).toBe(true)
    expect(files.text('src/a.ts')).toBe('export const a = 1\n')
    expect(files.textInsideRoot('src/a.ts')).toBe('export const a = 1\n')
    expect(files.modifiedAt('src/a.ts')).toBe(MODIFIED.getTime())
  })

  it('gives false and nulls for a file that is not there', () => {
    const files = repositoryFilesAt(directoryWith({}))
    expect(files.exists('gone.ts')).toBe(false)
    expect(files.text('gone.ts')).toBeNull()
    expect(files.textInsideRoot('gone.ts')).toBeNull()
    expect(files.modifiedAt('gone.ts')).toBeNull()
  })

  it('gives a null text for a directory, which is there and cannot be read', () => {
    const files = repositoryFilesAt(directoryWith({ 'src/a.ts': '' }))
    expect(files.exists('src')).toBe(true)
    expect(files.text('src')).toBeNull()
  })
})

describe('the repository reader lists the files', () => {
  it('names every file by its path from the root, without .git and node_modules at any depth', () => {
    const root = directoryWith({
      'a.ts': '',
      'src/deep/b.ts': '',
      '.git/HEAD': '',
      'node_modules/dep/index.js': '',
      'packages/one/node_modules/dep/index.js': '',
      'packages/one/c.ts': '',
    })
    expect(repositoryFilesAt(root).list().sort()).toEqual(['a.ts', 'packages/one/c.ts', 'src/deep/b.ts'])
  })
})

describe('the text inside the root never leaves the repository', () => {
  it('refuses a link to a file outside', () => {
    const outside = directoryWith({ 'secret.ts': 'secret' })
    const root = directoryWith({})
    symlinkSync(path.join(outside, 'secret.ts'), path.join(root, 'link.ts'))
    expect(repositoryFilesAt(root).textInsideRoot('link.ts')).toBeNull()
  })

  it('refuses a regular file reached through a linked directory or a parent path', () => {
    const outside = directoryWith({ 'secret.ts': 'secret' })
    const root = directoryWith({})
    symlinkSync(outside, path.join(root, 'src'))
    const files = repositoryFilesAt(root)
    expect(files.textInsideRoot('src/secret.ts')).toBeNull()
    expect(files.textInsideRoot(`../${path.basename(outside)}/secret.ts`)).toBeNull()
  })

  it('refuses a file of a sibling whose name starts with the name of the root', () => {
    const parent = directoryWith({ 'repo/a.ts': 'a', 'repo-other/b.ts': 'b' })
    expect(repositoryFilesAt(path.join(parent, 'repo')).textInsideRoot('../repo-other/b.ts')).toBeNull()
  })

  it('reads a regular file when the root itself is given through a link', () => {
    const root = directoryWith({ 'a.ts': 'a' })
    const link = path.join(directoryWith({}), 'link')
    symlinkSync(root, link)
    const files = repositoryFilesAt(link)
    expect(files.root).toEqual({ given: link, real: root })
    expect(files.textInsideRoot('a.ts')).toBe('a')
  })
})

describe('the spellings of a root that is not there', () => {
  it('repeats the given spelling as the real one', () => {
    const missing = path.join(directoryWith({}), 'missing')
    expect(repositoryFilesAt(missing).root).toEqual({ given: missing, real: missing })
  })
})
