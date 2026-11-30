import type { GitRunner } from '../../../ports/git.js'
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import { liveMergeRun } from '../../../nodes/merge/merge-worker.js'
import { NEW_BUS_TEST_FILES_FLAG, newBusTestFilesAt, RATCHET_SCRIPT } from '../../../nodes/merge/new-bus-test-files.js'

const ROOT = path.resolve(import.meta.dirname, '../../../..')
const MERGE_COMMIT = 'a'.repeat(40)
const roots: string[] = []

afterAll(() => {
  for (const root of roots)
    rmSync(root, { recursive: true, force: true })
})

function repoWith(ratchet: string | null): string {
  const root = mkdtempSync(path.join(tmpdir(), 'new-bus-test-files-'))
  roots.push(root)
  symlinkSync(path.join(ROOT, 'node_modules'), path.join(root, 'node_modules'))
  if (ratchet !== null) {
    mkdirSync(path.dirname(path.join(root, RATCHET_SCRIPT)), { recursive: true })
    writeFileSync(path.join(root, RATCHET_SCRIPT), ratchet)
  }
  return root
}

function fetches(): { git: GitRunner, asked: string[][] } {
  const asked: string[][] = []
  return { asked, git: { readOrNull: (_tree: string, args: readonly string[]) => {
    asked.push([...args])
    return null
  } } as unknown as GitRunner }
}

describe('the merge measures the new bus-reaching test files of the merge commit through the ratchet script', () => {
  it('passes the merge commit to the ratchet script after fetching main, and returns the files it prints', () => {
    const printsItsArguments = 'process.stdout.write(JSON.stringify(process.argv.slice(2)))\n'
    const { git, asked } = fetches()
    expect(newBusTestFilesAt(MERGE_COMMIT, repoWith(printsItsArguments), git)).toEqual([NEW_BUS_TEST_FILES_FLAG, MERGE_COMMIT])
    expect(asked).toEqual([['fetch', 'origin', 'main']])
  })

  it('a repository with no ratchet script has no gate:bus row to raise and measures nothing', () => {
    const { git, asked } = fetches()
    expect(newBusTestFilesAt(MERGE_COMMIT, repoWith(null), git)).toEqual([])
    expect(asked).toEqual([])
  })

  it('a ratchet script that fails, or prints anything but a list of paths, is no measure', () => {
    expect(newBusTestFilesAt(MERGE_COMMIT, repoWith('process.exit(1)\n'), fetches().git)).toBeNull()
    expect(newBusTestFilesAt(MERGE_COMMIT, repoWith('process.stdout.write(JSON.stringify({ n: 1 }))\n'), fetches().git)).toBeNull()
  })

  it('the live merge worker measures the merge commit in its own repository through the ratchet script', () => {
    const repo = repoWith('process.stdout.write(JSON.stringify(process.argv.slice(2)))\n')
    const measure = liveMergeRun(repo, path.join(repo, 'bus.db')).newBusTestFiles
    expect(measure).toBeTypeOf('function')
    expect(measure!(MERGE_COMMIT)).toEqual([NEW_BUS_TEST_FILES_FLAG, MERGE_COMMIT])
  })
})
