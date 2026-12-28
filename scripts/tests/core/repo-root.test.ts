import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { builtFromFile, CHECKOUT_BUILD_DIR, repositoryRoot } from '../../core/layout/built-entry.js'

const made: string[] = []

function checkout(): string {
  const root = realpathSync(mkdtempSync(path.join(tmpdir(), 'repo-root-')))
  made.push(root)
  mkdirSync(path.join(root, 'scripts', 'contract'), { recursive: true })
  mkdirSync(path.join(root, CHECKOUT_BUILD_DIR, 'scripts', 'contract'), { recursive: true })
  return root
}

afterEach(() => {
  for (const root of made.splice(0))
    rmSync(root, { recursive: true, force: true })
})

describe('the repository root of a factory module', () => {
  it('is the checkout for a module run from its source', () => {
    const root = checkout()
    expect(repositoryRoot(path.join(root, 'scripts', 'contract'), '../..')).toBe(root)
  })

  it('is the checkout, not its build, for a module run from its dist twin in a built checkout', () => {
    const root = checkout()
    writeFileSync(builtFromFile(root), 'abc\n')
    expect(repositoryRoot(path.join(root, CHECKOUT_BUILD_DIR, 'scripts', 'contract'), '../..')).toBe(root)
    expect(repositoryRoot(path.join(root, CHECKOUT_BUILD_DIR, 'scripts', 'contract'), '..', '..')).toBe(root)
  })

  it('stays the build folder for the installed package, which carries no built-from stamp', () => {
    const root = checkout()
    const installed = path.join(root, CHECKOUT_BUILD_DIR)
    expect(repositoryRoot(path.join(installed, 'scripts', 'contract'), '../..')).toBe(installed)
  })

  it('is the same root for a module and its dist twin once the checkout is built', () => {
    const root = checkout()
    writeFileSync(builtFromFile(root), 'abc\n')
    const nested = ['scripts', 'contract', 'module-graph']
    expect(repositoryRoot(path.join(root, CHECKOUT_BUILD_DIR, ...nested), '../../..')).toBe(repositoryRoot(path.join(root, ...nested), '../../..'))
  })
})
