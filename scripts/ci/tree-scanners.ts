import type TS from 'typescript'
import type { Ways } from './repository-paths.js'
import type { FunctionNode, Parameter, Place } from './repository-places.js'
import { createRequire } from 'node:module'
import path from 'node:path'
import { FACTORY_CONCEPT_FOLDER } from '../core/layout/generated-files.js'
import { besideAUrl, EVERYTHING, inSequence, inside, isUnder, parentOf, relativeWays, UNKNOWN_WAY } from './repository-paths.js'
import { anyOf, ELSEWHERE, EVERY_TRACKED_FILE, filledBy, generatedPlace, isTracked, joined, listedIn, namedInTheRepository, oneOf, placeOfGiven, placeOfText, placeOfTheModule, publishedOnly, readPaths, REPOSITORY, UNTRACKED, UNTRACKED_SEGMENT, WHERE_IT_RUNS, widened } from './repository-places.js'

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

type Unit = FunctionNode | TS.ClassLikeDeclaration | TS.SourceFile | TS.Expression

type Declared
  = | { kind: 'parameter', owner: FunctionNode, index: number }
    | { kind: 'value', expression: TS.Expression | undefined }
    | { kind: 'member-of', expression: TS.Expression }
    | { kind: 'callable', unit: FunctionNode | TS.ClassLikeDeclaration }
    | { kind: 'imported', specifier: string, name: string }

const EVERY_EXPORT = '*'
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
const IN_THE_TESTS = /(?:^|\/)tests\//
const GENERATED_MEMBER = /^GENERATED_FILES\.(\w+)\.path$/
const CONCEPT_FOLDER_NAME = 'FACTORY_CONCEPT_FOLDER'
const VISITS_BY_NAME = 32
const PATH_MODULES: ReadonlySet<string> = new Set(['node:path', 'path'])
const LISTS_A_FOLDER: ReadonlySet<string> = new Set(['readdirSync', 'readdir'])
const FOLDER_OF_AN_ENTRY: ReadonlySet<string> = new Set(['parentPath', 'path'])
const SEPARATORS: ReadonlySet<string> = new Set(['path.sep', '\'/\''])
const OWN_FILE = 'import.meta.filename'
const MODULE_SUFFIX = /\.js$/

interface Launch { unit: Unit, given: readonly Place[], enclosing?: { owner: FunctionNode | undefined, given: readonly Place[] } }

interface Call extends Launch { isAConstant: boolean, isHeld: boolean }

interface Read { place: Place, looksOnly: boolean, isHeld: boolean }

interface Facts { reads: readonly Read[], calls: readonly Call[] }

interface Visit extends Launch { ofTheTest: boolean, isRun: boolean, isHeld: boolean, ofAConstant: boolean }

interface Outcome { by: FunctionNode | undefined, ofAConstant: boolean, files: readonly string[], visits: readonly Visit[] }

export type ModuleText = (file: string) => string | null

export class RepositoryReaders {
  private readonly ts = createRequire(import.meta.url)('typescript') as typeof TS
  private readonly sources = new Map<string, TS.SourceFile | null>()
  private readonly scopes = new WeakMap<TS.Node, Map<string, Declared>>()
  private readonly facts = new Map<Unit, Facts>()
  private readonly outcomes = new Map<string, readonly Outcome[]>()
  private readonly givens = new Map<FunctionNode, Map<number, Place>>()
  private readonly places = new Map<TS.Expression, Place>()
  private readonly moduleText: ModuleText

  constructor(moduleText: ModuleText) {
    this.moduleText = moduleText
  }

  pathsReadBy(test: string): readonly string[] {
    const source = this.sourceOf(test)
    const found = source === null ? new Set<string>() : this.pathsFoundFrom({ unit: source, given: [], ofTheTest: true, isRun: false, isHeld: false, ofAConstant: false })
    if (found.has(EVERYTHING))
      return [EVERYTHING]
    const judged = [...found].filter(file => source === null || !this.isCodeItRuns(file, source))
    return judged.filter(file => !judged.some(other => other !== file && isUnder(file, other))).sort()
  }

  private pathsFoundFrom(start: Visit): Set<string> {
    const waiting: Visit[] = [start]
    const seen = new Set<string>()
    const found = new Set<string>()
    const entered = new Map<Unit | undefined, number>()
    let unfilled: Outcome[] = []
    const take = ({ files, visits }: Outcome): void => {
      files.forEach(file => found.add(file))
      waiting.push(...visits)
    }
    while (waiting.length > 0) {
      const next = waiting.pop()!
      const times = entered.get(next.unit) ?? 0
      const visit = times < VISITS_BY_NAME ? next : { ...next, given: next.given.map(widened) }
      const key = this.keyOf(visit)
      if (!seen.has(key)) {
        seen.add(key)
        entered.set(next.unit, times + 1).set(this.ownerOf(next.unit), times + 1)
        const outcomes = this.outcomesOf(visit, key)
        outcomes.filter(({ by }) => by === undefined).forEach(take)
        unfilled.push(...outcomes.filter(({ by }) => by !== undefined))
      }
      if (waiting.length === 0) {
        const left = unfilled.filter(({ by, ofAConstant }) => !ofAConstant && !entered.has(by))
        unfilled = []
        left.forEach(take)
      }
    }
    return found
  }

  private outcomesOf(visit: Visit, key: string): readonly Outcome[] {
    const known = this.outcomes.get(key)
    if (known !== undefined)
      return known
    const { reads, calls } = this.factsOf(visit.unit)
    const { ofAConstant } = visit
    const read = reads.filter(each => visit.ofTheTest || !each.looksOnly).map(({ place, isHeld }): Outcome => ({ by: this.filledInside([place], visit), ofAConstant, files: readPaths(this.filled(place, { ...visit, isHeld: visit.isHeld || isHeld })), visits: [] }))
    const called = calls.filter(call => this.isFollowed(call, visit)).map((call): Outcome => ({ by: this.filledInside(call.given, visit), ofAConstant, files: [], visits: [this.next(call, visit)] }))
    const outcomes = [...read.filter(({ files }) => files.length > 0), ...called]
    if (!visit.ofTheTest)
      this.outcomes.set(key, outcomes)
    return outcomes
  }

  private filledInside(places: readonly Place[], { unit, ofAConstant }: Visit): FunctionNode | undefined {
    const owners = new Set(places.flatMap(place => place.ways.flat().flatMap(piece => typeof piece === 'string' ? [] : [piece.owner])))
    const inner = [...owners].filter(owner => owner !== this.ownerOf(unit) && owner.getSourceFile() === unit.getSourceFile() && owner.pos >= unit.pos && owner.end <= unit.end)
    return ofAConstant || owners.size === 1 ? inner[0] : undefined
  }

  private isFollowed({ unit, isAConstant }: Call, from: Visit): boolean {
    return !isAConstant || (from.ofTheTest && (unit.getSourceFile() === from.unit.getSourceFile() || !IN_THE_TESTS.test(unit.getSourceFile().fileName)))
  }

  private isCodeItRuns(file: string, test: TS.SourceFile): boolean {
    if (this.importsOf(test).some(module => module.fileName === file))
      return true
    const own = path.posix.dirname(test.fileName)
    return file !== own && isUnder(file, own) && [...this.closureOf(test)].some(module => module !== file && isUnder(module, file))
  }

  private closureOf(test: TS.SourceFile): Set<string> {
    const reached = new Set<string>()
    const waiting = [test]
    for (let module = waiting.pop(); module !== undefined; module = waiting.pop()) {
      if (!reached.has(module.fileName))
        waiting.push(...this.importsOf(module))
      reached.add(module.fileName)
    }
    return reached
  }

  private importsOf(module: TS.SourceFile): TS.SourceFile[] {
    const { ts } = this
    return module.statements.flatMap((statement) => {
      const isARun = ts.isImportDeclaration(statement) ? statement.importClause?.isTypeOnly !== true : ts.isExportDeclaration(statement) && !statement.isTypeOnly
      const specifier = isARun ? (statement as TS.ImportDeclaration | TS.ExportDeclaration).moduleSpecifier : undefined
      const target = specifier !== undefined && ts.isStringLiteral(specifier) ? this.moduleAt(module, specifier.text) : null
      return target === null ? [] : [target]
    })
  }

  private next({ unit, given, enclosing, isAConstant, isHeld }: Call, from: Visit): Visit {
    const isAtHome = unit.getSourceFile() === from.unit.getSourceFile()
    const isRun = from.isRun || (!isAtHome && (!from.ofTheTest || this.ts.isClassLike(unit)))
    const handed = (places: readonly Place[]): Place[] => namedInTheRepository(places.map(place => this.filled(place, from)), isRun)
    return { unit, given: handed(given), ...(enclosing === undefined ? {} : { enclosing: { owner: enclosing.owner, given: handed(enclosing.given) } }), ofTheTest: from.ofTheTest && isAtHome, isRun, isHeld: from.isHeld || (!from.ofTheTest && isHeld), ofAConstant: from.ofAConstant || (isAConstant && !isAtHome) }
  }

  private filled(place: Place, { unit, given, enclosing, isRun, isHeld }: Visit): Place {
    const owner = this.ownerOf(unit)
    const filling = ({ owner: of, index }: Parameter): Place => (of === owner ? given : of === enclosing?.owner ? enclosing.given : [])[index] ?? ELSEWHERE
    const whole = filledBy(place, filling)
    const handed = isRun ? filledBy({ ...place, inRepository: false, relative: false }, filling) : whole
    if (isTracked(handed))
      return whole
    return isHeld ? handed : publishedOnly(whole)
  }

  private keyOf({ unit, given, enclosing, ofTheTest, isRun, isHeld, ofAConstant }: Visit): string {
    const bits = [...given, ...(enclosing?.given ?? [])].map(place => `${Number(place.inRepository)}${Number(place.untracked)}${Number(place.ofGit)}${Number(place.relative)}${place.ways.map(way => way.join('')).join('|')}`).join()
    return `${unit.getSourceFile().fileName}:${unit.pos}:${unit.end}:${bits}:${ofTheTest}:${isRun}:${isHeld}:${ofAConstant}`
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
    const written = (place: Place): Place => IN_THE_TESTS.test(unit.getSourceFile().fileName) ? place : { ...place, relative: false }
    const visit = (node: TS.Node, isInside = false): void => {
      if (this.ts.isTypeNode(node) || this.ts.isImportDeclaration(node) || this.ts.isInterfaceDeclaration(node) || this.ts.isTypeAliasDeclaration(node))
        return
      const isHeld = isInside || (node !== unit && this.ts.isFunctionLike(node) && (this.ts.isPropertyAssignment(node.parent) || this.ts.isObjectLiteralExpression(node.parent)))
      if (this.ts.isCallExpression(node) || this.ts.isNewExpression(node)) {
        const read = this.readOfCall(node)
        const called = read === undefined ? this.unitOf(node.expression) : undefined
        if (read !== undefined)
          reads.push({ place: written(read), looksOnly: LOOKS_ONLY.has(this.nameOf(node.expression)), isHeld })
        if (called !== undefined)
          calls.push({ unit: called, given: this.argumentsOf(called, [...(node.arguments ?? [])]).map(written), isAConstant: false, isHeld })
        const made = read === undefined && called === undefined ? this.readerMadeFor(node.expression, [...(node.arguments ?? [])]) : undefined
        if (made !== undefined)
          calls.push({ ...made, given: made.given.map(written), isAConstant: false, isHeld })
      }
      else if (this.ts.isIdentifier(node) && this.isAReference(node)) {
        const held = this.unitBehind(node)
        const isAConstant = held !== undefined && !this.ts.isFunctionLike(held) && !this.ts.isClassLike(held)
        if (held !== undefined && (isAConstant || this.isHandedOver(node)))
          calls.push({ unit: held, given: this.itemsHandedTo(node).map(written), isAConstant, isHeld })
      }
      this.ts.forEachChild(node, child => visit(child, isHeld))
    }
    visit(unit)
    const facts = { reads, calls }
    this.facts.set(unit, facts)
    return facts
  }

  private readerMadeFor(callee: TS.Expression, given: readonly TS.Expression[]): Launch | undefined {
    const { ts } = this
    const target = ts.isIdentifier(callee) ? this.targetOf(callee) : undefined
    const making = target?.kind === 'value' ? target.expression : undefined
    const maker = making !== undefined && ts.isCallExpression(making) ? this.unitOf(making.expression) : undefined
    const made = maker === undefined || ts.isClassLike(maker) ? undefined : this.returnedBy(maker).find(returned => ts.isArrowFunction(returned) || ts.isFunctionExpression(returned))
    return made === undefined ? undefined : { unit: made, given: this.argumentsOf(made, given), enclosing: { owner: maker as FunctionNode, given: this.argumentsOf(maker!, [...(making as TS.CallExpression).arguments]) } }
  }

  private itemsHandedTo(reader: TS.Identifier): Place[] {
    const call = reader.parent
    return this.ts.isCallExpression(call) && call.arguments[0] === reader && this.ts.isPropertyAccessExpression(call.expression) && OF_ITS_ITEMS.has(call.expression.name.text) ? [this.placeOf(call.expression.expression)] : []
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
    const folder = this.placeOf(cwd)
    return { ...folder, ways: inSequence([folder.ways, matched.ways], '/') }
  }

  private placeOfAPattern(pattern: TS.Expression): Place {
    const { ts } = this
    if (ts.isStringLiteralLike(pattern))
      return { ...placeOfText(pattern.text.replaceAll(WILDCARD, '_')), ways: [[pattern.text]] }
    if (ts.isArrayLiteralExpression(pattern))
      return anyOf(pattern.elements.map(element => this.placeOfAPattern(element)))
    if (ts.isTemplateExpression(pattern) && pattern.head.text !== '')
      return { ...joined([placeOfText(pattern.head.text.replaceAll(WILDCARD, '_')), this.placeOf(pattern)]), ways: this.placeOf(pattern).ways }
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
      return listedIn(this.placeOf(cwd))
    const named = anyOf(given.filter(argument => argument !== options).flatMap(argument => this.ts.isArrayLiteralExpression(argument) ? [...argument.elements] : [argument]).map(argument => ({ ...this.placeOf(argument), relative: false })))
    if (named.inRepository || named.parameters.length > 0)
      return { ...named, ways: EVERY_TRACKED_FILE.ways }
    if (this.ts.isIdentifier(call.expression) && STARTS_A_PROGRAM.has(call.expression.text))
      return given.some(argument => this.ts.isArrayLiteralExpression(argument) && argument.elements.some(element => this.ts.isStringLiteralLike(element) && element.text === '-C')) ? ELSEWHERE : EVERY_TRACKED_FILE
    const unit = this.unitOf(call.expression)
    return unit !== undefined && this.namesTheRepository(unit) ? EVERY_TRACKED_FILE : ELSEWHERE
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
      return this.placeOfATemplate(node)
    if (ts.isIdentifier(node))
      return this.placeOfName(node)
    if (ts.isParenthesizedExpression(node) || ts.isAsExpression(node) || ts.isSatisfiesExpression(node) || ts.isNonNullExpression(node) || ts.isAwaitExpression(node) || ts.isSpreadElement(node))
      return this.placeOf(node.expression)
    if (ts.isArrayLiteralExpression(node))
      return anyOf(node.elements.map(element => this.placeOf(element)))
    if (ts.isConditionalExpression(node))
      return oneOf([this.placeOf(node.whenTrue), this.placeOf(node.whenFalse)])
    if (ts.isBinaryExpression(node))
      return node.operatorToken.kind === ts.SyntaxKind.PlusToken ? joined([this.placeOf(node.left), this.placeOf(node.right)], '') : anyOf([this.placeOf(node.left), this.placeOf(node.right)])
    if (ts.isPropertyAccessExpression(node))
      return this.placeOfMember(node)
    if (ts.isElementAccessExpression(node))
      return this.placeOf(node.expression)
    return ts.isCallExpression(node) || ts.isNewExpression(node) ? this.placeOfCall(node) : ELSEWHERE
  }

  private placeOfATemplate(node: TS.TemplateExpression): Place {
    const spans = node.templateSpans.map(span => ({ place: this.placeOf(span.expression), text: span.literal.text }))
    const place = joined([...(node.head.text === '' ? [] : [placeOfText(node.head.text)]), ...spans.flatMap(span => [span.place, ...(UNTRACKED_SEGMENT.test(span.text) ? [UNTRACKED] : [])])])
    return { ...place, ways: inSequence<Parameter>([[[node.head.text]], ...spans.flatMap(span => [span.place.ways, [[span.text]]])], '') }
  }

  private placeOfName(node: TS.Identifier): Place {
    if (node.text === CONCEPT_FOLDER_NAME)
      return placeOfText(FACTORY_CONCEPT_FOLDER)
    const target = this.targetOf(node)
    if (target?.kind === 'parameter')
      return this.placeOfParameter(target)
    if (target?.kind === 'member-of')
      return this.placeOf(target.expression)
    return target?.kind === 'value' && target.expression !== undefined ? this.placeOf(target.expression) : ELSEWHERE
  }

  private givenPlace(owner: FunctionNode, index: number): Place {
    const known = this.givens.get(owner) ?? new Map<number, Place>()
    this.givens.set(owner, known)
    const place = known.get(index) ?? placeOfGiven({ owner, index })
    known.set(index, place)
    return place
  }

  private placeOfParameter({ owner, index }: Parameter): Place {
    const call = owner.parent
    if (!this.ts.isCallExpression(call) || !call.arguments.includes(owner as TS.Expression))
      return this.givenPlace(owner, index)
    if (index === 0 && this.ts.isPropertyAccessExpression(call.expression) && OF_ITS_ITEMS.has(call.expression.name.text))
      return this.placeOf(call.expression.expression)
    const table = call.expression
    return this.ts.isCallExpression(table) && this.ts.isPropertyAccessExpression(table.expression) && table.expression.name.text === 'each' && table.arguments.length > 0 ? this.placeOf(table.arguments[0]!) : ELSEWHERE
  }

  private placeOfMember(node: TS.PropertyAccessExpression): Place {
    const { ts } = this
    if (ts.isMetaProperty(node.expression))
      return placeOfTheModule(node.name.text, node.getSourceFile().fileName)
    if (node.expression.kind === ts.SyntaxKind.ThisKeyword)
      return this.placeOfField(node)
    const generated = GENERATED_MEMBER.exec(node.getText())?.[1]
    if (generated !== undefined)
      return generatedPlace(generated)
    const listed = FOLDER_OF_AN_ENTRY.has(node.name.text) ? this.folderListedFor(node.expression) : undefined
    if (listed !== undefined)
      return { ...ELSEWHERE, ways: inside(listed.ways) }
    const held = this.objectOf(node.expression)
    const member = held === undefined ? undefined : this.memberOf(held, node.name.text)
    return member === undefined ? ELSEWHERE : this.placeOf(member)
  }

  private folderListedFor(entry: TS.Expression, passed: ReadonlySet<TS.Node> = new Set()): Place | undefined {
    const { ts } = this
    if (passed.has(entry))
      return undefined
    const source = this.listOf(entry)
    if (source !== undefined && ts.isCallExpression(source) && this.isAFileRead(source.expression) && LISTS_A_FOLDER.has(this.nameOf(source.expression)))
      return source.arguments[0] === undefined ? undefined : this.placeOf(source.arguments[0])
    return source === undefined ? undefined : this.folderListedFor(source, new Set([...passed, entry]))
  }

  private listOf(entry: TS.Expression): TS.Expression | undefined {
    const { ts } = this
    if (ts.isParenthesizedExpression(entry) || ts.isAwaitExpression(entry))
      return entry.expression
    if (ts.isCallExpression(entry))
      return this.itemsOf(entry)
    const target = ts.isIdentifier(entry) ? this.targetOf(entry) : undefined
    if (target?.kind === 'member-of' || target?.kind === 'value')
      return target.expression
    const call = target?.kind === 'parameter' && target.index === 0 ? target.owner.parent : undefined
    return call !== undefined && ts.isCallExpression(call) ? this.itemsOf(call) : undefined
  }

  private itemsOf(call: TS.CallExpression): TS.Expression | undefined {
    return this.ts.isPropertyAccessExpression(call.expression) && OF_ITS_ITEMS.has(call.expression.name.text) ? call.expression.expression : undefined
  }

  private isOfThePathModule(callee: TS.PropertyAccessExpression): boolean {
    const home = this.ts.isPropertyAccessExpression(callee.expression) ? callee.expression.expression : callee.expression
    const declared = this.ts.isIdentifier(home) ? this.declarationOf(home) : undefined
    return declared?.kind === 'imported' && PATH_MODULES.has(declared.specifier)
  }

  private waysOfText(callee: TS.PropertyAccessExpression, given: readonly TS.Expression[]): Ways<Parameter> {
    const isSplit = callee.name.text === 'split' || (this.ts.isCallExpression(callee.expression) && this.nameOf(callee.expression.expression) === 'split')
    return isSplit && given[0] !== undefined && SEPARATORS.has(given[0].getText()) ? this.placeOf(callee.expression).ways : UNKNOWN_WAY
  }

  private placeOfAKeeper(callee: TS.Expression, given: readonly TS.Expression[]): Place {
    const named = this.nameOf(callee)
    const places = given.map(argument => this.placeOf(argument))
    const place = joined(places)
    if (named === 'URL' && places.length > 1)
      return { ...place, ways: besideAUrl(places[0]!.ways, places[1]!.ways) }
    if (named === 'dirname')
      return { ...place, ways: parentOf(place.ways) }
    return named === 'join' && this.ts.isPropertyAccessExpression(callee) && !this.isOfThePathModule(callee) ? { ...place, ways: this.waysOfText(callee, given) } : place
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
      return this.givenPlace(constructor, index)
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
      return IN_THE_TESTS.test(call.getSourceFile().fileName) ? REPOSITORY : WHERE_IT_RUNS
    const row = named === 'generatedPath' && given[0] !== undefined && ts.isStringLiteralLike(given[0]) ? given[0].text : undefined
    if (row !== undefined)
      return generatedPlace(row)
    if (KEEPS_THE_PLACE.has(named))
      return this.placeOfAKeeper(callee, given)
    if (this.isAFileRead(callee) && MATCHES_A_PATTERN.has(named) && given[0] !== undefined)
      return { ...ELSEWHERE, ways: this.placeOfAPattern(given[0]).ways }
    if (ts.isPropertyAccessExpression(callee) && named === 'relative' && given.length === 2 && this.isOfThePathModule(callee))
      return { ...ELSEWHERE, ways: relativeWays(this.placeOf(given[0]!).ways, this.placeOf(given[1]!).ways) }
    if (ts.isPropertyAccessExpression(callee) && named === 'split')
      return { ...ELSEWHERE, ways: this.waysOfText(callee, given) }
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
