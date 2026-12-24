import { spawnSync } from 'node:child_process'
import { copyFileSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import process from 'node:process'
import { pathToFileURL } from 'node:url'
import ts from 'typescript'
import { afterAll, describe, expect, it } from 'vitest'
import { eachNode } from '../../contract/factory/walk.js'
import { REBUILD_COMMANDS, REGENERATED } from '../../core/generated-files.js'
import { launcherOf, launchLine } from '../../ports/bin-launcher.js'

const REPO_ROOT = path.resolve(import.meta.dirname, '..', '..', '..')
const LAUNCHERS = path.join('node_modules', '.bin')
const LAUNCHER_NAMES: readonly string[] = readdirSync(path.join(REPO_ROOT, LAUNCHERS))
const CODE_FILE = /\.[cm]?[jt]s$/
const PROCESS_MODULES: readonly string[] = ['node:child_process', 'child_process']
const STARTERS: readonly string[] = ['spawn', 'spawnSync', 'execFile', 'execFileSync', 'exec', 'execSync']
const PORT_MODULE = /\/child-process\.js$/
const PORT_TYPE = 'Programs'
const PORT_VALUE = 'processPrograms'
const PORT_STARTER = 'outputOf'
const PORT_FORMS: readonly string[] = ['run', 'runInTerminal', 'start']
const REPAIR_MODULE = /\/(?:tree-publish|bin-launcher)\.js$/
const REPAIRS: readonly string[] = ['repairedStep', 'repairedRun', 'repeatedAfterAKill']
const MODULE_BODY = '(module)'
const HANDED_ON = '(handed on)'
const SCRIPTS = (JSON.parse(readFileSync(path.join(REPO_ROOT, 'package.json'), 'utf8')) as { scripts: Record<string, string> }).scripts

interface Exception { reason: string, starts?: number, commands?: readonly string[] }

const INSTALL = ['pnpm install --frozen-lockfile']
const TASK_START = ['pnpm --silent task:start']
const NO_LAUNCHER = 'runs one fixed pnpm command, which starts through no launcher'
const REBUILD = 'runs a registered rebuild or check, and none of them starts through a launcher'
const CLIENT = 'starts the binary of the agent client, which is installed outside the tree'
const CARRIER = 'is shipped to a consumer tree and runs under plain node, where the repair does not exist'
const PORT = 'starts the program its caller names, and each caller that may name a launcher has its own row or repair'
const TRACE = 'wraps the starts other files make, and each of those has its own row or repair'

const EXCEPTIONS: Readonly<Record<string, Exception>> = {
  'scripts/ports/git.ts#pnpmRerun': { reason: REBUILD },
  'scripts/ports/main-merge.ts#pnpmRebuild': { reason: REBUILD },
  'scripts/ladder/regenerated.ts#pnpmCheck': { reason: REBUILD },
  'scripts/ladder/install.ts#runInstall': { reason: NO_LAUNCHER, commands: INSTALL },
  'scripts/contract/bump.ts#install': { reason: NO_LAUNCHER, commands: INSTALL },
  'scripts/ports/worktree.ts#linkedInstall': { reason: NO_LAUNCHER, commands: INSTALL },
  'scripts/ports/native-files.ts#loadsInAChild': { reason: 'starts the esbuild binary itself to prove that it loads, and the repair of native-files.ts replaces it' },
  'scripts/ports/native-files.ts#startsInAChild': { reason: 'starts a launcher to prove that it starts, after native-files.ts made a fresh copy of it, and a refused one sends the tree to the forced install' },
  'scripts/ports/prepare-tree.ts#runInstall': { reason: NO_LAUNCHER, commands: INSTALL },
  'scripts/ci/prepush.ts#contractBump': { reason: NO_LAUNCHER, commands: ['pnpm --silent contract:bump --recorded-base'] },
  'scripts/ci/test-command.ts#runVitest': { reason: 'runs the test script under node, and scratch/run.ts repairs the vitest it starts', commands: ['pnpm test'] },
  'scripts/nodes/launch/launch-root.ts#cut': { reason: NO_LAUNCHER, commands: TASK_START },
  'scripts/window/window-request-tools.ts#cutTree': { reason: NO_LAUNCHER, commands: TASK_START },
  'scripts/supervisor/bg.ts#startDetached': { reason: 'starts a bus script under nohup, and each of them is node', commands: Object.keys(SCRIPTS).filter(name => name.startsWith('bus:')).map(name => `pnpm --silent ${name}`) },
  'scripts/supervisor/start.ts#spawnChildProcess': { reason: 'starts the installed construct, which is outside the tree' },
  'scripts/nodes/launch/launch-starter.ts#spawnDetached': { reason: 'starts a shell whose pull request step carries the shell form of the repair' },
  'scripts/nodes/merge/version-smoke.ts#detachedStart': { reason: 'starts node by its own path' },
  'scripts/nodes/answer/duties/client.ts#spawnClient': { reason: CLIENT },
  'scripts/nodes/launch/tree-pr-process.ts#claudeResume': { reason: CLIENT },
  'scripts/ports/session.ts#spawnSession': { reason: CLIENT },
  'scripts/release/consumer-smoke.ts#spawnInvocation': { reason: CLIENT },
  'scripts/ports/child-process.ts#run': { reason: PORT },
  'scripts/ports/child-process.ts#runInTerminal': { reason: PORT },
  'scripts/ports/child-process.ts#start': { reason: PORT },
  'scripts/ports/gh-account.ts#spawnGh': { reason: 'starts gh, which is installed outside the tree' },
  'scripts/ports/process-table.ts#snapshot': { reason: 'starts ps of the system' },
  'scripts/supervisor/host-vitals.ts#commandNumber': { reason: 'starts sysctl of the system' },
  'scripts/supervisor/bus-snapshot.ts#runShell': { reason: 'starts sqlite3 of the system' },
  'scripts/ci/browser-tests-ran.mjs#main': { reason: 'runs under plain node, which cannot import the repair without a loader' },
  'scripts/ci/sandbox-trace-child.mjs#(module)': { reason: TRACE, starts: 6 },
  'scripts/ci/sandbox-trace.ts#(module)': { reason: TRACE, starts: 2 },
  'scripts/construct/browser-witness.mjs#startServer': { reason: CARRIER },
  'scripts/construct/check-baseline.mjs#runStep': { reason: CARRIER },
  'scripts/construct/daemon-run.mjs#shell': { reason: CARRIER },
}

interface Start { place: string, program: string, repaired: boolean }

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
      named.filter(({ name }) => name === PORT_VALUE).forEach(({ local }) => names.ports.add(local))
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

function isStartThroughThePort(node: ts.Node, names: Names): boolean {
  if (!ts.isPropertyAccessExpression(node) || !PORT_FORMS.includes(node.name.text))
    return false
  const { expression } = node
  return names.ports.has(ts.isPropertyAccessExpression(expression) ? expression.name.text : expression.getText())
}

function addLocalNames(source: ts.SourceFile, names: Names): void {
  eachNode(source, (node) => {
    if (isTypedAsPort(node, names))
      names.ports.add(node.name.getText())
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
    return written === 'process.execPath' ? null : written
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

function startsIn(file: string, text: string): Start[] {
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

function factoryFiles(): string[] {
  return readdirSync(path.join(REPO_ROOT, 'scripts'), { withFileTypes: true, recursive: true })
    .filter(entry => entry.isFile() && CODE_FILE.test(entry.name))
    .map(entry => path.relative(REPO_ROOT, path.join(entry.parentPath, entry.name)).split(path.sep).join('/'))
    .filter(file => !file.startsWith('scripts/tests/'))
    .sort()
}

function countedPlaces(starts: readonly Start[]): Record<string, number> {
  const counted: Record<string, number> = {}
  for (const { place } of starts)
    counted[place] = (counted[place] ?? 0) + 1
  return counted
}

const roots: string[] = []

afterAll(() => {
  for (const root of roots)
    rmSync(root, { recursive: true, force: true })
})

function treeWithEveryLauncher(): string {
  const tree = realpathSync(mkdtempSync(path.join(tmpdir(), 'every-launcher-')))
  roots.push(tree)
  mkdirSync(path.join(tree, LAUNCHERS), { recursive: true })
  copyFileSync(path.join(REPO_ROOT, 'package.json'), path.join(tree, 'package.json'))
  for (const name of LAUNCHER_NAMES)
    writeFileSync(path.join(tree, LAUNCHERS, name), '')
  return tree
}

function launchersOf(command: string, tree: string, followed: readonly string[] = []): string[] {
  const words = command.trim().split(' ')
  const name = words[0] === 'pnpm' ? words.slice(1).find(word => !word.startsWith('-') && word !== 'run') ?? '' : ''
  const script = followed.includes(name) ? undefined : SCRIPTS[name]
  if (script === undefined)
    return [launcherOf(launchLine(words), tree)?.name ?? []].flat()
  return script.split(/&&|\|\|?|;/).flatMap(piece => launchersOf(piece, tree, [...followed, name]))
}

describe('every command the factory starts from node_modules/.bin goes through the one repair', () => {
  it('every start of a launcher goes through the repair or carries its reason', () => {
    const starts = factoryFiles().flatMap(file => startsIn(file, readFileSync(path.join(REPO_ROOT, file), 'utf8')))
    const expected = Object.fromEntries(Object.entries(EXCEPTIONS).map(([place, { starts: count = 1 }]) => [place, count]))
    expect(countedPlaces(starts.filter(start => !start.repaired))).toEqual(expected)
    expect(new Set(starts.filter(start => start.repaired).map(start => start.place))).toEqual(new Set([
      'scripts/cli/check-matrix.ts#vitestRun',
      'scripts/cli/slot.ts#spawnInherited',
      'scripts/ladder/install.ts#runPnpmCommand',
      'scripts/quality/lock.ts#runCommand',
      'scripts/release/consumer-smoke.ts#spawnShell',
      'scripts/release/version-rehearsal.ts#command',
      'scripts/scratch/run.ts#runCommand',
      'scripts/supervisor/bg.ts#pnpmBuild',
    ]))
  })

  it('no registered rebuild command starts through a launcher', () => {
    const tree = treeWithEveryLauncher()
    expect(launchersOf('pnpm exec tsx a.ts', tree)).toEqual(['tsx'])
    expect(launchersOf('pnpm version-packages', tree)).toEqual(['changeset'])
    const commands = [...REBUILD_COMMANDS, ...REGENERATED.map(entry => entry.check)].map(args => ['pnpm', ...args].join(' '))
    expect(commands.length).toBeGreaterThan(REGENERATED.length)
    expect(commands.filter(command => launchersOf(command, tree).length > 0)).toEqual([])
  })

  it.each(Object.entries(EXCEPTIONS).flatMap(([place, { commands = [] }]) => commands.map(command => ({ place, command }))))('$place runs "$command", which starts through no launcher', ({ command }) => {
    expect(launchersOf(command, treeWithEveryLauncher())).toEqual([])
  })

  it('plain node cannot import the repair, so the browser check that runs under it is an exception', () => {
    const repair = pathToFileURL(path.join(REPO_ROOT, 'scripts', 'ports', 'bin-launcher.ts')).href
    const run = spawnSync(process.execPath, ['--input-type=module', '-e', `await import(${JSON.stringify(repair)})`], { cwd: REPO_ROOT, encoding: 'utf8', env: { ...process.env, NODE_OPTIONS: '' } })
    expect(run.status).not.toBe(0)
    expect(run.stderr).toContain('ERR_MODULE_NOT_FOUND')
  })
})

describe('the reader of the starts', () => {
  const IMPORTS = `import { spawn, spawnSync as run } from 'node:child_process'\nimport { repairedStep } from '../ports/tree-publish.js'\n`

  it.each([
    [`function f() { run('pnpm', ['x']) }`, 'f', 'pnpm'],
    [`const f = (argv) => spawn(argv[0], argv.slice(1))`, 'f', 'argv[0]'],
    [`const TOOL = 'node_modules/.bin/tool'\nconst parts = { f: () => run(TOOL) }`, 'f', 'node_modules/.bin/tool'],
    [`function f() { spawn('eslint', ['.']) }`, 'f', 'eslint'],
    [`const f = () => run('tsx', ['a.ts'])`, 'f', 'tsx'],
    [`run('vitest run a.test.ts', { shell: true })`, MODULE_BODY, 'vitest run a.test.ts'],
    [`class A { f() { return new Promise(() => spawn('pnpm')) } }`, 'f', 'pnpm'],
    [`start(spawn)`, MODULE_BODY, HANDED_ON],
    [`const later = promisify(run)\nlater(program)`, MODULE_BODY, 'program'],
    [`repairedStep(line, cwd, step)\nrun('pnpm')`, MODULE_BODY, 'pnpm'],
  ])('%s is a start outside the repair', (code, name, program) => {
    expect(startsIn('a.ts', `${IMPORTS}${code}\n`)).toEqual([{ place: `a.ts#${name}`, program, repaired: false }])
  })

  it.each([
    [`import cp from 'node:child_process'\nconst { spawn } = cp\nspawn(program)`, 'program'],
    [`import * as cp from 'child_process'\ncp.execSync('pnpm build')`, 'pnpm build'],
    [`import cp from 'node:child_process'\nstart({ ...cp })`, HANDED_ON],
  ])('%s is a start through the module itself', (code, program) => {
    expect(startsIn('a.ts', code)).toEqual([{ place: `a.ts#${MODULE_BODY}`, program, repaired: false }])
  })

  it.each([
    [`import { outputOf } from '../ports/child-process.js'\nconst f = () => outputOf('pnpm', ['x'])`, 'pnpm'],
    [`import { processPrograms } from '../ports/child-process.js'\nfunction f() { processPrograms.start('eslint', ['.']) }`, 'eslint'],
    [`import type { Programs } from '../ports/child-process.js'\nfunction f(programs: Programs) { programs.run('tsx', ['a.ts']) }`, 'tsx'],
    [`import type { Programs } from '../ports/child-process.js'\nclass A { constructor(readonly tools: Programs) {}\nf() { this.tools.runInTerminal(program, []) } }`, 'program'],
  ])('%s is a start through the port of any other program', (code, program) => {
    expect(startsIn('a.ts', code)).toEqual([{ place: 'a.ts#f', program, repaired: false }])
  })

  it('a start through the port that names no launcher, and a run of something else, are no starts of a launcher', () => {
    expect(startsIn('a.ts', `import type { Programs } from '../ports/child-process.js'\nfunction f(programs: Programs, gate: Gate) { programs.run('tar', ['-x']); programs.run(process.execPath, [file]); gate.run('pnpm') }`)).toEqual([])
  })

  it.each([`run('git', ['status'])`, `run(process.execPath, [file])`, `const TOOL = 'ps'\nrun(TOOL)`, `tools.spawn(program)`])('%s starts no launcher', (code) => {
    expect(startsIn('a.ts', `${IMPORTS}${code}\n`)).toEqual([])
  })

  it('a start inside the repair is repaired, and a function that only borrows its name repairs nothing', () => {
    const step = `repairedStep(line, cwd, () => run('pnpm'))`
    expect(startsIn('a.ts', `${IMPORTS}${step}\n`).map(start => start.repaired)).toEqual([true])
    expect(startsIn('a.ts', `import { spawnSync as run } from 'node:child_process'\nimport { repairedStep } from './own.js'\n${step}\n`).map(start => start.repaired)).toEqual([false])
  })
})
