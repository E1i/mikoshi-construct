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

function startsInHunk(hunk: string, side: PatchSide, names: PortNames): PortStart[] {
  const header = HUNK_HEADER.exec(hunk)?.groups
  const first = Number(side === '+' ? header?.after : header?.before)
  const marks = hunk.split('\n').map(line => line[0]).filter(mark => mark === ' ' || mark === side)
  const text = sideText(hunk, side)
  const lines = text.split('\n')
  const lineAt = (index: number): number => text.slice(0, index).split('\n').length - 1
  return [...text.matchAll(CALLED_PATH)].flatMap((match) => {
    const { lead, path } = match.groups as { lead: string, path: string }
    const from = lineAt(match.index)
    const to = lineAt(match.index + match[0].length)
    if (!marks.slice(from, to + 1).includes(side) || !startsProgram(lead, path.replace(/[\s?!]/g, ''), names))
      return []
    const held = lines.slice(from, to + 1).map(line => line.trim()).join(' ')
    return [{ form: PORT_START, text: held, line: held, at: first + from }]
  })
}

export function portStartsOn(hunks: readonly string[], side: PatchSide): PortStart[] {
  const names = portNamesIn(hunks.map(hunk => sideText(hunk, side)).join('\n'))
  return hunks.flatMap(hunk => startsInHunk(hunk, side, names))
}
