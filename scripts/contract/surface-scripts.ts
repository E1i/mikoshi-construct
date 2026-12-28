import { existsSync, readFileSync } from 'node:fs'
import path from 'node:path'
import ts from 'typescript'
import { packageScriptStarter, repositoryRoot } from '../core/layout/built-entry.js'

const REPO_ROOT = repositoryRoot(import.meta.dirname, '../..')
const MANIFEST_FILE = 'package.json'
const SCRIPTS_HEADING = '## Scripts'
const SCRIPT_ROW = /^\| `pnpm (?:run )?([\w:-]+)[ `]/
const IN_THE_HARNESS = 'In the harness.'
const THIN_ENTRY_SUFFIX = /-(?:entry|root)\.ts$/
const TSX_ENTRY = new RegExp(`${packageScriptStarter()} (\\S+\\.ts)(?=\\s|$)`, 'g')
const FLAG_AT_START = /^--([a-z][\w-]*)/
const FLAG_NAME = /^[a-z][\w-]*$/
const FLAG_PREFIX_AT_END = /(?:^|[^\w-])--$/
const PARSE_ARGS = 'parseArgs'
const RELATIVE_SPECIFIER = /^\.\.?\//
const JS_SUFFIX = /\.js$/
const TS_SUFFIX = '.ts'
const CONSTANT_DEPTH = 8

export const JSON_FLAG = 'json'
export const UNDECLARED_FLAG_PROBE = '--undeclared-flag-probe'

export const REFUSED_BY_STRICT_PARSE_ARGS = 'strict parseArgs'
export const REFUSAL_NOT_READ = 'not read'

export type ScriptRefusal = typeof REFUSED_BY_STRICT_PARSE_ARGS | typeof REFUSAL_NOT_READ

export interface ScriptSurface {
  entries: string[]
  flags: string[]
  json: boolean
  exits: number[]
  unknownFlag: ScriptRefusal
}

export interface ScriptRegistry {
  scripts: Record<string, string>
  scriptsOutsideTheHarness: Record<string, string>
}

export function scriptRegistry(root = REPO_ROOT): ScriptRegistry {
  return JSON.parse(readFileSync(path.join(root, MANIFEST_FILE), 'utf8')) as ScriptRegistry
}

export function scriptNames(registry: ScriptRegistry): string[] {
  return Object.keys(registry.scripts).sort()
}

type Constants = Map<string, ts.Expression>

interface EntryReading {
  flags: Set<string>
  exits: Set<number>
  refuses: boolean
}

function unwrapped(expression: ts.Expression): ts.Expression {
  let current = expression
  while (ts.isAsExpression(current) || ts.isParenthesizedExpression(current) || ts.isSatisfiesExpression(current))
    current = current.expression
  return current
}

function declaredConstantsOf(source: ts.SourceFile): Constants {
  const constants: Constants = new Map()
  const visit = (node: ts.Node): void => {
    if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && node.initializer != null)
      constants.set(node.name.text, unwrapped(node.initializer))
    ts.forEachChild(node, visit)
  }
  visit(source)
  return constants
}

function sourceOf(file: string): ts.SourceFile {
  return ts.createSourceFile(file, readFileSync(file, 'utf8'), ts.ScriptTarget.Latest, true)
}

function relativeModuleFile(importer: string, specifier: string): string | undefined {
  if (!RELATIVE_SPECIFIER.test(specifier))
    return undefined
  const file = path.resolve(path.dirname(importer), specifier.replace(JS_SUFFIX, TS_SUFFIX))
  return existsSync(file) ? file : undefined
}

class ModuleConstants {
  private readonly read = new Map<string, Constants>()

  of(file: string, depth = CONSTANT_DEPTH): Constants {
    const key = `${depth}:${file}`
    const known = this.read.get(key)
    if (known !== undefined)
      return known
    const source = sourceOf(file)
    const constants = depth === 0 ? declaredConstantsOf(source) : new Map([...this.reExportedOf(source, depth), ...declaredConstantsOf(source)])
    this.read.set(key, constants)
    return constants
  }

  private reExportedOf(source: ts.SourceFile, depth: number): Constants {
    const constants: Constants = new Map()
    for (const statement of source.statements.filter(ts.isExportDeclaration)) {
      const clause = statement.exportClause
      if (clause == null || !ts.isNamedExports(clause) || statement.moduleSpecifier == null || !ts.isStringLiteral(statement.moduleSpecifier))
        continue
      const file = relativeModuleFile(source.fileName, statement.moduleSpecifier.text)
      if (file === undefined)
        continue
      const exported = this.of(file, depth - 1)
      for (const element of clause.elements) {
        const initializer = exported.get((element.propertyName ?? element.name).text)
        if (initializer != null)
          constants.set(element.name.text, resolved(initializer, exported))
      }
    }
    return constants
  }
}

function importedConstantsOf(source: ts.SourceFile, modules: ModuleConstants): Constants {
  const constants: Constants = new Map()
  for (const statement of source.statements.filter(ts.isImportDeclaration)) {
    const bindings = statement.importClause?.namedBindings
    if (bindings == null || !ts.isNamedImports(bindings) || !ts.isStringLiteral(statement.moduleSpecifier))
      continue
    const file = relativeModuleFile(source.fileName, statement.moduleSpecifier.text)
    if (file === undefined)
      continue
    const declared = modules.of(file)
    for (const element of bindings.elements) {
      const initializer = declared.get((element.propertyName ?? element.name).text)
      if (initializer != null)
        constants.set(element.name.text, resolved(initializer, declared))
    }
  }
  return constants
}

function constantsOf(source: ts.SourceFile, imported: Constants): Constants {
  return new Map([...imported, ...declaredConstantsOf(source)])
}

function resolved(expression: ts.Expression, constants: Constants, depth = CONSTANT_DEPTH): ts.Expression {
  const current = unwrapped(expression)
  const target = ts.isIdentifier(current) ? constants.get(current.text) : undefined
  return target == null || depth === 0 ? current : resolved(target, constants, depth - 1)
}

function literalOf(expression: ts.Expression, constants: Constants): string | number | undefined {
  const value = resolved(expression, constants)
  if (ts.isStringLiteralLike(value))
    return value.text
  return ts.isNumericLiteral(value) ? Number(value.text) : undefined
}

function propertyName(name: ts.PropertyName, constants: Constants): string | undefined {
  if (ts.isIdentifier(name) || ts.isStringLiteral(name))
    return name.text
  if (!ts.isComputedPropertyName(name))
    return undefined
  const value = literalOf(name.expression, constants)
  return typeof value === 'string' ? value : undefined
}

function objectProperties(expression: ts.Expression | undefined, constants: Constants): ts.PropertyAssignment[] {
  const value = expression == null ? undefined : resolved(expression, constants)
  return value != null && ts.isObjectLiteralExpression(value) ? value.properties.filter(ts.isPropertyAssignment) : []
}

function readParseArgs(call: ts.CallExpression, constants: Constants, into: EntryReading): void {
  const config = objectProperties(call.arguments[0], constants)
  const named = (name: string): ts.PropertyAssignment | undefined => config.find(property => propertyName(property.name, constants) === name)
  for (const option of objectProperties(named('options')?.initializer, constants)) {
    const flag = propertyName(option.name, constants)
    if (flag != null)
      into.flags.add(flag)
  }
  if (named('strict')?.initializer.kind !== ts.SyntaxKind.FalseKeyword)
    into.refuses = true
}

function readFlagsInTemplate(template: ts.TemplateExpression, constants: Constants, into: EntryReading): void {
  const texts = [template.head.text, ...template.templateSpans.map(span => span.literal.text)]
  template.templateSpans.forEach((span, at) => {
    const value = FLAG_PREFIX_AT_END.test(texts[at]) ? literalOf(span.expression, constants) : undefined
    if (typeof value === 'string' && FLAG_NAME.test(value))
      into.flags.add(value)
  })
  const leading = FLAG_AT_START.exec(template.head.text)?.[1]
  if (leading != null)
    into.flags.add(leading)
}

function exitCodeOf(node: ts.Node, constants: Constants): number | undefined {
  const isExitCode = (target: ts.Node): boolean => ts.isPropertyAccessExpression(target) && target.name.text === 'exitCode'
  const code = (expression: ts.Expression): number | undefined => {
    const value = literalOf(expression, constants)
    return typeof value === 'number' ? value : undefined
  }
  if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.EqualsToken && isExitCode(node.left))
    return code(node.right)
  if (ts.isCallExpression(node) && node.expression.getText() === 'process.exit' && node.arguments[0] != null)
    return code(node.arguments[0])
  if (ts.isPropertyAssignment(node) && propertyName(node.name, constants) === 'exitCode')
    return code(node.initializer)
  return undefined
}

function readEntry(file: string, into: EntryReading, modules: ModuleConstants): void {
  const source = sourceOf(file)
  const imported = importedConstantsOf(source, modules)
  const constants = constantsOf(source, imported)
  const visit = (node: ts.Node): void => {
    const literal = ts.isIdentifier(node) ? imported.get(node.text) : node
    const leading = literal != null && ts.isStringLiteralLike(literal) ? FLAG_AT_START.exec(literal.text)?.[1] : undefined
    if (leading != null)
      into.flags.add(leading)
    if (ts.isTemplateExpression(node))
      readFlagsInTemplate(node, constants, into)
    if (ts.isCallExpression(node) && ts.isIdentifier(node.expression) && node.expression.text === PARSE_ARGS)
      readParseArgs(node, constants, into)
    const exit = exitCodeOf(node, constants)
    if (exit != null)
      into.exits.add(exit)
    ts.forEachChild(node, visit)
  }
  visit(source)
}

function runModuleOf(entry: string, root: string): string[] {
  const module = entry.replace(THIN_ENTRY_SUFFIX, '.ts')
  return module !== entry && existsSync(path.join(root, module)) ? [module] : []
}

function scriptSurface(command: string, root: string, modules: ModuleConstants): ScriptSurface {
  const entries = [...new Set([...command.matchAll(TSX_ENTRY)].map(match => match[1]))]
  const reading: EntryReading = { flags: new Set(), exits: new Set(), refuses: false }
  for (const entry of entries) {
    for (const file of [entry, ...runModuleOf(entry, root)])
      readEntry(path.join(root, file), reading, modules)
  }
  return {
    entries,
    flags: [...reading.flags].sort(),
    json: reading.flags.has(JSON_FLAG),
    exits: [...reading.exits].sort((a, b) => a - b),
    unknownFlag: reading.refuses ? REFUSED_BY_STRICT_PARSE_ARGS : REFUSAL_NOT_READ,
  }
}

export function scriptSurfaces(root = REPO_ROOT): Record<string, ScriptSurface> {
  const registry = scriptRegistry(root)
  const modules = new ModuleConstants()
  return Object.fromEntries(scriptNames(registry).map(name => [name, scriptSurface(registry.scripts[name], root, modules)]))
}

function undeclaredOfScript(name: string, script: ScriptSurface, declared: ScriptSurface | undefined): string[] {
  if (declared == null)
    return [`pnpm ${name}: the script is not declared`]
  return [
    ...script.flags.filter(flag => !declared.flags.includes(flag)).map(flag => `pnpm ${name} --${flag}: the flag is not declared`),
    ...(script.json && !declared.json ? [`pnpm ${name} --${JSON_FLAG}: the json form is not declared`] : []),
    ...script.exits.filter(code => !declared.exits.includes(code)).map(code => `pnpm ${name}: exit ${code} is not declared`),
    ...(script.unknownFlag === declared.unknownFlag ? [] : [`pnpm ${name} ${UNDECLARED_FLAG_PROBE}: the refusal of an unknown flag reads as ${script.unknownFlag}, declared as ${declared.unknownFlag}`]),
  ]
}

export function undeclaredScripts(recorded: Record<string, ScriptSurface>, head: Record<string, ScriptSurface>): string[] {
  return Object.entries(head).flatMap(([name, script]) => undeclaredOfScript(name, script, recorded[name]))
}

function scriptRow(name: string, registry: ScriptRegistry): string {
  const what = (registry.scriptsOutsideTheHarness[name] ?? IN_THE_HARNESS).replace(/\s+/g, ' ').replaceAll('|', '\\|')
  return `| \`pnpm ${name}\` | ${what} | \`pnpm ${name}\` |`
}

export function renderScriptsTable(contributing: string, registry: ScriptRegistry): string {
  const lines = contributing.split('\n')
  const start = lines.indexOf(SCRIPTS_HEADING)
  const next = lines.findIndex((line, at) => at > start && line.startsWith('## '))
  const end = next === -1 ? lines.length : next
  const section = lines.slice(start, end)
  const lastRow = section.map(line => SCRIPT_ROW.test(line)).lastIndexOf(true)
  if (start === -1 || lastRow === -1)
    throw new Error(`CONTRIBUTING.md has no rows under "${SCRIPTS_HEADING}" to keep the scripts in`)
  const rowName = (line: string): string | undefined => SCRIPT_ROW.exec(line)?.[1]
  const table = section.slice(0, lastRow + 1)
  const listed = new Set(table.flatMap(line => rowName(line) ?? []))
  const kept = table.filter((line) => {
    const name = rowName(line)
    return name === undefined || name in registry.scripts
  })
  const added = Object.keys(registry.scripts).filter(name => !listed.has(name)).map(name => scriptRow(name, registry))
  return [...lines.slice(0, start), ...kept, ...added, ...section.slice(lastRow + 1), ...lines.slice(end)].join('\n')
}
