import type TS from 'typescript'

export type MutantKind = 'code' | 'regex'

export interface Gap { start: number, end: number, kind: MutantKind }

export interface Mutant {
  operator: string
  kind: MutantKind
  line: number
  start: number
  end: number
  was: string
  text: string
  gap: Gap
}

interface Edit { operator: string, start: number, end: number, text: string }
type Emit = (operator: string, start: number, end: number, text: string) => void
interface Span { start: number, end: number }
interface Pattern { from: number, to: number, holes: readonly Span[] }

export const DROP_BRANCH = 'regex:drop-branch'
export const DROP_OPTIONAL_GROUP = 'regex:drop-optional-group'

const PLAIN_CODE = 'target.ts'
const CODE_WITH_JSX = 'target.tsx'
const MAY_HOLD_JSX = /\.(?:[jt]sx|js)$/
const REGEX_OPERATOR = 'regex:'
const RAW_TAG = 'String.raw'
const OPTIONAL = /^(?:\?|\*|\{0,\d*\})/
const QUANTIFIER = /^(?:[?*+]|\{\d+(?:,\d*)?\})\??/
const GROUP_OPEN = /^\((?:\?(?::|<?[=!]|<\w+>))?/
const CLASS = /^\[(?:\\.|[^\\\]])*\]/s
const HOLE_OPEN = '${'
const HUNK = /^@@ -\S+ \+(\d+)(?:,(\d+))? @@/gm

const SWAPPED: Readonly<Record<string, string>> = { '===': '!==', '!==': '===', '&&': '||', '||': '&&', '<': '<=', '<=': '<', '>': '>=', '>=': '>', '+': '-', '-': '+', '??': '&&' }
const DROPPED_CALLS = new Set(['filter', 'sort', 'reverse', 'trim', 'slice', 'toLowerCase', 'toUpperCase', 'replace'])
const SWAPPED_CALLS: Readonly<Record<string, string>> = { some: 'every', every: 'some', max: 'min', min: 'max' }

export function changedLines(diff: string): Set<number> {
  return new Set([...diff.matchAll(HUNK)].flatMap(([, first, count]) => Array.from({ length: Number(count ?? 1) }, (_, at) => Number(first) + at)))
}

export function everyLine(source: string): Set<number> {
  return new Set(source.split('\n').map((_, at) => at + 1))
}

export function applied(source: string, edit: Pick<Mutant, 'start' | 'end' | 'text'>): string {
  return source.slice(0, edit.start) + edit.text + source.slice(edit.end)
}

export function mutatePattern(source: string, { from, to, holes }: Pattern, emit: Emit): void {
  const rest = (at: number): string => source.slice(at, to)

  function atomAt(at: number): { end: number, group: boolean } {
    const hole = holes.find(entry => entry.start === at)
    if (hole !== undefined)
      return { end: hole.end, group: true }
    if (source[at] === '\\')
      return { end: at + 2, group: false }
    if (source[at] === '[')
      return { end: at + CLASS.exec(rest(at))![0].length, group: false }
    if (source[at] === '(')
      return { end: alternation(at + GROUP_OPEN.exec(rest(at))![0].length) + 1, group: true }
    return { end: at + 1, group: false }
  }

  function dropBranches(branches: readonly Span[]): void {
    if (branches.length < 2)
      return
    branches.forEach(({ start, end }, index) => {
      const last = index === branches.length - 1
      emit(DROP_BRANCH, last ? start - 1 : start, last ? end : end + 1, '')
    })
  }

  function alternation(begin: number): number {
    const branches: Span[] = []
    let start = begin
    let at = begin
    while (at < to && source[at] !== ')') {
      if (source[at] === '|') {
        branches.push({ start, end: at })
        at += 1
        start = at
        continue
      }
      const { end, group } = atomAt(at)
      const quantifier = QUANTIFIER.exec(rest(end))?.[0] ?? ''
      if (group && OPTIONAL.test(quantifier))
        emit(DROP_OPTIONAL_GROUP, at, end + quantifier.length, '')
      at = end + quantifier.length
    }
    dropBranches([...branches, { start, end: at }])
    return at
  }

  alternation(from)
}

function isPattern(source: string, { from, to, holes }: Pattern): boolean {
  let text = ''
  let at = from
  for (const hole of holes) {
    text += `${source.slice(at, hole.start)}x`
    at = hole.end
  }
  try {
    return new RegExp(text + source.slice(at, to)) instanceof RegExp
  }
  catch {
    return false
  }
}

export class MutantGenerator {
  constructor(private readonly ts: typeof TS) {}

  static async load(typescript: () => Promise<typeof TS> = async () => (await import('typescript')).default): Promise<MutantGenerator> {
    return new MutantGenerator(await typescript())
  }

  mutantsOf(source: string, lines: ReadonlySet<number>, name = PLAIN_CODE): Mutant[] {
    const file = this.parsed(source, MAY_HOLD_JSX.test(name) ? CODE_WITH_JSX : PLAIN_CODE)
    const changed = this.editsOf(file).map(edit => this.mutantOf(file, edit)).filter(mutant => lines.has(mutant.line))
    return [...changed.filter(mutant => mutant.kind === 'code'), ...changed.filter(mutant => mutant.kind === 'regex')]
  }

  mutantAt(source: string, edit: Edit): Mutant {
    return this.mutantOf(this.parsed(source), edit)
  }

  private parsed(source: string, name = PLAIN_CODE): TS.SourceFile {
    return this.ts.createSourceFile(name, source, this.ts.ScriptTarget.Latest)
  }

  private mutantOf(file: TS.SourceFile, edit: Edit): Mutant {
    const { operator, start, end, text } = edit
    return {
      operator,
      kind: operator.startsWith(REGEX_OPERATOR) ? 'regex' : 'code',
      line: file.getLineAndCharacterOfPosition(start).line + 1,
      start,
      end,
      was: file.text.slice(start, end),
      text,
      gap: this.gapOf(file, edit),
    }
  }

  private gapOf(file: TS.SourceFile, edit: Span): Gap {
    let gap: Gap = { start: 0, end: file.getEnd(), kind: 'code' }
    const visit = (node: TS.Node): void => {
      const start = node.getStart(file)
      if (gap.kind === 'regex' || start > edit.start || node.getEnd() < edit.end)
        return
      if (this.patternOf(node, file) !== null)
        gap = { start, end: node.getEnd(), kind: 'regex' }
      else if (this.isOneThing(node))
        gap = { start, end: node.getEnd(), kind: 'code' }
      this.ts.forEachChild(node, visit)
    }
    this.ts.forEachChild(file, visit)
    return gap
  }

  private isOneThing(node: TS.Node): boolean {
    return (this.ts.isStatement(node) && !this.ts.isBlock(node)) || this.ts.isClassElement(node)
  }

  private editsOf(file: TS.SourceFile): Edit[] {
    const { ts } = this
    const edits: Edit[] = []
    const emit: Emit = (operator, start, end, text) => {
      if (file.text.slice(start, end) !== text)
        edits.push({ operator, start, end, text })
    }
    const visit = (node: TS.Node): void => {
      if (ts.isImportDeclaration(node) || ts.isTypeNode(node) || ts.isInterfaceDeclaration(node))
        return
      const pattern = this.patternOf(node, file)
      if (pattern === null)
        this.mutateCode(node, file, emit)
      else
        mutatePattern(file.text, pattern, emit)
      ts.forEachChild(node, visit)
    }
    visit(file)
    return edits
  }

  private patternOf(node: TS.Node, file: TS.SourceFile): Pattern | null {
    const { ts } = this
    if (ts.isRegularExpressionLiteral(node))
      return { from: node.getStart(file) + 1, to: node.getStart(file) + node.text.lastIndexOf('/'), holes: [] }
    if (!ts.isTaggedTemplateExpression(node) || node.tag.getText(file) !== RAW_TAG)
      return null
    const { template } = node
    const pattern = { from: template.getStart(file) + 1, to: template.getEnd() - 1, holes: ts.isTemplateExpression(template) ? this.holesOf(template, file) : [] }
    return isPattern(file.text, pattern) ? pattern : null
  }

  private holesOf({ head, templateSpans }: TS.TemplateExpression, file: TS.SourceFile): Span[] {
    return templateSpans.map((span, index) => ({
      start: (index === 0 ? head : templateSpans[index - 1]!.literal).getEnd() - HOLE_OPEN.length,
      end: span.literal.getStart(file) + 1,
    }))
  }

  private isText(node: TS.Node): boolean {
    const { ts } = this
    return ts.isStringLiteralLike(node) || ts.isTemplateExpression(node) || (ts.isBinaryExpression(node) && (this.isText(node.left) || this.isText(node.right)))
  }

  private mutateCode(node: TS.Node, file: TS.SourceFile, emit: Emit): void {
    const { ts } = this
    const start = (part: TS.Node): number => part.getStart(file)
    if (ts.isBinaryExpression(node)) {
      const sign = node.operatorToken.getText(file)
      const swapped = SWAPPED[sign]
      if (swapped !== undefined && !(sign === '+' && this.isText(node)))
        emit(`code:${sign}`, start(node.operatorToken), node.operatorToken.getEnd(), swapped)
    }
    this.mutateCondition(node, file, emit)
    if (ts.isExpressionStatement(node))
      emit('code:drop-statement', start(node), node.getEnd(), ';')
    if (ts.isPrefixUnaryExpression(node) && node.operator === ts.SyntaxKind.ExclamationToken)
      emit('code:drop-not', start(node), start(node.operand), '')
    if (node.kind === ts.SyntaxKind.TrueKeyword || node.kind === ts.SyntaxKind.FalseKeyword)
      emit('code:boolean', start(node), node.getEnd(), node.kind === ts.SyntaxKind.TrueKeyword ? 'false' : 'true')
    if (ts.isNumericLiteral(node))
      emit('code:number', start(node), node.getEnd(), String(Number(node.text) + 1))
    if (ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression)) {
      const { name, expression } = node.expression
      if (DROPPED_CALLS.has(name.text))
        emit('code:drop-call', expression.getEnd(), node.getEnd(), '')
      if (Object.hasOwn(SWAPPED_CALLS, name.text))
        emit('code:swap-call', start(name), name.getEnd(), SWAPPED_CALLS[name.text]!)
    }
  }

  private mutateCondition(node: TS.Node, file: TS.SourceFile, emit: Emit): void {
    const { ts } = this
    const loops = ts.isWhileStatement(node)
    const condition = ts.isIfStatement(node) || loops ? node.expression : ts.isConditionalExpression(node) ? node.condition : null
    if (condition === null)
      return
    if (!loops)
      emit('code:condition-true', condition.getStart(file), condition.getEnd(), 'true')
    emit('code:condition-false', condition.getStart(file), condition.getEnd(), 'false')
  }
}
