import { readFileSync } from 'node:fs'
import path from 'node:path'
import ts from 'typescript'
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
  takes?: readonly string[]
  passesOn?: readonly string[]
}

const EXCEPTIONS: readonly Exception[] = [
  { path: 'scripts/ports/client/index.ts', reason: 'the registry: it knows the identity of every client, to read whose session a process is, and names the sandbox directory the quality lock queues in', takes: ['claudeIdentity'], passesOn: ['CLIENT_SANDBOX_DIRECTORY'] },
  { path: 'scripts/supervisor/composition.ts', reason: 'builds the default adapter and hands it to the registry, which a port may not do', takes: ['claudeAdapterWith'], passesOn: [] },
  { path: 'scripts/tests/**', reason: 'the tests hold the adapter to its contract and start no session of the factory' },
]

type Tree = ReadonlyMap<string, string>

const EVERY_NAME = '*'

interface ClaudeNames {
  takes: string[]
  passesOn: string[]
}

function covers(row: string, file: string): boolean {
  return row.endsWith('/**') ? file.startsWith(row.slice(0, -2)) : file === row
}

function onTheFactoryPath(file: string): boolean {
  return file.startsWith(FACTORY) && !file.startsWith(CLAUDE) && !STAY_ON_CLAUDE.some(folder => file.startsWith(folder))
}

const namedInText = new Map<string, string[]>()

function modulesNamedIn(file: string, text: string): string[] {
  const named = namedInText.get(text) ?? modulesParsedFrom(file, text)
  namedInText.set(text, named)
  return named
}

function modulesParsedFrom(file: string, text: string): string[] {
  return [...specifiersIn(file, text).map(specifier => specifier.text), ...[...text.matchAll(MODULE_NAMED_BY_URL)].map(match => match[1]!)]
}

function importsClaude(file: string, text: string, files: ReadonlySet<string>): boolean {
  return modulesNamedIn(file, text).some(specifier => resolveSpecifier(file, specifier, files)?.startsWith(CLAUDE) === true)
}

function namesOfImport({ importClause }: ts.ImportDeclaration): { name: string, local: string }[] {
  const bindings = importClause?.namedBindings
  if (bindings === undefined || !ts.isNamedImports(bindings) || importClause?.name !== undefined)
    return [{ name: EVERY_NAME, local: bindings !== undefined && ts.isNamespaceImport(bindings) ? bindings.name.text : EVERY_NAME }]
  return bindings.elements.map(({ name, propertyName }) => ({ name: (propertyName ?? name).text, local: name.text }))
}

function namesOfExport({ exportClause }: ts.ExportDeclaration): string[] {
  return exportClause !== undefined && ts.isNamedExports(exportClause) ? exportClause.elements.map(({ name, propertyName }) => (propertyName ?? name).text) : [EVERY_NAME]
}

function claudeNamesIn(file: string, text: string, files: ReadonlySet<string>): ClaudeNames {
  const ofClaude = (specifier: string): boolean => resolveSpecifier(file, specifier, files)?.startsWith(CLAUDE) === true
  const { statements } = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true)
  const fromClaude = (statement: ts.ImportDeclaration | ts.ExportDeclaration): boolean => statement.moduleSpecifier !== undefined && ofClaude((statement.moduleSpecifier as ts.StringLiteral).text)
  const imported = statements.filter(ts.isImportDeclaration).filter(fromClaude)
  const exported = statements.filter(ts.isExportDeclaration)
  const reexported = exported.filter(fromClaude)
  const names = imported.flatMap(namesOfImport)
  const locals = new Map(names.map(({ name, local }) => [local, name]))
  const unnamed = modulesNamedIn(file, text).filter(ofClaude).length > imported.length + reexported.length ? [EVERY_NAME] : []
  return {
    takes: [...names.map(({ name }) => name), ...unnamed],
    passesOn: [...reexported.flatMap(namesOfExport), ...exported.filter(statement => statement.moduleSpecifier === undefined).flatMap(namesOfExport).flatMap(local => locals.get(local) ?? [])],
  }
}

function beyondTheRow(row: Exception, { takes, passesOn }: ClaudeNames): string[] {
  const beyond = (names: readonly string[], allowed: readonly string[] | undefined): string[] => allowed === undefined ? [] : names.filter(name => !allowed.includes(name))
  return [...beyond(takes, row.takes).map(name => `takes ${name}`), ...beyond(passesOn, row.passesOn).map(name => `passes on ${name}`)]
}

function namesBeyondTheRows(tree: Tree, exceptions: readonly Exception[]): string[] {
  const files = new Set(tree.keys())
  return exceptions.flatMap(row => [...tree].filter(([file]) => covers(row.path, file)).flatMap(([file, text]) => beyondTheRow(row, claudeNamesIn(file, text, files)).map(what => `${file} ${what}`)))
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

  it('the registering places take and pass on only the Claude names of their rows', () => {
    expect(namesBeyondTheRows(REAL, EXCEPTIONS)).toEqual([])
  })

  it.each([
    [`export { cardIsolationCommand } from '../ports/client/claude/adapter.js'`, 'passes on cardIsolationCommand'],
    [`export { cardIsolationCommand as launchCommand } from '../ports/client/claude/adapter.js'`, 'passes on cardIsolationCommand'],
    [`export type { ShiftSettingsSource } from '../ports/client/claude/adapter.js'`, 'passes on ShiftSettingsSource'],
    [`export * from '../ports/client/claude/adapter.js'`, 'passes on *'],
    ['export { claudeAdapterWith }', 'passes on claudeAdapterWith'],
    [`import { cardIsolationCommand } from '../ports/client/claude/adapter.js'`, 'takes cardIsolationCommand'],
    [`import * as claude from '../ports/client/claude/adapter.js'`, 'takes *'],
    [`const claude = await import('../ports/client/claude/adapter.js')`, 'takes *'],
  ])('composition may not hand a Claude name to another module: %s', (line, finding) => {
    const composition = 'scripts/supervisor/composition.ts'
    expect(namesBeyondTheRows(new Map([...REAL, [composition, `${REAL.get(composition)!}\n${line}\n`]]), EXCEPTIONS)).toEqual([`${composition} ${finding}`])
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
