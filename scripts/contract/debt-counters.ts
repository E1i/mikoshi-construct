import type { ParsedFile } from './factory/walk.js'
import path from 'node:path'
import ts from 'typescript'
import { FACTORY_ROOT } from '../core/factory-paths.js'
import { eachNode, parsedFiles } from './factory/walk.js'
import { specifiersIn } from './module-graph/imports.js'

interface DebtKind {
  id: string
  judges: (file: string) => boolean
  owes: (parsed: ParsedFile) => boolean
  cure: string
}

export type DebtFiles = ReadonlyMap<string, readonly string[]>

export const DEBT_PREFIX = 'debt:'

const NODES_FOLDER = `${FACTORY_ROOT}/nodes`
const DIRECTORY_DEPTH = 2
const CORE = `${FACTORY_ROOT}/core/`
const PORTS = `${FACTORY_ROOT}/ports/`
const ENVIRONMENT_TREES = [`${NODES_FOLDER}/`, `${FACTORY_ROOT}/supervisor/`, `${FACTORY_ROOT}/window/`]
const COMPOSITION_ROOT = '-root.ts'
const PROCESS = 'process'
const PROCESS_MODULES = new Set([PROCESS, `node:${PROCESS}`])
const ENVIRONMENT = 'env'

function imports(module: string): (parsed: ParsedFile) => boolean {
  return ({ file, source }) => specifiersIn(file, source.text).some(({ text }) => text === module)
}

function isProcess(node: ts.Node | undefined): boolean {
  return node !== undefined && ts.isIdentifier(node) && node.text === PROCESS
}

function takesEnvironment(element: ts.BindingElement | ts.ImportSpecifier): boolean {
  const taken = element.propertyName ?? element.name
  return (ts.isIdentifier(taken) || ts.isStringLiteralLike(taken)) && taken.text === ENVIRONMENT
}

function isEnvironmentRead(node: ts.Node): boolean {
  if (ts.isPropertyAccessExpression(node))
    return isProcess(node.expression) && node.name.text === ENVIRONMENT
  if (ts.isElementAccessExpression(node))
    return isProcess(node.expression) && ts.isStringLiteralLike(node.argumentExpression) && node.argumentExpression.text === ENVIRONMENT
  if (ts.isVariableDeclaration(node))
    return isProcess(node.initializer) && ts.isObjectBindingPattern(node.name) && node.name.elements.some(takesEnvironment)
  if (ts.isImportDeclaration(node)) {
    const named = node.importClause?.namedBindings
    return ts.isStringLiteralLike(node.moduleSpecifier) && PROCESS_MODULES.has(node.moduleSpecifier.text) && named !== undefined && ts.isNamedImports(named) && named.elements.some(takesEnvironment)
  }
  return false
}

function readsEnvironment({ source }: ParsedFile): boolean {
  let reads = false
  eachNode(source, (node) => {
    reads ||= isEnvironmentRead(node)
  })
  return reads
}

const DEBT_KINDS: readonly DebtKind[] = [
  {
    id: 'db',
    judges: file => !file.startsWith(CORE),
    owes: imports('node:sqlite'),
    cure: `node:sqlite is imported only under ${CORE}: take what the file needs from a repository, not from a database connection`,
  },
  {
    id: 'spawn',
    judges: file => !file.startsWith(PORTS),
    owes: imports('node:child_process'),
    cure: `node:child_process is imported only under ${PORTS}: start the process through a port`,
  },
  {
    id: 'env',
    judges: file => ENVIRONMENT_TREES.some(tree => file.startsWith(tree)) && !file.endsWith(COMPOSITION_ROOT),
    owes: readsEnvironment,
    cure: `process.env is read only in a composition root, a file named *${COMPOSITION_ROOT}: read it there and pass the value in`,
  },
]

function directoryOf(file: string): string {
  const folder = path.posix.dirname(file)
  const depth = folder.startsWith(`${NODES_FOLDER}/`) ? DIRECTORY_DEPTH + 1 : DIRECTORY_DEPTH
  return folder.split('/').slice(0, depth).join('/')
}

export function debtFiles(root: string): DebtFiles {
  const files = new Map<string, string[]>()
  for (const parsed of parsedFiles(root)) {
    for (const { id } of DEBT_KINDS.filter(({ judges, owes }) => judges(parsed.file) && owes(parsed))) {
      const key = `${DEBT_PREFIX}${id}:${directoryOf(parsed.file)}`
      files.set(key, [...files.get(key) ?? [], parsed.file])
    }
  }
  return files
}

export function debtNumbers(root: string): Record<string, number> {
  return Object.fromEntries([...debtFiles(root)].map(([key, files]) => [key, files.length]))
}

export function debtGrowthCause(key: string, now: DebtFiles, before: DebtFiles): string {
  const counted = now.get(key) ?? []
  const gained = counted.filter(file => !before.get(key)?.includes(file))
  const which = gained.length === 0 ? `no file is new over the base, and the row counts ${counted.join(', ')}` : `new in the row: ${gained.join(', ')}`
  const cure = DEBT_KINDS.find(({ id }) => key.startsWith(`${DEBT_PREFIX}${id}:`))?.cure
  return `${which}. ${cure}. The row only falls`
}
