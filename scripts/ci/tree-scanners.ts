import type TS from 'typescript'
import { createRequire } from 'node:module'
import path from 'node:path'

const WALKS_A_TREE = /\b(?:readdirSync|globSync)\b|['"`]ls-files['"`]/
const ROOT_JOINED_TO_A_TREE = /\b\w*(?:[Rr]oot|ROOT|dirname)\b[^)\n]*['"`](?:src|scripts)(?:\/[\w-]+)*['"`](?:,\s*['"`][\w-]+['"`])*\)/
const LIST_OF_ROOTS = /\b\w*ROOTS\s*=\s*\[[^\]\n]*['"`](?:src|scripts)(?:\/[\w-]+)*['"`]/
const ITERATED_TREE_NAMES = /\[[^\]\n]*['"`](?:src|scripts)['"`][^\]\n]*\]\.(?:flatMap|map|forEach|filter|some|every)\(/

export function namesATree(text: string): boolean {
  return ROOT_JOINED_TO_A_TREE.test(text) || LIST_OF_ROOTS.test(text) || ITERATED_TREE_NAMES.test(text)
}

export function walksATree(text: string): boolean {
  return WALKS_A_TREE.test(text)
}

export function scansATree(text: string): boolean {
  return walksATree(text) && namesATree(text)
}

type FunctionNode = TS.FunctionDeclaration | TS.FunctionExpression | TS.ArrowFunction | TS.MethodDeclaration | TS.ConstructorDeclaration | TS.AccessorDeclaration
type Unit = FunctionNode | TS.ClassLikeDeclaration | TS.SourceFile | TS.Expression

interface Parameter { owner: FunctionNode, index: number }

interface Place {
  inRepository: boolean
  untracked: boolean
  ofGit: boolean
  relative: boolean
  parameters: readonly Parameter[]
  startsAt: readonly Parameter[]
}

type Declared
  = | { kind: 'parameter', owner: FunctionNode, index: number }
    | { kind: 'value', expression: TS.Expression | undefined }
    | { kind: 'member-of', expression: TS.Expression }
    | { kind: 'callable', unit: FunctionNode | TS.ClassLikeDeclaration }
    | { kind: 'imported', specifier: string, name: string }

const ELSEWHERE: Place = { inRepository: false, untracked: false, ofGit: false, relative: false, parameters: [], startsAt: [] }
const REPOSITORY: Place = { ...ELSEWHERE, inRepository: true }
const RELATIVE: Place = { ...ELSEWHERE, relative: true }
const UNTRACKED: Place = { ...ELSEWHERE, untracked: true }
const OF_GIT: Place = { ...UNTRACKED, ofGit: true }

const EVERY_EXPORT = '*'
const UNTRACKED_SEGMENT = /(?:^|\/)(?:[\w.-]*fixture[\w.-]*|node_modules|dist|\.git|\.construct)(?:\/|$)/
const GIT_FOLDER = /(?:^|\/)\.git(?:\/|$)/
const NOT_A_RELATIVE_PATH = /^(?:[/~\-]|[a-z][\w+.-]*:)|[\n<>|{}*]/
const LOOKS_ONLY: ReadonlySet<string> = new Set(['existsSync', 'statSync', 'lstatSync'])
const READS: ReadonlySet<string> = new Set(['readFileSync', 'readFile', 'readdirSync', 'readdir', 'opendirSync', 'opendir', 'globSync', 'glob', 'createReadStream', 'cpSync', 'copyFileSync', 'cp', 'copyFile', ...LOOKS_ONLY])
const MATCHES_A_PATTERN: ReadonlySet<string> = new Set(['globSync', 'glob'])
const WILDCARD = /[*{}]/g
const FILE_MODULES: ReadonlySet<string> = new Set(['node:fs', 'fs', 'node:fs/promises', 'fs/promises'])
const KEEPS_THE_PLACE: ReadonlySet<string> = new Set(['join', 'resolve', 'dirname', 'normalize', 'fileURLToPath', 'pathToFileURL', 'realpathSync', 'repositoryRoot', 'String', 'URL', 'freeze'])
const OF_ITS_ITEMS: ReadonlySet<string> = new Set(['map', 'flatMap', 'filter', 'forEach', 'some', 'every', 'find', 'sort', 'toSorted', 'slice', 'concat', 'flat', 'at', 'values'])
const LISTS_TRACKED_FILES: ReadonlySet<string> = new Set(['ls-files', 'ls-tree'])
const STARTS_A_PROGRAM: ReadonlySet<string> = new Set(['execFileSync', 'spawnSync', 'execFile', 'spawn'])
const ONLY_COMPARES = 'expect'
const HOLDS_A_VALUE: readonly ((ts: typeof TS, node: TS.Node) => boolean)[] = [
  (ts, node) => ts.isObjectLiteralExpression(node) || ts.isArrayLiteralExpression(node),
  (ts, node) => ts.isPropertyAssignment(node) || ts.isShorthandPropertyAssignment(node) || ts.isSpreadAssignment(node) || ts.isSpreadElement(node),
  (ts, node) => ts.isParenthesizedExpression(node) || ts.isAsExpression(node) || ts.isSatisfiesExpression(node) || ts.isNonNullExpression(node),
]
const OWN_FILE = 'import.meta.filename'
const MODULE_SUFFIX = /\.js$/

function joined(places: readonly Place[]): Place {
  if (places.some(place => place.untracked))
    return places.some(place => place.ofGit) ? OF_GIT : UNTRACKED
  return {
    inRepository: places.some(place => place.inRepository),
    untracked: false,
    ofGit: false,
    relative: places[0]?.relative ?? false,
    parameters: places.flatMap(place => place.parameters),
    startsAt: places[0]?.startsAt ?? [],
  }
}

function anyOf(places: readonly Place[]): Place {
  const tracked = places.filter(place => !place.untracked)
  if (tracked.length === 0)
    return places.length === 0 ? ELSEWHERE : UNTRACKED
  return {
    inRepository: tracked.some(place => place.inRepository),
    untracked: false,
    ofGit: false,
    relative: tracked.some(place => place.relative),
    parameters: tracked.flatMap(place => place.parameters),
    startsAt: tracked.flatMap(place => place.startsAt),
  }
}

function placeOfGiven(parameter: Parameter): Place {
  return { ...ELSEWHERE, parameters: [parameter], startsAt: [parameter] }
}

function oneOf(places: readonly Place[]): Place {
  return places.some(place => place.ofGit) ? OF_GIT : anyOf(places)
}

function placeOfText(text: string): Place {
  if (GIT_FOLDER.test(text))
    return OF_GIT
  if (UNTRACKED_SEGMENT.test(text))
    return UNTRACKED
  return text === '' || NOT_A_RELATIVE_PATH.test(text) ? ELSEWHERE : RELATIVE
}

function filledBy(place: Place, given: (parameter: Parameter) => Place): Place {
  const starts = place.startsAt.map(given).filter(start => !start.untracked)
  const { inRepository, untracked, ofGit, parameters } = joined([{ ...place, parameters: [] }, ...place.parameters.map(given)])
  return { inRepository, untracked, ofGit, parameters, relative: !untracked && (place.relative || starts.some(start => start.relative)), startsAt: starts.flatMap(start => start.startsAt) }
}

function isTracked(place: Place): boolean {
  return !place.untracked && (place.inRepository || place.relative)
}

interface Launch { unit: Unit, given: readonly Place[] }

interface Call extends Launch { isAConstant: boolean }

interface Read { place: Place, looksOnly: boolean }

interface Facts { reads: readonly Read[], calls: readonly Call[] }

interface Visit extends Launch { ofTheTest: boolean }

export type ModuleText = (file: string) => string | null

export class RepositoryReaders {
  private readonly ts = createRequire(import.meta.url)('typescript') as typeof TS
  private readonly sources = new Map<string, TS.SourceFile | null>()
  private readonly scopes = new WeakMap<TS.Node, Map<string, Declared>>()
  private readonly facts = new Map<Unit, Facts>()
  private readonly places = new Map<TS.Expression, Place>()
  private readonly moduleText: ModuleText

  constructor(moduleText: ModuleText) {
    this.moduleText = moduleText
  }

  judges(test: string): boolean {
    const source = this.sourceOf(test)
    const waiting: Visit[] = source === null ? [] : [{ unit: source, given: [], ofTheTest: true }]
    const seen = new Set<string>()
    for (let visit = waiting.pop(); visit !== undefined; visit = waiting.pop()) {
      const key = this.keyOf(visit)
      if (seen.has(key))
        continue
      seen.add(key)
      const { reads, calls } = this.factsOf(visit.unit)
      if (reads.some(({ place, looksOnly }) => (visit.ofTheTest || !looksOnly) && isTracked(this.filled(place, visit))))
        return true
      waiting.push(...calls.filter(call => visit.ofTheTest || !call.isAConstant).map(call => this.next(call, visit)))
    }
    return false
  }

  private next({ unit, given }: Launch, from: Visit): Visit {
    return { unit, given: given.map(place => this.filled(place, from)), ofTheTest: from.ofTheTest && unit.getSourceFile() === from.unit.getSourceFile() }
  }

  private filled(place: Place, { unit, given }: Visit): Place {
    const owner = this.ownerOf(unit)
    return filledBy(place, ({ owner: of, index }) => of === owner ? given[index] ?? ELSEWHERE : ELSEWHERE)
  }

  private keyOf({ unit, given, ofTheTest }: Visit): string {
    const bits = given.map(place => `${Number(place.inRepository)}${Number(place.untracked)}${Number(place.ofGit)}${Number(place.relative)}`).join()
    return `${unit.getSourceFile().fileName}:${unit.pos}:${unit.end}:${bits}:${ofTheTest}`
  }

  private sourceOf(file: string): TS.SourceFile | null {
    const known = this.sources.get(file)
    if (known !== undefined)
      return known
    const text = this.moduleText(file)
    const source = text === null ? null : this.ts.createSourceFile(file, text, this.ts.ScriptTarget.Latest, true)
    this.sources.set(file, source)
    return source
  }

  private moduleAt(from: TS.Node, specifier: string): TS.SourceFile | null {
    if (!specifier.startsWith('.'))
      return null
    const file = path.posix.join(path.posix.dirname(from.getSourceFile().fileName), specifier)
    const written = MODULE_SUFFIX.test(file) ? [file.replace(MODULE_SUFFIX, '.ts'), file] : [file]
    return written.map(candidate => this.sourceOf(candidate)).find(source => source !== null) ?? null
  }

  private factsOf(unit: Unit): Facts {
    const known = this.facts.get(unit)
    if (known !== undefined)
      return known
    const reads: Read[] = []
    const calls: Call[] = []
    const visit = (node: TS.Node): void => {
      if (this.ts.isTypeNode(node) || this.ts.isImportDeclaration(node) || this.ts.isInterfaceDeclaration(node) || this.ts.isTypeAliasDeclaration(node))
        return
      if (this.ts.isCallExpression(node) || this.ts.isNewExpression(node)) {
        const read = this.readOfCall(node)
        const called = read === undefined ? this.unitOf(node.expression) : undefined
        if (read !== undefined)
          reads.push({ place: read, looksOnly: LOOKS_ONLY.has(this.nameOf(node.expression)) })
        if (called !== undefined)
          calls.push({ unit: called, given: this.argumentsOf(called, [...(node.arguments ?? [])]), isAConstant: false })
      }
      else if (this.ts.isIdentifier(node) && this.isAReference(node)) {
        const held = this.unitBehind(node)
        const isAConstant = held !== undefined && !this.ts.isFunctionLike(held) && !this.ts.isClassLike(held)
        if (held !== undefined && (isAConstant || this.isHandedOver(node)))
          calls.push({ unit: held, given: [], isAConstant })
      }
      this.ts.forEachChild(node, visit)
    }
    visit(unit)
    const facts = { reads, calls }
    this.facts.set(unit, facts)
    return facts
  }

  private argumentsOf(unit: Unit, given: readonly TS.Expression[]): Place[] {
    return (this.ownerOf(unit)?.parameters ?? []).map((_, index) => this.argumentPlace({ owner: this.ownerOf(unit)!, index }, given))
  }

  private isAReference(node: TS.Identifier): boolean {
    const { parent } = node
    if (this.ts.isPropertyAccessExpression(parent))
      return parent.expression === node
    if (this.ts.isPropertyAssignment(parent))
      return parent.initializer === node
    if (this.ts.isCallExpression(parent) || this.ts.isNewExpression(parent))
      return parent.expression !== node
    return !(this.ts.isVariableDeclaration(parent) && parent.name === node) && !this.ts.isParameter(parent) && !this.ts.isFunctionDeclaration(parent) && !this.ts.isBindingElement(parent)
  }

  private isHandedOver(node: TS.Node, passed: ReadonlySet<TS.Node> = new Set()): boolean {
    const { ts } = this
    const { parent } = node
    if (ts.isTypeOfExpression(parent) || ts.isExpressionStatement(parent))
      return false
    if (ts.isCallExpression(parent) || ts.isNewExpression(parent))
      return this.nameOf(parent.expression) !== ONLY_COMPARES
    if (ts.isPropertyAccessExpression(parent))
      return ts.isCallExpression(parent.parent) && parent.parent.expression === parent ? true : this.isHandedOver(parent, passed)
    if (ts.isVariableDeclaration(parent) && ts.isIdentifier(parent.name))
      return !passed.has(parent) && this.usesOf(parent.name).some(use => this.isHandedOver(use, new Set([...passed, parent])))
    if (HOLDS_A_VALUE.some(holds => holds(ts, parent)))
      return this.isHandedOver(parent, passed)
    return true
  }

  private usesOf(name: TS.Identifier): TS.Identifier[] {
    const { ts } = this
    const uses: TS.Identifier[] = []
    const visit = (node: TS.Node): void => {
      if (ts.isIdentifier(node) && node !== name && node.text === name.text)
        uses.push(node)
      ts.forEachChild(node, visit)
    }
    visit(name.getSourceFile())
    return uses
  }

  private unitBehind(node: TS.Identifier): Unit | undefined {
    const target = this.targetOf(node)
    if (target?.kind === 'callable')
      return target.unit
    return target?.kind === 'value' ? target.expression : undefined
  }

  private readOfCall(call: TS.CallExpression | TS.NewExpression): Place | undefined {
    const given = [...(call.arguments ?? [])]
    if (this.isAFileRead(call.expression) && MATCHES_A_PATTERN.has(this.nameOf(call.expression)))
      return given[0] === undefined ? ELSEWHERE : this.placeOfAGlob(given[0], given[1])
    if (this.isAFileRead(call.expression))
      return given[0] === undefined || given[0].getText() === OWN_FILE ? ELSEWHERE : this.placeOf(given[0])
    return given.some(argument => this.namesATrackedList(argument)) ? this.placeOfAListing(call, given) : undefined
  }

  private placeOfAGlob(pattern: TS.Expression, options: TS.Expression | undefined): Place {
    const matched = this.placeOfAPattern(pattern)
    const held = options === undefined ? undefined : this.objectOf(options)
    const cwd = held === undefined ? undefined : this.memberOf(held, 'cwd')
    if (cwd === undefined || matched.untracked || matched.inRepository)
      return matched
    return this.placeOf(cwd)
  }

  private placeOfAPattern(pattern: TS.Expression): Place {
    const { ts } = this
    if (ts.isStringLiteralLike(pattern))
      return placeOfText(pattern.text.replaceAll(WILDCARD, '_'))
    if (ts.isArrayLiteralExpression(pattern))
      return anyOf(pattern.elements.map(element => this.placeOfAPattern(element)))
    if (ts.isTemplateExpression(pattern) && pattern.head.text !== '')
      return joined([placeOfText(pattern.head.text.replaceAll(WILDCARD, '_')), this.placeOf(pattern)])
    if (ts.isCallExpression(pattern) && KEEPS_THE_PLACE.has(this.nameOf(pattern.expression)))
      return joined(pattern.arguments.map(argument => this.placeOfAPattern(argument)))
    const target = ts.isIdentifier(pattern) ? this.targetOf(pattern) : undefined
    return target?.kind === 'value' && target.expression !== undefined ? this.placeOfAPattern(target.expression) : this.placeOf(pattern)
  }

  private nameOf(callee: TS.Expression): string {
    return this.ts.isPropertyAccessExpression(callee) ? callee.name.text : this.ts.isIdentifier(callee) ? callee.text : ''
  }

  private isAFileRead(callee: TS.Expression): boolean {
    if (!READS.has(this.nameOf(callee)))
      return false
    const home = this.ts.isPropertyAccessExpression(callee) ? callee.expression : callee
    const declared = this.ts.isIdentifier(home) ? this.declarationOf(home) : undefined
    return declared?.kind === 'imported' && FILE_MODULES.has(declared.specifier)
  }

  private namesATrackedList(argument: TS.Expression): boolean {
    if (this.ts.isStringLiteralLike(argument))
      return LISTS_TRACKED_FILES.has(argument.text)
    return this.ts.isArrayLiteralExpression(argument) && argument.elements.some(element => this.namesATrackedList(element))
  }

  private placeOfAListing(call: TS.CallExpression | TS.NewExpression, given: readonly TS.Expression[]): Place {
    const options = given.find(argument => this.ts.isObjectLiteralExpression(argument))
    const cwd = options === undefined ? undefined : this.memberOf(options, 'cwd')
    if (cwd !== undefined)
      return this.placeOf(cwd)
    const named = anyOf(given.filter(argument => argument !== options).flatMap(argument => this.ts.isArrayLiteralExpression(argument) ? [...argument.elements] : [argument]).map(argument => ({ ...this.placeOf(argument), relative: false })))
    if (named.inRepository || named.parameters.length > 0)
      return named
    if (this.ts.isIdentifier(call.expression) && STARTS_A_PROGRAM.has(call.expression.text))
      return given.some(argument => this.ts.isArrayLiteralExpression(argument) && argument.elements.some(element => this.ts.isStringLiteralLike(element) && element.text === '-C')) ? ELSEWHERE : REPOSITORY
    const unit = this.unitOf(call.expression)
    return unit !== undefined && this.namesTheRepository(unit) ? REPOSITORY : ELSEWHERE
  }

  private namesTheRepository(unit: Unit): boolean {
    let named = false
    const visit = (node: TS.Node): void => {
      named ||= this.ts.isIdentifier(node) && this.isAReference(node) && this.placeOf(node).inRepository
      if (!named)
        this.ts.forEachChild(node, visit)
    }
    visit(unit)
    return named
  }

  private withArguments(place: Place, unit: Unit, given: readonly TS.Expression[]): Place {
    const owner = this.ownerOf(unit)
    return filledBy(place, parameter => parameter.owner === owner ? this.argumentPlace(parameter, given) : placeOfGiven(parameter))
  }

  private argumentPlace({ owner, index }: Parameter, given: readonly TS.Expression[]): Place {
    const parameter = owner.parameters[index]!
    if (parameter.dotDotDotToken !== undefined)
      return joined(given.slice(index).map(argument => this.placeOf(argument)))
    const argument = given[index]
    if (argument !== undefined)
      return this.placeOf(argument)
    return parameter.initializer === undefined ? ELSEWHERE : this.placeOf(parameter.initializer)
  }

  private ownerOf(unit: Unit): FunctionNode | undefined {
    if (this.ts.isClassLike(unit))
      return unit.members.find(member => this.ts.isConstructorDeclaration(member))
    return this.ts.isFunctionLike(unit) ? unit as FunctionNode : undefined
  }

  private placeOf(expression: TS.Expression): Place {
    const known = this.places.get(expression)
    if (known !== undefined)
      return known
    this.places.set(expression, ELSEWHERE)
    const place = this.evaluated(expression)
    this.places.set(expression, place)
    return place
  }

  private evaluated(node: TS.Expression): Place {
    const { ts } = this
    if (ts.isStringLiteralLike(node))
      return placeOfText(node.text)
    if (ts.isTemplateExpression(node))
      return joined([...(node.head.text === '' ? [] : [placeOfText(node.head.text)]), ...node.templateSpans.flatMap(span => [this.placeOf(span.expression), ...(UNTRACKED_SEGMENT.test(span.literal.text) ? [UNTRACKED] : [])])])
    if (ts.isIdentifier(node))
      return this.placeOfName(node)
    if (ts.isParenthesizedExpression(node) || ts.isAsExpression(node) || ts.isSatisfiesExpression(node) || ts.isNonNullExpression(node) || ts.isAwaitExpression(node) || ts.isSpreadElement(node))
      return this.placeOf(node.expression)
    if (ts.isArrayLiteralExpression(node))
      return anyOf(node.elements.map(element => this.placeOf(element)))
    if (ts.isConditionalExpression(node))
      return oneOf([this.placeOf(node.whenTrue), this.placeOf(node.whenFalse)])
    if (ts.isBinaryExpression(node))
      return node.operatorToken.kind === ts.SyntaxKind.PlusToken ? joined([this.placeOf(node.left), this.placeOf(node.right)]) : anyOf([this.placeOf(node.left), this.placeOf(node.right)])
    if (ts.isPropertyAccessExpression(node))
      return this.placeOfMember(node)
    if (ts.isElementAccessExpression(node))
      return this.placeOf(node.expression)
    return ts.isCallExpression(node) || ts.isNewExpression(node) ? this.placeOfCall(node) : ELSEWHERE
  }

  private placeOfName(node: TS.Identifier): Place {
    const target = this.targetOf(node)
    if (target?.kind === 'parameter')
      return this.placeOfParameter(target)
    if (target?.kind === 'member-of')
      return this.placeOf(target.expression)
    return target?.kind === 'value' && target.expression !== undefined ? this.placeOf(target.expression) : ELSEWHERE
  }

  private placeOfParameter({ owner, index }: Parameter): Place {
    const call = owner.parent
    if (!this.ts.isCallExpression(call) || !call.arguments.includes(owner as TS.Expression))
      return placeOfGiven({ owner, index })
    if (index === 0 && this.ts.isPropertyAccessExpression(call.expression) && OF_ITS_ITEMS.has(call.expression.name.text))
      return this.placeOf(call.expression.expression)
    const table = call.expression
    return this.ts.isCallExpression(table) && this.ts.isPropertyAccessExpression(table.expression) && table.expression.name.text === 'each' && table.arguments.length > 0 ? this.placeOf(table.arguments[0]!) : ELSEWHERE
  }

  private placeOfMember(node: TS.PropertyAccessExpression): Place {
    const { ts } = this
    if (ts.isMetaProperty(node.expression))
      return ['dirname', 'filename', 'url'].includes(node.name.text) ? REPOSITORY : ELSEWHERE
    if (node.expression.kind === ts.SyntaxKind.ThisKeyword)
      return this.placeOfField(node)
    const held = this.objectOf(node.expression)
    const member = held === undefined ? undefined : this.memberOf(held, node.name.text)
    return member === undefined ? ELSEWHERE : this.placeOf(member)
  }

  private objectOf(expression: TS.Expression): TS.ObjectLiteralExpression | undefined {
    if (this.ts.isObjectLiteralExpression(expression))
      return expression
    if (this.ts.isAsExpression(expression) || this.ts.isSatisfiesExpression(expression) || this.ts.isParenthesizedExpression(expression))
      return this.objectOf(expression.expression)
    const target = this.ts.isIdentifier(expression) ? this.targetOf(expression) : undefined
    return target?.kind === 'value' && target.expression !== undefined && !this.ts.isIdentifier(target.expression) ? this.objectOf(target.expression) : undefined
  }

  private memberOf(object: TS.ObjectLiteralExpression, name: string): TS.Expression | undefined {
    for (const property of object.properties) {
      if (this.ts.isPropertyAssignment(property) && property.name.getText() === name)
        return property.initializer
      if (this.ts.isShorthandPropertyAssignment(property) && property.name.text === name)
        return property.name
    }
    return undefined
  }

  private placeOfField(node: TS.PropertyAccessExpression): Place {
    const { ts } = this
    const home = ts.findAncestor(node, ts.isClassLike)
    const name = node.name.text
    const constructor = home?.members.find(member => ts.isConstructorDeclaration(member))
    const index = constructor?.parameters.findIndex(parameter => ts.isParameterPropertyDeclaration(parameter, constructor) && parameter.name.getText() === name) ?? -1
    if (constructor !== undefined && index !== -1)
      return placeOfGiven({ owner: constructor, index })
    for (const statement of constructor?.body?.statements ?? []) {
      if (ts.isExpressionStatement(statement) && ts.isBinaryExpression(statement.expression) && statement.expression.left.getText() === `this.${name}`)
        return this.placeOf(statement.expression.right)
    }
    const field = home?.members.find(member => ts.isPropertyDeclaration(member) && member.name.getText() === name) as TS.PropertyDeclaration | undefined
    return field?.initializer === undefined ? ELSEWHERE : this.placeOf(field.initializer)
  }

  private placeOfCall(call: TS.CallExpression | TS.NewExpression): Place {
    const { ts } = this
    const callee = call.expression
    const given = [...(call.arguments ?? [])]
    const named = this.nameOf(callee)
    if (callee.getText() === 'process.cwd')
      return REPOSITORY
    if (KEEPS_THE_PLACE.has(named))
      return joined(given.map(argument => this.placeOf(argument)))
    if (ts.isPropertyAccessExpression(callee) && OF_ITS_ITEMS.has(named)) {
      const mapped = named === 'map' || named === 'flatMap' ? given[0] : undefined
      return mapped !== undefined && ts.isArrowFunction(mapped) ? anyOf(this.returnedBy(mapped).map(returned => this.placeOf(returned))) : this.placeOf(callee.expression)
    }
    const unit = this.unitOf(callee)
    if (unit === undefined || ts.isClassLike(unit) || !ts.isFunctionLike(unit))
      return ELSEWHERE
    return this.withArguments(oneOf(this.returnedBy(unit).map(returned => this.placeOf(returned))), unit, given)
  }

  private returnedBy(unit: FunctionNode): TS.Expression[] {
    const { ts } = this
    const { body } = unit
    if (body === undefined)
      return []
    if (!ts.isBlock(body))
      return [body]
    const returned: TS.Expression[] = []
    const visit = (node: TS.Node): void => {
      if (ts.isFunctionLike(node))
        return
      if (ts.isReturnStatement(node) && node.expression !== undefined)
        returned.push(node.expression)
      ts.forEachChild(node, visit)
    }
    visit(body)
    return returned
  }

  private unitOf(callee: TS.Expression): FunctionNode | TS.ClassLikeDeclaration | undefined {
    const { ts } = this
    if (ts.isPropertyAccessExpression(callee) && ts.isIdentifier(callee.expression)) {
      const home = this.declarationOf(callee.expression)
      if (home?.kind !== 'imported' || home.name !== EVERY_EXPORT)
        return undefined
      const target = this.exportOf(callee, home.specifier, callee.name.text)
      return this.callableIn(target)
    }
    return ts.isIdentifier(callee) ? this.callableIn(this.targetOf(callee)) : undefined
  }

  private callableIn(target: Declared | undefined): FunctionNode | TS.ClassLikeDeclaration | undefined {
    if (target?.kind === 'callable')
      return target.unit
    const value = target?.kind === 'value' ? target.expression : undefined
    if (value !== undefined && this.ts.isIdentifier(value))
      return this.callableIn(this.targetOf(value))
    return value !== undefined && (this.ts.isArrowFunction(value) || this.ts.isFunctionExpression(value) || this.ts.isClassExpression(value)) ? value : undefined
  }

  private targetOf(name: TS.Identifier): Declared | undefined {
    const declared = this.declarationOf(name)
    return declared?.kind === 'imported' ? this.exportOf(name, declared.specifier, declared.name) : declared
  }

  private exportOf(from: TS.Node, specifier: string, name: string, seen: ReadonlySet<string> = new Set()): Declared | undefined {
    const { ts } = this
    const module = this.moduleAt(from, specifier)
    if (module === null || seen.has(module.fileName))
      return undefined
    const passed = new Set([...seen, module.fileName])
    const own = this.scopeOf(module).get(name)
    if (own !== undefined)
      return own.kind === 'imported' ? this.exportOf(module, own.specifier, own.name, passed) : own
    for (const statement of module.statements) {
      if (!ts.isExportDeclaration(statement) || statement.isTypeOnly || statement.moduleSpecifier === undefined || !ts.isStringLiteral(statement.moduleSpecifier))
        continue
      const listed = statement.exportClause !== undefined && ts.isNamedExports(statement.exportClause) ? statement.exportClause.elements.find(element => element.name.text === name) : undefined
      if (statement.exportClause !== undefined && listed === undefined)
        continue
      const found = this.exportOf(module, statement.moduleSpecifier.text, listed?.propertyName?.text ?? name, passed)
      if (found !== undefined)
        return found
    }
    return undefined
  }

  private declarationOf(name: TS.Identifier): Declared | undefined {
    for (let node: TS.Node | undefined = name.parent; node !== undefined; node = node.parent) {
      const declared = this.scopeOf(node).get(name.text)
      if (declared !== undefined)
        return declared
    }
    return undefined
  }

  private scopeOf(node: TS.Node): Map<string, Declared> {
    const known = this.scopes.get(node)
    if (known !== undefined)
      return known
    const { ts } = this
    const scope = new Map<string, Declared>()
    this.scopes.set(node, scope)
    if (ts.isFunctionLike(node))
      node.parameters.forEach((parameter, index) => this.namesIn(parameter.name).forEach(name => scope.set(name, { kind: 'parameter', owner: node as FunctionNode, index })))
    if (ts.isForOfStatement(node) && ts.isVariableDeclarationList(node.initializer))
      node.initializer.declarations.forEach(declaration => this.namesIn(declaration.name).forEach(name => scope.set(name, { kind: 'member-of', expression: node.expression })))
    if (ts.isSourceFile(node) || ts.isBlock(node))
      node.statements.forEach(statement => this.declare(statement, scope))
    return scope
  }

  private declare(statement: TS.Statement, scope: Map<string, Declared>): void {
    const { ts } = this
    if ((ts.isFunctionDeclaration(statement) || ts.isClassDeclaration(statement)) && statement.name !== undefined) {
      scope.set(statement.name.text, { kind: 'callable', unit: statement })
    }
    else if (ts.isVariableStatement(statement)) {
      for (const declaration of statement.declarationList.declarations) {
        if (ts.isIdentifier(declaration.name))
          scope.set(declaration.name.text, { kind: 'value', expression: declaration.initializer })
        else
          this.namesIn(declaration.name).forEach(name => scope.set(name, { kind: 'value', expression: undefined }))
      }
    }
    else if (ts.isImportDeclaration(statement) && ts.isStringLiteral(statement.moduleSpecifier) && statement.importClause !== undefined && !statement.importClause.isTypeOnly) {
      this.declareImport(statement.importClause, statement.moduleSpecifier.text, scope)
    }
  }

  private declareImport({ name, namedBindings }: TS.ImportClause, specifier: string, scope: Map<string, Declared>): void {
    const whole = [name, namedBindings !== undefined && this.ts.isNamespaceImport(namedBindings) ? namedBindings.name : undefined]
    whole.filter(bound => bound !== undefined).forEach(bound => scope.set(bound.text, { kind: 'imported', specifier, name: EVERY_EXPORT }))
    if (namedBindings !== undefined && this.ts.isNamedImports(namedBindings))
      namedBindings.elements.forEach(element => scope.set(element.name.text, { kind: 'imported', specifier, name: element.propertyName?.text ?? element.name.text }))
  }

  private namesIn(name: TS.BindingName): string[] {
    if (this.ts.isIdentifier(name))
      return [name.text]
    return name.elements.flatMap(element => this.ts.isBindingElement(element) ? this.namesIn(element.name) : [])
  }
}
