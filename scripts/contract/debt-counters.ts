import type { ParsedFile } from './factory/walk.js'
import path from 'node:path'
import ts from 'typescript'
import { FACTORY_ROOT } from '../core/layout/factory-paths.js'
import { eachNode, parsedFiles } from './factory/walk.js'
import { specifiersIn } from './module-graph/imports.js'

interface DebtKind {
  id: string
  judges: (file: string) => boolean
  owes: (parsed: ParsedFile) => boolean
  excepts: readonly string[]
  cure: string
}

export type DebtFiles = ReadonlyMap<string, readonly string[]>

export const DEBT_PREFIX = 'debt:'

const NODES_FOLDER = `${FACTORY_ROOT}/nodes`
const DIRECTORY_DEPTH = 2
const CORE = `${FACTORY_ROOT}/core/`
const PORTS = `${FACTORY_ROOT}/ports/`
const ENVIRONMENT_TREES = [`${NODES_FOLDER}/`, `${FACTORY_ROOT}/supervisor/`, `${FACTORY_ROOT}/window/`]
const DOMAIN_TREES = [`${FACTORY_ROOT}/policy/`, 'src/card/', 'src/model/', 'src/presets/']
const DISK_MODULES = ['node:fs', 'fs', 'node:fs/promises', 'fs/promises']
const REPOSITORY_READER = 'src/detect/repository-files.ts'
const COMPOSITION_ROOT = '-root.ts'
const PROCESS = 'process'
const PROCESS_MODULES = new Set([PROCESS, `node:${PROCESS}`])
const ENVIRONMENT = 'env'
const STARTS_A_PROGRAM_OUTSIDE_THE_PORTS = [
  'scripts/ci/browser-tests-ran.mjs',
  'scripts/ci/sandbox-trace-child.mjs',
  'scripts/ci/sandbox-trace.ts',
  'scripts/construct/browser-lab.mjs',
  'scripts/construct/browser-witness.mjs',
  'scripts/construct/check-acceptance.mjs',
  'scripts/construct/check-baseline.mjs',
  'scripts/construct/daemon-run.mjs',
  'src/commands/board/opener.ts',
  'src/commands/intake/bash-syntax.ts',
  'src/detect/git.ts',
  'src/detect/package-manager.ts',
]

function imports(...modules: readonly string[]): (parsed: ParsedFile) => boolean {
  return ({ file, source }) => specifiersIn(file, source.text).some(({ text }) => modules.includes(text))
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
    excepts: [],
    cure: `node:sqlite is imported only under ${CORE}: take what the file needs from a repository, not from a database connection`,
  },
  {
    id: 'spawn',
    judges: file => !file.startsWith(PORTS),
    owes: imports('node:child_process'),
    excepts: STARTS_A_PROGRAM_OUTSIDE_THE_PORTS,
    cure: `node:child_process is imported only under ${PORTS}: start the process through a port`,
  },
  {
    id: 'env',
    judges: file => ENVIRONMENT_TREES.some(tree => file.startsWith(tree)) && !file.endsWith(COMPOSITION_ROOT),
    owes: readsEnvironment,
    excepts: [],
    cure: `process.env is read only in a composition root, a file named *${COMPOSITION_ROOT}: read it there and pass the value in`,
  },
  {
    id: 'fs',
    judges: file => DOMAIN_TREES.some(tree => file.startsWith(tree)),
    owes: imports(...DISK_MODULES),
    excepts: [],
    cure: `a rule receives data and never imports the disk: under ${FACTORY_ROOT}/ the disk is a port of ${PORTS}, under src/ the reader is ${REPOSITORY_READER} and the command writes`,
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
    for (const { id } of DEBT_KINDS.filter(({ judges, owes, excepts }) => judges(parsed.file) && !excepts.includes(parsed.file) && owes(parsed))) {
      const key = `${DEBT_PREFIX}${id}:${directoryOf(parsed.file)}`
      files.set(key, [...files.get(key) ?? [], parsed.file])
    }
  }
  return files
}

export function deadExceptions(root: string): string[] {
  const parsed = parsedFiles(root)
  return DEBT_KINDS.flatMap(({ judges, owes, excepts }) => {
    const owing = new Set(parsed.filter(entry => excepts.includes(entry.file) && judges(entry.file) && owes(entry)).map(({ file }) => file))
    return excepts.filter(file => !owing.has(file))
  })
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
