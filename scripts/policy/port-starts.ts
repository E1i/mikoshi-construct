export type PatchSide = '-' | '+'

export interface ImportBinding {
  imported: string
  local: string
}

export interface PortStart {
  form: string
  text: string
  line: string
  at: number
  start: string
}

interface StartReading {
  end: number
  expressions: readonly [program: string, args: string] | null
}

interface PortNames {
  functions: ReadonlySet<string>
  receivers: ReadonlySet<string>
}

export const PORT_START = 'a start through the program port'
const FROM_PORT = /\bfrom\s*["'][^"']*\bchild-process(?:\.[jt]s)?["']/g
const IMPORT_KEYWORD = 'import'
const TYPE_KEYWORD = /\btype\s+(?=[\w${*])/g
const START_FUNCTION = 'outputOf'
const START_OBJECT = 'processPrograms'
const START_TYPE = 'Programs'
const START_METHODS: ReadonlySet<string> = new Set(['run', 'runInTerminal', 'start'])
const CALLED_PATH = /(?<![\w$#.])(?<lead>\.{0,3})(?<path>[\w$#]+(?:\s*[?!]?\.\s*[\w$#]+)*)\s*(?:\?\.\s*)?\(/g
const NOT_CODE = /\/\*[\s\S]*?(?:\*\/|$)|\/\/[^\n]*|(?<![^\n])[ \t]*\*[^\n]*|"(?:[^"\\\n]|\\.)*"|'(?:[^'\\\n]|\\.)*'|`(?:[^`\\]|\\[\s\S])*(?:`|$)/g
const HUNK_HEADER = /^@@ -(?<before>\d+)(?:,\d+)? \+(?<after>\d+)/
const KEY_SEPARATOR = '\u0000'
const LEFT_AFTER_TEXT = /["'`/]/
const LINE_READ_AS_COMMENT = /^\s*\*/m
const PLAIN_SUBSTITUTION = /\$\{(?:[^{}`'"/]|'[^'\\\n{}`]*'|"[^"\\\n{}`]*")*\}/g

export function sideText(hunk: string, side: PatchSide): string {
  return hunk.split('\n').filter(line => line[0] === ' ' || line[0] === side).map(line => line.slice(1)).join('\n')
}

export function codeLinesOf(text: string): string[] {
  return text.replace(NOT_CODE, held => held.replace(/[^\n]/g, ' ')).split('\n')
}

export function importClausesOf(text: string, from: RegExp): string[] {
  return [...text.matchAll(from)].map((match) => {
    const head = text.slice(0, match.index)
    const start = head.lastIndexOf(IMPORT_KEYWORD)
    return start === -1 ? '' : head.slice(start + IMPORT_KEYWORD.length).trim()
  })
}

export function importBindingsOf(clause: string): ImportBinding[] {
  const bindings: ImportBinding[] = []
  const named = /\{(?<names>[^}]*)\}/.exec(clause)
  for (const entry of (named?.groups?.names ?? '').split(',')) {
    const name = entry.trim()
    if (name !== '' && !name.startsWith('type ')) {
      const [imported, local] = name.split(/\s+as\s+/)
      bindings.push({ imported: imported!, local: local ?? imported! })
    }
  }
  const namespace = /\*\s*as\s+(?<local>[\w$]+)/.exec(clause)
  if (namespace !== null)
    bindings.push({ imported: '*', local: namespace.groups!.local! })
  const fallback = /^\s*(?<local>[\w$]+)\s*(?:,|$)/.exec(clause)
  if (fallback !== null)
    bindings.push({ imported: 'default', local: fallback.groups!.local! })
  return bindings
}

function anyOf(names: readonly string[]): string {
  return `(?:${names.map(name => name.replace(/[$.]/g, '\\$&')).join('|')})(?![\\w$])`
}

function namesMatching(text: string, pattern: string): string[] {
  return [...text.matchAll(new RegExp(pattern, 'g'))].map(match => match.groups!.name!)
}

function portNamesIn(text: string): PortNames {
  const bindings = importClausesOf(text, FROM_PORT).flatMap(clause => importBindingsOf(clause.replace(TYPE_KEYWORD, '')))
  const localsOf = (imported: string): string[] => bindings.flatMap(binding =>
    binding.imported === imported ? [binding.local] : binding.imported === '*' ? [`${binding.local}.${imported}`] : [])
  const objects = localsOf(START_OBJECT)
  const typed = namesMatching(text, `(?<name>[\\w$#]+)\\s*[?!]?\\s*:\\s*${anyOf([START_TYPE, ...localsOf(START_TYPE)])}(?!\\s*\\[)`)
  const given = `=\\s*(?:[\\w$.?!#]+\\s*(?:\\?\\?|\\|\\|)\\s*)?${anyOf(objects)}(?!\\s*[?!]?\\.|\\s*\\()`
  const annotatedOrRenamed = `(?<name>[\\w$#]+)\\s*(?::[^=;,(){}]*)?${given}`
  const besideTheDefault = `(?<name>[\\w$#]+)\\s*${given}`
  const defaulted = objects.length === 0 ? [] : [annotatedOrRenamed, besideTheDefault].flatMap(pattern => namesMatching(text, pattern))
  return {
    functions: new Set(localsOf(START_FUNCTION)),
    receivers: new Set([...objects.map(name => name.split('.').at(-1)!), ...typed, ...defaulted]),
  }
}

function startsProgram(lead: string, path: string, names: PortNames): boolean {
  const segments = path.split('.')
  const method = segments.at(-1)!
  const receiver = segments.at(-2)
  return (lead !== '.' && names.functions.has(path)) || (receiver !== undefined && START_METHODS.has(method) && names.receivers.has(receiver))
}

function argumentEndsFrom(code: string, open: number): { ends: number[], close: number | null } {
  const ends: number[] = []
  let depth = 0
  for (let index = open; index < code.length; index += 1) {
    const char = code[index]!
    if ('([{'.includes(char))
      depth += 1
    else if (')]}'.includes(char))
      depth -= 1
    if (depth < 0)
      return { ends: [...ends, index], close: index }
    if (depth === 0 && char === ',')
      ends.push(index)
  }
  return { ends, close: null }
}

function bracketsAreCertain(text: string, code: string): boolean {
  const templates = [...text.matchAll(NOT_CODE)].map(([held]) => held).filter(held => held.startsWith('`'))
  return !LEFT_AFTER_TEXT.test(code) && !LINE_READ_AS_COMMENT.test(text) && !templates.some(held => held.replace(PLAIN_SUBSTITUTION, '').includes('${'))
}

function withoutIndentation(expression: string): string {
  return expression.includes('`') ? expression.trim() : expression.split('\n').map(line => line.trim()).join('\n').trim()
}

function startReadingFrom(text: string, code: string, open: number): StartReading {
  const { ends, close } = argumentEndsFrom(code, open)
  const certainTo = (end: number): boolean => bracketsAreCertain(text.slice(open, end), code.slice(open, end))
  const programEnd = ends[0]
  const end = ends[1] ?? close
  if (programEnd === undefined || end === null || !certainTo(end))
    return { end: text.length, expressions: null }
  const read = code.slice(open, end)
  if (read.includes('<') || read.trimStart().startsWith('...'))
    return { end: close !== null && certainTo(close) ? close : text.length, expressions: null }
  return { end, expressions: [withoutIndentation(text.slice(open, programEnd)), withoutIndentation(text.slice(programEnd + 1, end))] }
}

function opensAndClosesAsOften(line: string): boolean {
  return line.split('(').length === line.split(')').length
}

function mentionReadingFrom(text: string, from: number, open: number): StartReading {
  const line = text.slice(from).split('\n', 1)[0]!
  return { end: line.split('(').length > line.split(')').length ? text.length : open, expressions: null }
}

function startsInHunk(hunk: string, side: PatchSide, names: PortNames): PortStart[] {
  const header = HUNK_HEADER.exec(hunk)?.groups
  const first = Number(side === '+' ? header?.after : header?.before)
  const marks = hunk.split('\n').map(line => line[0])
  const shown = marks.flatMap((mark, index) => mark === ' ' || mark === side ? [index] : [])
  const text = sideText(hunk, side)
  const code = codeLinesOf(text).join('\n')
  const lines = text.split('\n')
  const lineAt = (index: number): number => text.slice(0, index).split('\n').length - 1
  const changedBetween = (from: number, to: number): boolean => marks.slice(shown[from], shown[to]! + 1).some(mark => mark === '+' || mark === '-')
  return [...text.matchAll(CALLED_PATH)].flatMap((match) => {
    const { lead, path } = match.groups as { lead: string, path: string }
    const callee = path.replace(/[\s?!]/g, '')
    if (!startsProgram(lead, callee, names))
      return []
    const open = match.index + match[0].length
    const from = lineAt(match.index)
    const to = lineAt(open)
    const inCode = code[open - 1] === '('
    const { end, expressions } = inCode ? startReadingFrom(text, code, open) : mentionReadingFrom(text, match.index, open)
    if (!changedBetween(from, lineAt(end)))
      return []
    const linesTo = (last: number): string => lines.slice(from, last + 1).map(line => line.trim()).join(' ')
    const held = linesTo(to)
    const line = expressions === null ? linesTo(lineAt(end)) : held
    const pairedBy = expressions ?? (!inCode && opensAndClosesAsOften(held) ? [held] : [`unread on ${side}`])
    return [{ form: PORT_START, text: held, line, at: first + from, start: [PORT_START, callee.split('.').at(-1)!, ...pairedBy].join(KEY_SEPARATOR) }]
  })
}

export function unpairedCalls<Call>(calls: readonly Call[], others: readonly Call[], keyOf: (call: Call) => string): Call[] {
  const held = new Map<string, number>()
  for (const other of others)
    held.set(keyOf(other), (held.get(keyOf(other)) ?? 0) + 1)
  return calls.filter((call) => {
    const left = held.get(keyOf(call)) ?? 0
    held.set(keyOf(call), left - 1)
    return left <= 0
  })
}

export function portStartsOn(hunks: readonly string[], side: PatchSide): PortStart[] {
  const names = portNamesIn(hunks.map(hunk => sideText(hunk, side)).join('\n'))
  return hunks.flatMap(hunk => startsInHunk(hunk, side, names))
}
