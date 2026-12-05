import { existsSync, readFileSync, statSync } from 'node:fs'
import path from 'node:path'

export interface UnresolvedImport {
  file: string
  specifier: string
  missing: string
}

const CODE_FILE = /\.(?:[cm]?ts|tsx|[cm]?js)$/
const TEMPLATE_LITERAL = /`(?:\\[\s\S]|[^\\`])*`/g
const BLOCK_COMMENT = /\/\*[\s\S]*?\*\//g
const LINE_COMMENT = /^\s*\/\/.*$/gm
const FROM_CLAUSE = /\bfrom\s*['"](\.\.?\/[^'"\n]+)['"]/g
const SIDE_EFFECT_IMPORT = /\bimport\s*['"](\.\.?\/[^'"\n]+)['"]/g

const SOURCE_TWINS: Record<string, readonly string[]> = {
  '.js': ['.ts', '.tsx'],
  '.jsx': ['.tsx'],
  '.mjs': ['.mts'],
  '.cjs': ['.cts'],
}

const EXTENSIONLESS_TWINS = ['.ts', '.tsx', '.js', '/index.ts', '/index.js']

function isFile(file: string): boolean {
  return existsSync(file) && statSync(file).isFile()
}

function relativeSpecifiersIn(source: string): string[] {
  const code = source.replace(BLOCK_COMMENT, '').replace(LINE_COMMENT, '').replace(TEMPLATE_LITERAL, '``')
  return [...code.matchAll(FROM_CLAUSE), ...code.matchAll(SIDE_EFFECT_IMPORT)].map(match => match[1]!)
}

function candidatesOf(target: string): string[] {
  const extension = path.extname(target)
  if (extension === '')
    return [target, ...EXTENSIONLESS_TWINS.map(twin => `${target}${twin}`)]
  const stem = target.slice(0, -extension.length)
  return [target, ...(SOURCE_TWINS[extension] ?? []).map(twin => `${stem}${twin}`)]
}

function unresolvedImportsOf(worktree: string, changed: readonly string[]): UnresolvedImport[] {
  return [...new Set(changed)].filter(file => CODE_FILE.test(file) && isFile(path.join(worktree, file))).flatMap((file) => {
    const directory = path.dirname(path.join(worktree, file))
    return relativeSpecifiersIn(readFileSync(path.join(worktree, file), 'utf8'))
      .filter(specifier => !candidatesOf(path.resolve(directory, specifier)).some(isFile))
      .map(specifier => ({ file, specifier, missing: path.relative(worktree, path.resolve(directory, specifier)) }))
  })
}

export function unresolvedImportQuestion(worktree: string, changed: readonly string[]): string | null {
  const unresolved = unresolvedImportsOf(worktree, changed)
  if (unresolved.length === 0)
    return null
  const named = unresolved.map(each => `${each.file} imports '${each.specifier}', and ${each.missing} is not in the tree`).join('; ')
  return `the answer's changed files import modules the tree does not hold: ${named}; the bus pushed nothing: create each missing module within the card's touches or drop the import`
}
