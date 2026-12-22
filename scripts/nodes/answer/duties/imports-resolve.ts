import { existsSync, readFileSync, statSync } from 'node:fs'
import path from 'node:path'

interface UnresolvedImport {
  file: string
  specifier: string
  missing: string
}

const CODE_FILE = /\.(?:[cm]?ts|tsx|[cm]?js)$/
const MATERIALIZED_ELSEWHERE = 'templates/'
const IDENTIFIER_CHAR = /[\w$]/
const REGEX_MAY_FOLLOW = /[(,=:[!&|?{};+\-*%<>~^]/
const KEYWORDS_BEFORE_REGEX = new Set(['return', 'typeof', 'instanceof', 'in', 'of', 'new', 'delete', 'void', 'throw', 'case', 'do', 'else', 'yield', 'await'])
const RELATIVE = /^\.\.?\//
const SPECIFIER_AFTER = new Set(['from', 'import'])

const SOURCE_TWINS: Record<string, readonly string[]> = {
  '.js': ['.ts', '.tsx'],
  '.jsx': ['.tsx'],
  '.mjs': ['.mts'],
  '.cjs': ['.cts'],
}

const EXTENSIONLESS_TWINS = ['.ts', '.tsx', '.js', '/index.ts', '/index.js']

interface Token {
  kind: 'word' | 'string' | 'punct'
  text: string
}

class SourceScanner {
  private at = 0
  private readonly tokens: Token[] = []
  private readonly braces: ('code' | 'template')[] = []
  private readonly source: string

  constructor(source: string) {
    this.source = source
  }

  scan(): Token[] {
    while (this.at < this.source.length)
      this.step()
    return this.tokens
  }

  private step(): void {
    const char = this.source[this.at]!
    const next = this.source[this.at + 1]
    if (/\s/.test(char))
      this.at += 1
    else if (char === '/' && next === '/')
      this.skipUntil('\n')
    else if (char === '/' && next === '*')
      this.at = this.endOf('*/', this.at + 2)
    else if (char === '\'' || char === '"')
      this.tokens.push({ kind: 'string', text: this.quoted(char) })
    else if (char === '`')
      this.template(this.at + 1)
    else if (char === '/' && this.regexMayStart())
      this.regex()
    else if (IDENTIFIER_CHAR.test(char))
      this.word()
    else
      this.punct(char)
  }

  private skipUntil(end: string): void {
    const found = this.source.indexOf(end, this.at)
    this.at = found === -1 ? this.source.length : found
  }

  private endOf(end: string, from: number): number {
    const found = this.source.indexOf(end, from)
    return found === -1 ? this.source.length : found + end.length
  }

  private quoted(quote: string): string {
    let text = ''
    this.at += 1
    while (this.at < this.source.length && this.source[this.at] !== quote && this.source[this.at] !== '\n') {
      if (this.source[this.at] === '\\')
        this.at += 1
      text += this.source[this.at] ?? ''
      this.at += 1
    }
    this.at += 1
    return text
  }

  private template(from: number): void {
    this.at = from
    while (this.at < this.source.length) {
      const char = this.source[this.at]
      if (char === '\\') {
        this.at += 2
        continue
      }
      if (char === '`') {
        this.at += 1
        this.tokens.push({ kind: 'punct', text: '`' })
        return
      }
      if (char === '$' && this.source[this.at + 1] === '{') {
        this.at += 2
        this.braces.push('template')
        return
      }
      this.at += 1
    }
  }

  private regexMayStart(): boolean {
    const last = this.tokens.at(-1)
    if (last === undefined)
      return true
    if (last.kind === 'word')
      return KEYWORDS_BEFORE_REGEX.has(last.text)
    return last.kind === 'punct' && REGEX_MAY_FOLLOW.test(last.text)
  }

  private regex(): void {
    let inClass = false
    this.at += 1
    while (this.at < this.source.length && this.source[this.at] !== '\n') {
      const char = this.source[this.at]
      if (char === '\\')
        this.at += 1
      else if (char === '[')
        inClass = true
      else if (char === ']')
        inClass = false
      else if (char === '/' && !inClass)
        break
      this.at += 1
    }
    this.at += 1
    while (this.at < this.source.length && IDENTIFIER_CHAR.test(this.source[this.at]!))
      this.at += 1
    this.tokens.push({ kind: 'punct', text: '/regex/' })
  }

  private word(): void {
    const start = this.at
    while (this.at < this.source.length && IDENTIFIER_CHAR.test(this.source[this.at]!))
      this.at += 1
    this.tokens.push({ kind: 'word', text: this.source.slice(start, this.at) })
  }

  private punct(char: string): void {
    this.at += 1
    if (char === '{')
      this.braces.push('code')
    if (char === '}' && this.braces.pop() === 'template') {
      this.template(this.at)
      return
    }
    this.tokens.push({ kind: 'punct', text: char })
  }
}

function relativeSpecifiersIn(source: string): string[] {
  const tokens = new SourceScanner(source).scan()
  return tokens.flatMap((token, index) => {
    const before = tokens[index - 1]
    const relative = token.kind === 'string' && RELATIVE.test(token.text)
    const afterKeyword = before?.kind === 'word' && SPECIFIER_AFTER.has(before.text)
    return relative && afterKeyword ? [token.text] : []
  })
}

function isFile(file: string): boolean {
  return existsSync(file) && statSync(file).isFile()
}

function candidatesOf(target: string): string[] {
  const extension = path.extname(target)
  if (extension === '')
    return [target, ...EXTENSIONLESS_TWINS.map(twin => `${target}${twin}`)]
  return [target, ...(SOURCE_TWINS[extension] ?? []).map(twin => `${target.slice(0, -extension.length)}${twin}`)]
}

function judged(worktree: string, file: string): boolean {
  return CODE_FILE.test(file) && !file.startsWith(MATERIALIZED_ELSEWHERE) && isFile(path.join(worktree, file))
}

function unresolvedImportsOf(worktree: string, changed: readonly string[]): UnresolvedImport[] {
  return [...new Set(changed)].filter(file => judged(worktree, file)).flatMap((file) => {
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
