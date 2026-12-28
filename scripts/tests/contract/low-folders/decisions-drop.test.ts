import { readFileSync } from 'node:fs'
import path from 'node:path'
import ts from 'typescript'
import { expect, it } from 'vitest'
import { repositoryRoot } from '../../../core/built-entry.js'

const REPO_ROOT = repositoryRoot(import.meta.dirname, '../../../..')
const DECISIONS_DROP = 'scripts/policy/decisions-drop.ts'
const OWNER_FOLDER = 'scripts/owner/'
const DECISIONS_IN_USE = 'scripts/policy/decisions-in-use.js'

function importedPaths(text: string): string[] {
  return ts.preProcessFile(text).importedFiles.map(({ fileName }) => path.posix.join(path.posix.dirname(DECISIONS_DROP), fileName))
}

function ownerImports(text: string): string[] {
  return importedPaths(text).filter(imported => imported.startsWith(OWNER_FOLDER))
}

it('the drop of a decision imports nothing of the owner folder', () => {
  const text = readFileSync(path.join(REPO_ROOT, DECISIONS_DROP), 'utf8')

  expect(importedPaths(text)).toContain(DECISIONS_IN_USE)
  expect(ownerImports(text)).toEqual([])
})

it.each([
  ['a type import', 'import type { Invoker } from \'../owner/channel.js\'', ['scripts/owner/channel.js']],
  ['a named import', 'import { REFUSED_EXIT } from \'../owner/say.js\'', ['scripts/owner/say.js']],
  ['a re-export', 'export { dropBeforeTheBus } from \'../owner/drop-door.js\'', ['scripts/owner/drop-door.js']],
  ['an import of the core', 'import { USAGE_EXIT } from \'../core/owner-commands.js\'', []],
])('%s is read', (_name, line, expected) => {
  expect(ownerImports(line)).toEqual(expected)
})
