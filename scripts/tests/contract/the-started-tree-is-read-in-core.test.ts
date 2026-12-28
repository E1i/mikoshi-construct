import { readdirSync, readFileSync } from 'node:fs'
import path from 'node:path'
import ts from 'typescript'
import { describe, expect, it } from 'vitest'

const REPO_ROOT = path.resolve(import.meta.dirname, '../../..')
const PORTS = 'scripts/ports'
const WORKTREE_HOME = `${PORTS}/worktree-home.ts`
const SOURCE_FILE = /\.[cm]?[jt]s$/
const SQL = /\bSELECT\s[\s\S]*\bFROM\b|\bINSERT\s+(?:OR\s+\w+\s+)?INTO\b|\bUPDATE\s[\s\S]+\sSET\b|\bDELETE\s+FROM\b|\bCREATE\s+(?:TABLE|INDEX|TRIGGER)\b|\bPRAGMA\s/
const SQLITE_MODULE = /(?:^node:|\/)sqlite(?:\.js)?$/
const BUS_OPENINGS_MODULE = /\/core\/db(?:\.js)?$/
const OPENING_THAT_CLOSES_ITSELF = 'busStartedTree'

function isText(node: ts.Node): boolean {
  return ts.isStringLiteralLike(node) || ts.isTemplateExpression(node)
}

function takesOnlyTheReader(node: ts.Node, source: ts.SourceFile): boolean {
  const bindings = ts.isImportDeclaration(node) ? node.importClause?.namedBindings : undefined
  return bindings !== undefined && ts.isNamedImports(bindings)
    && bindings.elements.every(element => (element.propertyName ?? element.name).getText(source) === OPENING_THAT_CLOSES_ITSELF)
}

function opensADatabase(node: ts.Node, source: ts.SourceFile): boolean {
  if (!ts.isStringLiteralLike(node))
    return false
  return SQLITE_MODULE.test(node.text) || (BUS_OPENINGS_MODULE.test(node.text) && !takesOnlyTheReader(node.parent, source))
}

function databaseSites(file: string, text: string): string[] {
  const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true)
  const sites: string[] = []
  const visit = (node: ts.Node): void => {
    const line = source.getLineAndCharacterOfPosition(node.getStart(source)).line + 1
    if (isText(node) && SQL.test(node.getText(source)))
      sites.push(`${file}:${line} holds sql`)
    if (opensADatabase(node, source))
      sites.push(`${file}:${line} opens a database`)
    ts.forEachChild(node, visit)
  }
  visit(source)
  return sites
}

function portFiles(): string[] {
  return readdirSync(path.join(REPO_ROOT, PORTS), { recursive: true, encoding: 'utf8' })
    .filter(file => SOURCE_FILE.test(file))
    .map(file => `${PORTS}/${file.split(path.sep).join('/')}`)
}

const PLANTED: readonly (readonly [string, string, string])[] = [
  ['a query in a template', 'const sql = `\n  SELECT id FROM events\n`', 'holds sql'],
  ['a query with an interpolation', `const sql = \`SELECT id FROM events WHERE type = '\${'type'}'\``, 'holds sql'],
  ['a write', 'const sql = \'INSERT OR IGNORE INTO events (id) VALUES (?)\'', 'holds sql'],
  ['the opener of core', 'import { openDatabase } from \'../core/sqlite.js\'', 'opens a database'],
  ['the sqlite of node', 'import { DatabaseSync } from \'node:sqlite\'', 'opens a database'],
  ['the sqlite of node loaded late', 'const sqlite = await import(\'node:sqlite\')', 'opens a database'],
  ['the opening of the bus', 'import { busStartedTree, openBus as open } from \'../core/db.js\'', 'opens a database'],
  ['every opening of the bus', 'import * as bus from \'../core/db.js\'', 'opens a database'],
  ['an opening handed on', 'export { busStartedTree } from \'../core/db.js\'', 'opens a database'],
]

const LAWFUL: readonly (readonly [string, string])[] = [
  ['the reader that closes its own connection', 'import { busStartedTree } from \'../core/db.js\''],
  ['prose', 'const line = \'select a tree from the list, then update it\''],
  ['a regular expression run', 'const found = /x/.exec(\'x\')'],
]

describe('the started tree is read in core', () => {
  it('no file of scripts/ports holds sql or opens a database', () => {
    const files = portFiles()

    expect(files).toContain(WORKTREE_HOME)
    expect(files.flatMap(file => databaseSites(file, readFileSync(path.join(REPO_ROOT, file), 'utf8')))).toEqual([])
  })

  it('a query or an opening planted in a port is a site, and a lawful line is not', () => {
    for (const [label, text, what] of PLANTED)
      expect(databaseSites('planted.ts', text), label).toEqual([expect.stringContaining(what)])
    for (const [label, text] of LAWFUL)
      expect(databaseSites('planted.ts', text), label).toEqual([])
  })
})
