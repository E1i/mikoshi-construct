import { readdirSync } from 'node:fs'
import path from 'node:path'
import ts from 'typescript'
import { eachNode } from '../../contract/factory/walk.js'

export const REPO_ROOT = path.resolve(import.meta.dirname, '..', '..', '..')
export const LAUNCHERS = path.join('node_modules', '.bin')
export const LAUNCHER_NAMES: readonly string[] = readdirSync(path.join(REPO_ROOT, LAUNCHERS))
export const MODULE_BODY = '(module)'
export const HANDED_ON = '(handed on)'
const PROCESS_MODULES: readonly string[] = ['node:child_process', 'child_process']
const STARTERS: readonly string[] = ['spawn', 'spawnSync', 'execFile', 'execFileSync', 'exec', 'execSync']
const PORT_MODULE = /\/(?:child-process|process\/index)\.js$/
const PORT_TYPE = 'Programs'
const PORT_VALUES: readonly string[] = ['processPrograms', 'systemPrograms']
const SHELLS_OF_THE_SYSTEM: readonly string[] = ['thisSystem.shell', 'thisSystem.commandShell']
const PORT_STARTER = 'outputOf'
const PORT_FORMS: readonly string[] = ['run', 'runInTerminal', 'start']
const REPAIR_MODULE = /\/(?:tree-publish|bin-launcher)\.js$/
const REPAIRS: readonly string[] = ['repairedStep', 'repairedRun', 'repeatedAfterAKill']

export interface Start { place: string, program: string, repaired: boolean }

interface Names { starters: Set<string>, modules: Set<string>, repairs: Set<string>, portTypes: Set<string>, ports: Set<string> }

function importedNames(source: ts.SourceFile): Names {
  const names: Names = { starters: new Set(), modules: new Set(), repairs: new Set(), portTypes: new Set(), ports: new Set() }
  for (const statement of source.statements) {
    if (!ts.isImportDeclaration(statement) || !ts.isStringLiteral(statement.moduleSpecifier))
      continue
    const from = statement.moduleSpecifier.text
    const clause = statement.importClause
    const bindings = clause?.namedBindings
    const named = bindings !== undefined && ts.isNamedImports(bindings) ? bindings.elements.map(element => ({ local: element.name.text, name: (element.propertyName ?? element.name).text })) : []
    if (PROCESS_MODULES.includes(from)) {
      named.filter(({ name }) => STARTERS.includes(name)).forEach(({ local }) => names.starters.add(local))
      if (clause?.name !== undefined)
        names.modules.add(clause.name.text)
      if (bindings !== undefined && ts.isNamespaceImport(bindings))
        names.modules.add(bindings.name.text)
    }
    if (PORT_MODULE.test(from)) {
      named.filter(({ name }) => name === PORT_STARTER).forEach(({ local }) => names.starters.add(local))
      named.filter(({ name }) => name === PORT_TYPE).forEach(({ local }) => names.portTypes.add(local))
      named.filter(({ name }) => PORT_VALUES.includes(name)).forEach(({ local }) => names.ports.add(local))
    }
    if (REPAIR_MODULE.test(from))
      named.filter(({ name }) => REPAIRS.includes(name)).forEach(({ local }) => names.repairs.add(local))
  }
  return names
}

function isPromisified(node: ts.Node): boolean {
  return ts.isCallExpression(node.parent) && ts.isIdentifier(node.parent.expression) && node.parent.expression.text === 'promisify'
}

function isTypedAsPort(node: ts.Node, names: Names): node is ts.ParameterDeclaration | ts.VariableDeclaration | ts.PropertySignature | ts.PropertyDeclaration {
  return (ts.isParameter(node) || ts.isVariableDeclaration(node) || ts.isPropertySignature(node) || ts.isPropertyDeclaration(node))
    && node.type !== undefined && names.portTypes.has(node.type.getText())
}

function isPort(expression: ts.Expression, names: Names): boolean {
  return names.ports.has(ts.isPropertyAccessExpression(expression) ? expression.name.text : expression.getText())
}

function isFilledWithAPort(node: ts.Node, names: Names): node is ts.ParameterDeclaration | ts.VariableDeclaration | ts.PropertyDeclaration | ts.BindingElement {
  return (ts.isParameter(node) || ts.isVariableDeclaration(node) || ts.isPropertyDeclaration(node) || ts.isBindingElement(node))
    && node.initializer !== undefined && isPort(node.initializer, names)
}

function isStartThroughThePort(node: ts.Node, names: Names): boolean {
  return ts.isPropertyAccessExpression(node) && PORT_FORMS.includes(node.name.text) && isPort(node.expression, names)
}

function addFormsTakenOut(pattern: ts.ObjectBindingPattern, names: Names): void {
  pattern.elements
    .filter(element => PORT_FORMS.includes((element.propertyName ?? element.name).getText()))
    .forEach(element => names.starters.add(element.name.getText()))
}

function addLocalNames(source: ts.SourceFile, names: Names): void {
  eachNode(source, (node) => {
    if (isTypedAsPort(node, names) || isFilledWithAPort(node, names)) {
      if (ts.isObjectBindingPattern(node.name))
        addFormsTakenOut(node.name, names)
      else
        names.ports.add(node.name.getText())
    }
    if (!ts.isVariableDeclaration(node) || node.initializer === undefined)
      return
    const { name, initializer } = node
    if (ts.isObjectBindingPattern(name) && ts.isIdentifier(initializer) && names.modules.has(initializer.text))
      name.elements.forEach(element => ts.isIdentifier(element.name) && names.starters.add(element.name.text))
    const [promised] = ts.isCallExpression(initializer) ? initializer.arguments : []
    if (ts.isIdentifier(name) && promised !== undefined && isPromisified(promised) && ts.isIdentifier(promised) && names.starters.has(promised.text))
      names.starters.add(name.text)
  })
}

function isReference(node: ts.Identifier): boolean {
  const { parent } = node
  return !ts.isImportSpecifier(parent) && !ts.isImportClause(parent) && !ts.isNamespaceImport(parent) && !ts.isBindingElement(parent) && !ts.isTypeNode(parent)
    && !(ts.isPropertyAccessExpression(parent) && parent.name === node)
    && !((ts.isPropertyAssignment(parent) || ts.isVariableDeclaration(parent) || ts.isParameter(parent) || ts.isPropertySignature(parent) || ts.isPropertyDeclaration(parent) || ts.isMethodDeclaration(parent)) && parent.name === node)
}

function starterAt(node: ts.Node, names: Names): ts.Node | null {
  if (isStartThroughThePort(node, names))
    return node
  if (!ts.isIdentifier(node) || !isReference(node))
    return null
  if (names.starters.has(node.text))
    return node
  if (!names.modules.has(node.text) || (ts.isVariableDeclaration(node.parent) && ts.isObjectBindingPattern(node.parent.name)))
    return null
  return ts.isPropertyAccessExpression(node.parent) ? (STARTERS.includes(node.parent.name.text) ? node.parent : null) : node
}

function constantsOf(source: ts.SourceFile): Map<string, string> {
  const constants = new Map<string, string>()
  eachNode(source, (node) => {
    if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && node.initializer !== undefined && ts.isStringLiteralLike(node.initializer) && (node.parent.flags & ts.NodeFlags.Const) !== 0)
      constants.set(node.name.text, node.initializer.text)
  })
  return constants
}

function mayBeALauncher(program: ts.Expression | undefined, constants: ReadonlyMap<string, string>): string | null {
  if (program === undefined)
    return HANDED_ON
  const text = ts.isStringLiteralLike(program) ? program.text : ts.isIdentifier(program) ? constants.get(program.text) : undefined
  const written = program.getText()
  if (text === undefined)
    return written === 'process.execPath' || SHELLS_OF_THE_SYSTEM.includes(written) ? null : written
  const [name = ''] = text.split(' ')
  return name === 'pnpm' || LAUNCHER_NAMES.includes(name) || text.includes(`${LAUNCHERS}/`) ? text : null
}

function nameOfFunction(node: ts.Node): string | null {
  if ((ts.isFunctionDeclaration(node) || ts.isMethodDeclaration(node)) && node.name !== undefined)
    return node.name.getText()
  if ((ts.isArrowFunction(node) || ts.isFunctionExpression(node)) && (ts.isVariableDeclaration(node.parent) || ts.isPropertyAssignment(node.parent) || ts.isPropertyDeclaration(node.parent)))
    return node.parent.name.getText()
  return null
}

function ancestorsOf(node: ts.Node): ts.Node[] {
  const above: ts.Node[] = []
  for (let at = node.parent; at !== undefined; at = at.parent)
    above.push(at)
  return above
}

export function startsIn(file: string, text: string): Start[] {
  const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true)
  const names = importedNames(source)
  addLocalNames(source, names)
  const constants = constantsOf(source)
  const starts: Start[] = []
  eachNode(source, (node) => {
    const starter = starterAt(node, names)
    if (starter === null || isPromisified(starter))
      return
    const call = ts.isCallExpression(starter.parent) && starter.parent.expression === starter ? starter.parent : null
    const program = mayBeALauncher(call?.arguments[0], constants)
    if (program === null)
      return
    const above = ancestorsOf(starter)
    starts.push({
      place: `${file}#${above.map(nameOfFunction).find(name => name !== null) ?? MODULE_BODY}`,
      program,
      repaired: above.some(at => ts.isCallExpression(at) && ts.isIdentifier(at.expression) && names.repairs.has(at.expression.text)),
    })
  })
  return starts
}
