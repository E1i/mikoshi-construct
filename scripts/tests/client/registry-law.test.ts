import { readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { isCodeFile, resolveSpecifier, specifiersIn } from '../../contract/module-graph/imports.js'
import { sourceFiles } from '../../contract/module-graph/ownership.js'

const REPO_ROOT = path.resolve(import.meta.dirname, '../../..')
const FACTORY = 'scripts/'
const CLAUDE = 'scripts/ports/client/claude/'
const ADAPTER = `${CLAUDE}adapter.ts`
const STAY_ON_CLAUDE = ['scripts/ladder/', 'scripts/window/', 'scripts/release/']
const MODULE_NAMED_BY_URL = /new URL\(\s*['"`]([^'"`]+)['"`]\s*,\s*import\.meta\.url\s*\)/g

interface Exception {
  path: string
  reason: string
}

const EXCEPTIONS: readonly Exception[] = [
  { path: 'scripts/ports/client/index.ts', reason: 'the registry: it knows the identity of every client, to read whose session a process is' },
  { path: 'scripts/supervisor/composition.ts', reason: 'builds the default adapter and hands it to the registry, which a port may not do' },
  { path: 'scripts/tests/**', reason: 'the tests hold the adapter to its contract and start no session of the factory' },
]

type Tree = ReadonlyMap<string, string>

function covers(row: string, file: string): boolean {
  return row.endsWith('/**') ? file.startsWith(row.slice(0, -2)) : file === row
}

function onTheFactoryPath(file: string): boolean {
  return file.startsWith(FACTORY) && !file.startsWith(CLAUDE) && !STAY_ON_CLAUDE.some(folder => file.startsWith(folder))
}

function modulesNamedIn(file: string, text: string): string[] {
  return [...specifiersIn(file, text).map(specifier => specifier.text), ...[...text.matchAll(MODULE_NAMED_BY_URL)].map(match => match[1]!)]
}

function importsClaude(file: string, text: string, files: ReadonlySet<string>): boolean {
  return modulesNamedIn(file, text).some(specifier => resolveSpecifier(file, specifier, files)?.startsWith(CLAUDE) === true)
}

function lawOf(tree: Tree, exceptions: readonly Exception[]): { outside: string[], stale: string[] } {
  const files = new Set(tree.keys())
  const importers = [...tree].filter(([file, text]) => onTheFactoryPath(file) && importsClaude(file, text, files)).map(([file]) => file)
  return {
    outside: importers.filter(file => !exceptions.some(row => covers(row.path, file))),
    stale: exceptions.filter(row => !importers.some(file => covers(row.path, file))).map(row => row.path),
  }
}

function realTree(): Tree {
  return new Map(sourceFiles(REPO_ROOT, ['scripts']).filter(isCodeFile).map(file => [file, readFileSync(path.join(REPO_ROOT, file), 'utf8')]))
}

const REAL = realTree()

const FORMS = {
  'a value import': `import { claudeAdapterWith } from '../../ports/client/claude/adapter.js'`,
  'a type-only import': `import type { ShiftSettingsSource } from '../../ports/client/claude/adapter.js'`,
  'an inline type import': `export type Source = import('../../ports/client/claude/adapter.js').ShiftSettingsSource<object>`,
  'an import for its effect': `import '../../ports/client/claude/adapter.js'`,
  'a named re-export': `export { claudeIdentity } from '../../ports/client/claude/adapter.js'`,
  'a type re-export': `export type { ShiftSettingsSource } from '../../ports/client/claude/adapter.js'`,
  'a whole re-export': `export * from '../../ports/client/claude/adapter.js'`,
  'a dynamic import': `const adapter = await import('../../ports/client/claude/adapter.js')`,
  'a module named by its URL': `const adapter = await import(builtEntry(new URL('../../ports/client/claude/adapter.ts', import.meta.url), import.meta.url).url.href)`,
}

describe('the registry law', () => {
  it('nothing on the factory path imports the Claude client but the place that registers it', () => {
    expect(REAL.has(ADAPTER)).toBe(true)
    expect(lawOf(REAL, EXCEPTIONS).outside).toEqual([])
  })

  it.each(Object.entries(FORMS))('%s planted under scripts/nodes is caught', (_form, line) => {
    const planted = 'scripts/nodes/launch/planted.ts'
    expect(lawOf(new Map([...REAL, [planted, line]]), EXCEPTIONS).outside).toEqual([planted])
  })

  it('the ladder, the window and the release stay on Claude, and every other folder is on the path', () => {
    const plantedIn = (folder: string): string[] => lawOf(new Map([[ADAPTER, ''], [`scripts/${folder}/deep/planted.ts`, FORMS['a value import']]]), []).outside
    for (const folder of ['ladder', 'window', 'release'])
      expect(plantedIn(folder), folder).toEqual([])
    for (const folder of ['nodes', 'cli', 'contract', 'supervisor', 'ports', 'quality', 'windowed'])
      expect(plantedIn(folder), folder).toEqual([`scripts/${folder}/deep/planted.ts`])
  })

  it('the client contract, the registry and another client are no import of Claude', () => {
    const others = ['contract', 'index', 'codex/adapter'].map(module => `import '../../ports/client/${module}.js'`).join('\n')
    expect(lawOf(new Map([...REAL, ['scripts/nodes/launch/planted.ts', others]]), EXCEPTIONS).outside).toEqual([])
  })

  it('an exception with no import left fails', () => {
    const tree = new Map([[ADAPTER, ''], ['scripts/ports/emptied.ts', 'nothing of the client here'], ['scripts/nodes/launch/held.ts', FORMS['a value import']]])
    const rows = ['scripts/ports/emptied.ts', 'scripts/ports/deleted.ts', 'scripts/cli/**', 'scripts/nodes/**'].map(row => ({ path: row, reason: 'a sample' }))
    expect(lawOf(tree, rows)).toEqual({ outside: [], stale: ['scripts/ports/emptied.ts', 'scripts/ports/deleted.ts', 'scripts/cli/**'] })
    expect(lawOf(REAL, EXCEPTIONS).stale).toEqual([])
  })

  it('every exception states its reason', () => {
    expect(EXCEPTIONS.filter(row => row.reason.trim() === '')).toEqual([])
  })
})
