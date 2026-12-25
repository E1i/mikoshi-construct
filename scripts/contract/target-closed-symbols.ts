import { readFileSync } from 'node:fs'
import path from 'node:path'
import ts from 'typescript'

export interface FileSymbols {
  decls: Set<string>
  source: ts.SourceFile
}

export interface SqlSite { table: string, op: 'read' | 'write', file: string, line: number }

const SQL_TABLES = ['events', 'cards', 'prs', 'tasks', 'mains', 'chains', 'roles', 'decisions', 'owner_waits', 'card_bodies', 'plans', 'card_releases', 'plan_items', 'projection_watermarks', 'node_cursors', 'heartbeats', 'check_tests', 'check_mutations', 'check_modules', 'check_document_reads', 'mutation_records', 'projection_dirty', 'cursor', 'sqlite_sequence']
const UNKNOWN_EXPRESSION = '?expression'
const SQL_SCANNED_FILE = /^(?:src|scripts)\/.*\.(?:ts|mts)$/
const SQL_STATEMENT = /\b(?:SELECT|INSERT|UPDATE|DELETE|REPLACE)\b/
const SQL_WRITE = /\b(?:INSERT(?:\s+OR\s+[A-Z]+)?\s+INTO|REPLACE\s+INTO|UPDATE|DELETE\s+FROM)\s+(?:main\.|temp\.)?(\w+)/g
const SQL_READ = /\b(?:FROM|JOIN)\s+(?:main\.|temp\.)?(\w+)/g
const CONSTANT_DEPTH = 6

function namedDeclaration(st: ts.Statement): st is ts.FunctionDeclaration | ts.ClassDeclaration | ts.InterfaceDeclaration | ts.TypeAliasDeclaration | ts.EnumDeclaration | ts.ModuleDeclaration {
  return ts.isFunctionDeclaration(st) || ts.isClassDeclaration(st) || ts.isInterfaceDeclaration(st) || ts.isTypeAliasDeclaration(st) || ts.isEnumDeclaration(st) || ts.isModuleDeclaration(st)
}

function bindingNames(name: ts.BindingName): string[] {
  if (ts.isIdentifier(name))
    return [name.text]
  return name.elements.flatMap(element => ts.isOmittedExpression(element) ? [] : bindingNames(element.name))
}

function declNames(st: ts.Statement): string[] {
  if (namedDeclaration(st) && st.name !== undefined)
    return [st.name.text]
  if (ts.isVariableStatement(st))
    return st.declarationList.declarations.flatMap(declaration => bindingNames(declaration.name))
  return []
}

export class SymbolReader {
  private readonly cache = new Map<string, FileSymbols>()

  constructor(private readonly root: string) {}

  of(file: string): FileSymbols {
    const hit = this.cache.get(file)
    if (hit !== undefined)
      return hit
    const source = ts.createSourceFile(file, readFileSync(path.join(this.root, file), 'utf8'), ts.ScriptTarget.Latest, true)
    const symbols: FileSymbols = { decls: new Set(source.statements.flatMap(declNames)), source }
    this.cache.set(file, symbols)
    return symbols
  }
}

function isStringNode(n: ts.Node): n is ts.StringLiteral | ts.NoSubstitutionTemplateLiteral | ts.TemplateExpression {
  return ts.isStringLiteral(n) || ts.isNoSubstitutionTemplateLiteral(n) || ts.isTemplateExpression(n)
}

class SqlTexts {
  private readonly byFile = new Map<string, Map<string, ts.Node>>()
  private readonly global = new Map<string, Set<string>>()

  constructor(sources: ReadonlyMap<string, ts.SourceFile>) {
    for (const [file, src] of sources) {
      const local = new Map<string, ts.Node>()
      const visit = (n: ts.Node): void => {
        if (ts.isVariableDeclaration(n) && ts.isIdentifier(n.name) && n.initializer !== undefined && isStringNode(n.initializer))
          local.set(n.name.text, n.initializer)
        ts.forEachChild(n, visit)
      }
      visit(src)
      this.byFile.set(file, local)
    }
    for (let depth = 0; depth < 2; depth++) {
      for (const [file, local] of this.byFile) {
        for (const [name, node] of local) this.global.set(name, new Set([...this.global.get(name) ?? [], this.textOf(file, node, depth)]))
      }
    }
  }

  textOf(file: string, n: ts.Node, depth = 0): string {
    if (ts.isStringLiteral(n) || ts.isNoSubstitutionTemplateLiteral(n))
      return n.text
    if (ts.isTemplateExpression(n))
      return n.head.text + n.templateSpans.map(span => this.valueOf(file, span.expression, depth) + span.literal.text).join('')
    return ''
  }

  private valueOf(file: string, e: ts.Expression, depth: number): string {
    if (depth > CONSTANT_DEPTH)
      return '?'
    if (!ts.isIdentifier(e))
      return UNKNOWN_EXPRESSION
    const local = this.byFile.get(file)?.get(e.text)
    if (local !== undefined)
      return this.textOf(file, local, depth + 1)
    const known = this.global.get(e.text)
    return known !== undefined && known.size === 1 ? [...known][0]! : `\${${e.text}}`
  }
}

function sitesOfText(sql: string, file: string, line: number): SqlSite[] {
  const sites: SqlSite[] = []
  const writeSpans: [number, number][] = []
  for (const match of sql.matchAll(SQL_WRITE)) {
    if (!SQL_TABLES.includes(match[1]!))
      continue
    writeSpans.push([match.index, match.index + match[0].length])
    sites.push({ table: match[1]!, op: 'write', file, line })
  }
  for (const match of sql.matchAll(SQL_READ)) {
    if (SQL_TABLES.includes(match[1]!) && !writeSpans.some(([a, b]) => match.index >= a && match.index < b))
      sites.push({ table: match[1]!, op: 'read', file, line })
  }
  return sites
}

function sqlScanned(file: string): boolean {
  return SQL_SCANNED_FILE.test(file) && !file.endsWith('.d.ts')
}

export function sqlSites(files: readonly string[], reader: SymbolReader): SqlSite[] {
  const sources = new Map(files.filter(sqlScanned).map(file => [file, reader.of(file).source]))
  const texts = new SqlTexts(sources)
  const sites: SqlSite[] = []
  for (const [file, src] of sources) {
    const visit = (n: ts.Node): void => {
      if (!isStringNode(n)) {
        ts.forEachChild(n, visit)
        return
      }
      const sql = texts.textOf(file, n)
      if (SQL_STATEMENT.test(sql))
        sites.push(...sitesOfText(sql, file, src.getLineAndCharacterOfPosition(n.getStart()).line + 1))
    }
    visit(src)
  }
  return sites
}
