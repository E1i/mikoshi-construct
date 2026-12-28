import { execFileSync } from 'node:child_process'
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { ENGRAM_HOME_DIR, engramDirectoryName } from '../scripts/core/layout/factory-paths.js'
import { writeEngram } from '../src/atlas/index.js'
import { runAttach } from '../src/commands/attach/index.js'
import { runInit } from '../src/commands/init.js'
import { readTrackedFiles } from '../src/detect/git.js'
import { repositoryFilesAt } from '../src/detect/repository-files.js'
import { engramFiles, engramFolder, readEngram } from '../src/model/discovery.js'
import { scanModule } from '../src/model/scan.js'
import { MECHANICS_FILE, MODEL_FILE, MODEL_VERSION, parseMechanicsDocument, parseModel } from '../src/model/schema.js'
import { RecordAheadOfReader } from '../src/record-ahead.js'
import { createUi, silentWriter } from '../src/ui/console.js'
import { resolveTheme } from '../src/ui/theme.js'
import { useIsolatedHome } from './isolated-home.js'
import { mechanicsAt } from './model-record.js'

const ui = createUi(resolveTheme({ plain: true }), silentWriter)
const home = useIsolatedHome()

const FOREIGN_SHOP: Record<string, string> = {
  'package.json': `${JSON.stringify({ name: 'shop', private: true, scripts: { quality: 'node --version' } }, null, 2)}\n`,
  'src/orders/api.ts': [
    'import type { Order } from \'./order.js\'',
    'import { save } from \'./store.js\'',
    'import * as audit from \'../audit/log.js\'',
    '',
    'export function place(order: Order): void {',
    '  // save(order) is not a call',
    '  const label = \'save(order)\'',
    '  save(order)',
    '  audit.write(label)',
    '}',
    '',
  ].join('\n'),
  'src/orders/order.ts': 'export interface Order { id: string }\n',
  'src/orders/store.ts': [
    'import type { Order } from \'./order.js\'',
    'import { missing } from \'./gone.js\'',
    '',
    'export function save(order: Order): void {',
    '  missing(order.id)',
    '}',
    '',
  ].join('\n'),
  'src/audit/log.ts': 'export function write(line: string): string {\n  return line\n}\n',
  'src/index.ts': 'export { place } from \'./orders/api.js\'\n',
  'README.md': '# shop\n',
}

function git(dir: string, ...args: string[]): string {
  return execFileSync('git', ['-c', 'user.email=t@t', '-c', 'user.name=t', ...args], { cwd: dir, encoding: 'utf8' })
}

function foreignRepository(files: Record<string, string> = FOREIGN_SHOP): string {
  const dir = mkdtempSync(path.join(tmpdir(), 'construct-discovery-'))
  for (const [file, content] of Object.entries(files)) {
    mkdirSync(path.dirname(path.join(dir, file)), { recursive: true })
    writeFileSync(path.join(dir, file), content)
  }
  git(dir, 'init', '-q')
  git(dir, 'add', '-A')
  git(dir, 'commit', '-qm', 'base')
  return dir
}

const UNKNOWN_TYPES = path.resolve(import.meta.dirname, 'fixtures/engram/unknown-types')
const SINGLE_FILE_COMPONENTS = path.resolve(import.meta.dirname, 'fixtures/engram/single-file-components')
const WORKSPACE_ALIASES = path.resolve(import.meta.dirname, 'fixtures/engram/workspace-aliases')

function fixtureRepository(fixture: string): string {
  const dir = path.join(mkdtempSync(path.join(tmpdir(), 'construct-discovery-fixture-')), path.basename(fixture))
  cpSync(fixture, dir, { recursive: true })
  git(dir, 'init', '-q')
  git(dir, 'add', '-A')
  git(dir, 'commit', '-qm', 'fixture')
  return dir
}

describe('every tracked file is a component, and a file discovery cannot read keeps its place with the reason', () => {
  it('makes every tracked file of the fixture a component and marks the relations of the files it does not read unknown, with the reason', () => {
    const dir = fixtureRepository(UNKNOWN_TYPES)
    const tracked = git(dir, 'ls-files').split('\n').filter(file => file !== '').sort()
    const model = parseModel(readFileSync(writeEngram(dir, { attached: true, home: home() }), 'utf8'), MODEL_FILE)
    expect(model.mechanics?.components.map(component => component.path)).toEqual(tracked)
    expect(model.mechanics?.components.filter(component => component.relations === 'unknown')).toEqual([
      { id: 'README.md', path: 'README.md', relations: 'unknown', reason: 'type-not-scanned' },
      { id: 'assets/hall.blend', path: 'assets/hall.blend', relations: 'unknown', reason: 'type-not-scanned' },
      { id: 'notes.xyz', path: 'notes.xyz', relations: 'unknown', reason: 'type-not-scanned' },
      { id: 'src/shader.glsl', path: 'src/shader.glsl', relations: 'unknown', reason: 'type-not-scanned' },
    ])
  })

  it('resolves the import of a file of an unknown type to that file\'s component', () => {
    const mechanics = mechanicsAt(fixtureRepository(UNKNOWN_TYPES))
    expect(mechanics.relations.filter(relation => relation.kind === 'imports').map(relation => `${relation.from} ${relation.specifier} ${relation.status} ${relation.to}`)).toEqual([
      'src/main.ts ./shader.glsl found src/shader.glsl',
      'src/main.ts ./scene.ts found src/scene.ts',
    ])
  })
})

describe('the script blocks of a single-file component are read for its relations', () => {
  it('writes the relations of every script block into the engram, each at its line in the component', () => {
    const model = parseModel(readFileSync(writeEngram(fixtureRepository(SINGLE_FILE_COMPONENTS), { attached: true, home: home() }), 'utf8'), MODEL_FILE)
    expect(model.mechanics?.components.filter(component => component.relations === 'unknown')).toEqual([])
    expect(model.mechanics?.relations.map(relation => `${relation.from}:${relation.source.line} ${relation.kind} ${relation.specifier} ${relation.status} ${relation.to}`)).toEqual([
      'src/App.vue:7 imports ./greet.ts found src/greet.ts',
      'src/App.vue:8 imports ./Badge.svelte found src/Badge.svelte',
      'src/App.vue:10 calls ./greet.ts found src/greet.ts',
      'src/Badge.svelte:2 imports ./tone.js found src/tone.ts',
      'src/Page.astro:2 imports ./App.vue found src/App.vue',
      'src/Page.astro:7 imports ./track.ts found src/track.ts',
      'src/Page.astro:8 calls ./track.ts found src/track.ts',
      'src/main.ts:1 imports ./App.vue found src/App.vue',
    ])
  })
})

describe('a non-relative import resolves through the repository\'s own workspaces and path aliases', () => {
  it('writes the cross-package import and the tsconfig alias import of the fixture monorepo into the engram as relations between its nodes', () => {
    const model = parseModel(readFileSync(writeEngram(fixtureRepository(WORKSPACE_ALIASES), { attached: true, home: home() }), 'utf8'), MODEL_FILE)
    expect(model.mechanics?.relations.map(relation => `${relation.from}:${relation.source.line} ${relation.kind} ${relation.specifier} ${relation.status} ${relation.to}`)).toEqual([
      'packages/app/src/main.ts:1 imports @mono/core found packages/core/src/index.ts',
      'packages/app/src/main.ts:3 imports @/format found packages/app/src/format.ts',
      'packages/app/src/main.ts:5 calls @/format found packages/app/src/format.ts',
      'packages/app/src/main.ts:5 calls @mono/core found packages/core/src/index.ts',
    ])
  })

  it('reads the workspaces of package.json, resolves a subpath of a workspace package, and marks a workspace import that reaches no tracked file unknown', () => {
    const mechanics = mechanicsAt(foreignRepository({
      'package.json': JSON.stringify({ name: 'mono', workspaces: { packages: ['libs/**'] } }),
      'libs/ui/button/package.json': JSON.stringify({ name: 'button', main: './lib/index.js' }),
      'libs/ui/button/lib/index.js': 'export const button = 1\n',
      'libs/ui/button/lib/size.js': 'export const size = 1\n',
      'app/main.js': 'import { button } from \'button\'\nimport { size } from \'button/lib/size\'\nimport { gone } from \'button/lib/gone\'\nimport \'left-pad\'\n',
    }))
    expect(mechanics.relations.map(relation => `${relation.specifier} ${relation.status} ${relation.to}`)).toEqual([
      'button found libs/ui/button/lib/index.js',
      'button/lib/size found libs/ui/button/lib/size.js',
      'button/lib/gone unknown null',
    ])
  })

  it('resolves no workspace package the configuration does not list and no alias of a tsconfig that is not tracked', () => {
    const mechanics = mechanicsAt(foreignRepository({
      'package.json': JSON.stringify({ name: 'mono' }),
      'tools/lib/package.json': JSON.stringify({ name: 'lib' }),
      'tools/lib/index.js': 'export const lib = 1\n',
      'src/main.ts': 'import { lib } from \'lib\'\n',
    }))
    expect(mechanics.relations).toEqual([])
  })
})

describe('discovery writes what it found in the code into the Engram', () => {
  it('two runs on one fixture write a byte-identical engram', () => {
    const dir = foreignRepository()
    const first = readFileSync(writeEngram(dir, { attached: true, home: home() }))
    const second = readFileSync(writeEngram(dir, { attached: true, home: home() }))
    expect(second.equals(first)).toBe(true)
    expect(first.toString()).not.toContain(dir)
  })

  it('finds the components, their relations and the source line of each in a repository that is not Mikoshi', () => {
    const dir = foreignRepository()
    const mechanics = mechanicsAt(dir)
    expect(mechanics.identity).toEqual({ sha: git(dir, 'rev-parse', 'HEAD').trim(), status: 'found', source: { command: 'git rev-parse HEAD', exit: 0, effects: [] } })
    expect(mechanics.tree).toEqual({ status: 'found', source: { command: 'git ls-files -z', exit: 0, effects: [] } })
    expect(mechanics.components.map(component => component.path)).toEqual(['README.md', 'package.json', 'src/audit/log.ts', 'src/index.ts', 'src/orders/api.ts', 'src/orders/order.ts', 'src/orders/store.ts'])
    const found = mechanics.relations.filter(relation => relation.status === 'found').map(relation => `${relation.source.path}:${relation.source.line} ${relation.kind} ${relation.to}`)
    expect(found).toEqual([
      'src/index.ts:1 imports src/orders/api.ts',
      'src/orders/api.ts:1 imports src/orders/order.ts',
      'src/orders/api.ts:2 imports src/orders/store.ts',
      'src/orders/api.ts:3 imports src/audit/log.ts',
      'src/orders/api.ts:8 calls src/orders/store.ts',
      'src/orders/api.ts:9 calls src/audit/log.ts',
      'src/orders/store.ts:1 imports src/orders/order.ts',
    ])
  })

  it('marks a relation whose import resolves to no tracked file unknown instead of guessing its target', () => {
    const mechanics = mechanicsAt(foreignRepository())
    const unknown = mechanics.relations.filter(relation => relation.status === 'unknown')
    expect(unknown).toEqual([
      { from: 'src/orders/store.ts', to: null, kind: 'imports', specifier: './gone.js', status: 'unknown', source: { path: 'src/orders/store.ts', line: 2 } },
      { from: 'src/orders/store.ts', to: null, kind: 'calls', specifier: './gone.js', status: 'unknown', source: { path: 'src/orders/store.ts', line: 5 } },
    ])
  })

  it('resolves an import of a tracked file of a type it does not read to that file, and the engram it writes passes the schema', () => {
    const dir = foreignRepository({
      'src/view.ts': 'import data from \'./data.json\'\nimport \'./style.css\'\n\nexport const rows = data\n',
      'src/data.json': '[]\n',
      'src/style.css': 'body {}\n',
    })
    const mechanics = mechanicsAt(dir)
    const componentIds = new Set(mechanics.components.map(component => component.id))
    expect(mechanics.relations.filter(relation => relation.to !== null && !componentIds.has(relation.to))).toEqual([])
    expect(mechanics.relations.map(relation => `${relation.specifier} ${relation.status} ${relation.to}`)).toEqual(['./data.json found src/data.json', './style.css found src/style.css'])
    const engram = writeEngram(dir, { attached: true, home: home() })
    expect(parseModel(readFileSync(engram, 'utf8'), MODEL_FILE).mechanics?.relations).toHaveLength(2)
  })

  it('marks the identity and the tree unknown in a directory git does not hold', () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'construct-discovery-plain-'))
    writeFileSync(path.join(dir, 'a.ts'), 'export const a = 1\n')
    const mechanics = mechanicsAt(dir)
    expect(mechanics.identity.sha).toBeNull()
    expect(mechanics.identity.status).toBe('unknown')
    expect(mechanics.identity.source.exit).not.toBe(0)
    expect(mechanics.tree.status).toBe('unknown')
    expect(mechanics.components).toEqual([])
  })

  it('turns no component into a capability and gives none a state', () => {
    const dir = foreignRepository()
    const model = parseModel(readFileSync(writeEngram(dir, { attached: true, home: home() }), 'utf8'), MODEL_FILE)
    expect([model.stages, model.nodes, model.links, model.facts, model.claims, model.hypotheses]).toEqual([[], [], [], [], [], []])
    expect(model.mechanics?.components.length).toBe(7)
    for (const component of model.mechanics?.components ?? [])
      expect(Object.keys(component)).toEqual(component.relations === 'found' ? ['id', 'path', 'relations'] : ['id', 'path', 'relations', 'reason'])
  })

  it('writes the engram of an attached repository under the home directory and leaves the target tree untouched', async () => {
    const dir = foreignRepository()
    await runAttach(ui, { dir, harness: 'pnpm run quality', requiredCheck: 'gate', yes: true })
    expect(git(dir, 'status', '--porcelain')).toBe('')
    const file = writeEngram(dir, { attached: true, home: home() })
    expect(file).toBe(path.join(home(), ENGRAM_HOME_DIR, engramDirectoryName(dir), MODEL_FILE))
    expect(existsSync(path.join(dir, MODEL_FILE))).toBe(false)
    expect(git(dir, 'status', '--porcelain')).toBe('')
    expect(parseModel(readFileSync(file, 'utf8'), MODEL_FILE).mechanics?.relations.length).toBeGreaterThan(0)
  })

  it('gives two attached repositories with the same directory name an engram each, and neither sees the other\'s mechanics', () => {
    const parent = mkdtempSync(path.join(tmpdir(), 'construct-discovery-twins-'))
    const work = path.join(parent, 'work', 'api')
    const oss = path.join(parent, 'oss', 'api')
    for (const [dir, file] of [[work, 'alpha'], [oss, 'beta']] as const) {
      mkdirSync(path.join(dir, 'src'), { recursive: true })
      writeFileSync(path.join(dir, 'src', `${file}.ts`), 'export const x = 1\n')
      git(dir, 'init', '-q')
      git(dir, 'add', '-A')
      git(dir, 'commit', '-qm', 'base')
    }
    const workFile = writeEngram(work, { attached: true, home: home() })
    const ossFile = writeEngram(oss, { attached: true, home: home() })
    expect(workFile).not.toBe(ossFile)
    for (const file of [workFile, ossFile])
      expect(path.basename(path.dirname(file))).toMatch(/^api-[0-9a-f]{12}$/)
    const componentsOf = (file: string): string[] => parseModel(readFileSync(file, 'utf8'), MODEL_FILE).mechanics?.components.map(component => component.path) ?? []
    expect(componentsOf(workFile)).toEqual(['src/alpha.ts'])
    expect(componentsOf(ossFile)).toEqual(['src/beta.ts'])
  })

  it('names the engram directory after the real path, so a symlink to a repository reaches the same engram', () => {
    const dir = foreignRepository()
    const link = path.join(mkdtempSync(path.join(tmpdir(), 'construct-discovery-link-')), 'shop')
    symlinkSync(dir, link)
    expect(engramDirectoryName(link)).toBe(engramDirectoryName(dir))
  })

  async function initRepository(): Promise<string> {
    const dir = mkdtempSync(path.join(tmpdir(), 'construct-discovery-init-'))
    await runInit(ui, { dir, yes: true, dryRun: false, preset: 'node-backend', ai: 'claude' })
    git(dir, 'init', '-q')
    git(dir, 'add', '-A')
    git(dir, 'commit', '-qm', 'init')
    return dir
  }

  it('writes the engram of an init repository into its own construct.model.json, keeps its facts and claims, and puts the mechanics under .construct', async () => {
    const dir = await initRepository()
    const before = parseModel(readFileSync(path.join(dir, MODEL_FILE), 'utf8'), MODEL_FILE)
    const place = { attached: false, home: home() }
    const file = writeEngram(dir, place)
    expect(file).toBe(path.join(dir, MODEL_FILE))
    const after = parseModel(readFileSync(file, 'utf8'), MODEL_FILE)
    expect([after.facts, after.claims, after.mechanics]).toEqual([before.facts, before.claims, undefined])
    const mechanics = parseMechanicsDocument(readFileSync(path.join(dir, MECHANICS_FILE), 'utf8'), MECHANICS_FILE)
    expect(mechanics.components.some(component => component.path === 'src/app.ts')).toBe(true)
    const repository = repositoryFilesAt(dir)
    expect(readEngram(repository, repository, place)?.mechanics).toEqual(mechanics)
  })

  it('the Engram is given as files to write and nothing is written', () => {
    const dir = foreignRepository()
    const repository = repositoryFilesAt(dir)
    const mechanics = mechanicsAt(dir)
    const attached = { attached: true, home: home() }
    const folder = engramFolder(dir, attached)
    const beside = engramFiles(repositoryFilesAt(folder), repository, attached, mechanics)
    const own = engramFiles(repository, repository, { attached: false }, mechanics)

    expect(beside.map(file => file.path)).toEqual([path.join(home(), ENGRAM_HOME_DIR, engramDirectoryName(dir), MODEL_FILE)])
    expect(own.map(file => file.path)).toEqual([path.join(dir, MODEL_FILE), path.join(dir, MECHANICS_FILE)])
    expect(parseModel(beside[0]!.text, MODEL_FILE).mechanics).toEqual(mechanics)
    expect(parseModel(own[0]!.text, MODEL_FILE).mechanics).toBeUndefined()
    expect(own[1]!.text).toBe(`${JSON.stringify({ modelVersion: MODEL_VERSION, mechanics }, null, 2)}\n`)
    expect(existsSync(folder)).toBe(false)
    expect(git(dir, 'status', '--porcelain', '--ignored')).toBe('')

    expect(readFileSync(writeEngram(dir, attached), 'utf8')).toBe(beside[0]!.text)
    writeEngram(dir, { attached: false, home: home() })
    expect(own.map(file => readFileSync(file.path, 'utf8'))).toEqual(own.map(file => file.text))
  })

  it('refuses a mechanics file that is there and cannot be read, and reads a missing one as no mechanics', () => {
    const dir = foreignRepository()
    const repository = repositoryFilesAt(dir)
    writeEngram(dir, { attached: false, home: home() })
    rmSync(path.join(dir, MECHANICS_FILE))
    expect(readEngram(repository, repository, { attached: false })?.mechanics).toBeUndefined()
    mkdirSync(path.join(dir, MECHANICS_FILE))
    expect(() => readEngram(repository, repository, { attached: false })).toThrow(`${MECHANICS_FILE} is there and cannot be read`)
  })

  it('drops the mechanics an earlier build wrote into the tracked construct.model.json of an init repository', async () => {
    const dir = await initRepository()
    const model = JSON.parse(readFileSync(path.join(dir, MODEL_FILE), 'utf8')) as Record<string, unknown>
    writeFileSync(path.join(dir, MODEL_FILE), `${JSON.stringify({ ...model, mechanics: mechanicsAt(dir) }, null, 2)}\n`)
    writeEngram(dir, { attached: false, home: home() })
    expect(parseModel(readFileSync(path.join(dir, MODEL_FILE), 'utf8'), MODEL_FILE).mechanics).toBeUndefined()
  })

  it('refuses a mechanics document a later build wrote', () => {
    const later = JSON.stringify({ modelVersion: MODEL_VERSION + 1, mechanics: {} })
    expect(() => parseMechanicsDocument(later, MECHANICS_FILE)).toThrow(RecordAheadOfReader)
  })
})

describe('the module scan reads imports and calls from code, not from comments or strings', () => {
  it('ignores an import or a call that sits in a comment or a string', () => {
    const reading = scanModule([
      '// import { a } from \'./a.js\'',
      'const text = "import { b } from \'./b.js\'"',
      '/* c() */',
      'import { c } from \'./c.js\'',
      'c()',
      '',
    ].join('\n'))
    expect(reading.imports.map(entry => entry.specifier)).toEqual(['./c.js'])
    expect(reading.calls).toEqual([{ name: 'c', member: false, line: 5 }])
  })
})

describe('the module scan keeps each statement on its own line', () => {
  it('reads an import or a re-export at its own line when a local export precedes it', () => {
    const reexport = scanModule('export { A }\nexport { b } from \'./b.js\'\n')
    expect(reexport.imports).toEqual([{ specifier: './b.js', line: 2, bindings: [], namespaces: [] }])
    const imported = scanModule('export function a() {}\nimport { c } from \'./c.js\'\nc()\n')
    expect(imported.imports).toEqual([{ specifier: './c.js', line: 2, bindings: ['c'], namespaces: [] }])
    expect(imported.calls).toEqual([{ name: 'c', member: false, line: 3 }])
  })
})

describe('discovery reads only what git holds and only inside the repository', () => {
  it('reads the whole tracked list when it is longer than a mebibyte', () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'construct-discovery-large-'))
    git(dir, 'init', '-q')
    const blob = execFileSync('git', ['hash-object', '-w', '--stdin'], { cwd: dir, encoding: 'utf8', input: '' }).trim()
    const paths = Array.from({ length: 12000 }, (_, index) => `${'d'.repeat(90)}/file-${String(index).padStart(6, '0')}.txt`)
    execFileSync('git', ['update-index', '--add', '--index-info'], { cwd: dir, input: paths.map(entry => `100644 ${blob} 0\t${entry}\n`).join('') })
    const reading = readTrackedFiles(dir)
    expect(reading.stdout.length).toBeGreaterThan(1024 * 1024)
    expect(reading.exit).toBe(0)
    expect(reading.stdout.split('\0').filter(entry => entry !== '')).toEqual(paths)
  })

  it('reads no file through a tracked symlink', () => {
    const outside = mkdtempSync(path.join(tmpdir(), 'construct-discovery-outside-'))
    writeFileSync(path.join(outside, 'target.ts'), 'import { leak } from \'./outside-marker.js\'\nleak()\n')
    const dir = foreignRepository({ 'a.ts': 'export const a = 1\n' })
    symlinkSync(path.join(outside, 'target.ts'), path.join(dir, 'link.ts'))
    git(dir, 'add', '-A')
    git(dir, 'commit', '-qm', 'link')
    const mechanics = mechanicsAt(dir)
    expect(mechanics.components.map(component => component.path)).toEqual(['a.ts', 'link.ts'])
    expect(mechanics.components.find(component => component.path === 'link.ts')).toEqual({ id: 'link.ts', path: 'link.ts', relations: 'unknown', reason: 'unreadable' })
    expect(mechanics.relations.some(relation => relation.from === 'link.ts')).toBe(false)
    expect(readFileSync(writeEngram(dir, { attached: true, home: home() }), 'utf8')).not.toContain('outside-marker')
  })
  it('reads no file through a directory that became a symlink after the commit', () => {
    const outside = mkdtempSync(path.join(tmpdir(), 'construct-discovery-outside-dir-'))
    writeFileSync(path.join(outside, 'a.ts'), 'import { leak } from \'./outside-marker.js\'\nleak()\n')
    const dir = foreignRepository({ 'src/a.ts': 'export const a = 1\n' })
    rmSync(path.join(dir, 'src'), { recursive: true, force: true })
    symlinkSync(outside, path.join(dir, 'src'))
    const mechanics = mechanicsAt(dir)
    expect(mechanics.components.find(component => component.path === 'src/a.ts')?.relations).toBe('unknown')
    expect(mechanics.relations.some(relation => relation.from === 'src/a.ts')).toBe(false)
    expect(readFileSync(writeEngram(dir, { attached: true, home: home() }), 'utf8')).not.toContain('outside-marker')
  })
})

describe('the model refuses a mechanics block that contradicts itself', () => {
  const command = { command: 'git rev-parse HEAD', exit: 0, effects: [] }
  const found = {
    identity: { sha: 'a'.repeat(40), status: 'found', source: command },
    tree: { status: 'found', source: command },
    components: [{ id: 'a.ts', path: 'a.ts' }, { id: 'b.ts', path: 'b.ts' }],
    relations: [{ from: 'a.ts', to: 'b.ts', kind: 'imports', specifier: './b.js', status: 'found', source: { path: 'a.ts', line: 1 } }],
  }
  const document = (mechanics: unknown): string => JSON.stringify({ modelVersion: MODEL_VERSION, facts: [], claims: [], hypotheses: [], stages: [], nodes: [], links: [], mechanics })
  const refused: Array<[string, unknown]> = [
    ['a component with a state', { ...found, components: [{ id: 'a.ts', path: 'a.ts', state: 'verified' }] }],
    ['a component with a stage', { ...found, components: [{ id: 'a.ts', path: 'a.ts', stage: 'build' }] }],
    ['an unknown relation with a target', { ...found, relations: [{ ...found.relations[0], status: 'unknown' }] }],
    ['a found relation naming no component', { ...found, relations: [{ ...found.relations[0], to: 'c.ts' }] }],
    ['a duplicate component id', { ...found, components: [{ id: 'a.ts', path: 'a.ts' }, { id: 'a.ts', path: 'a.ts' }] }],
    ['a found identity with no sha', { ...found, identity: { ...found.identity, sha: null } }],
    ['an unknown identity with a sha', { ...found, identity: { ...found.identity, status: 'unknown' } }],
    ['an unknown tree with components', { ...found, tree: { ...found.tree, status: 'unknown' } }],
    ['a component whose relations are unknown with no reason', { ...found, components: [{ id: 'a.ts', path: 'a.ts', relations: 'unknown' }, found.components[1]] }],
    ['a component whose relations are found with a reason', { ...found, components: [{ id: 'a.ts', path: 'a.ts', relations: 'found', reason: 'unreadable' }, found.components[1]] }],
    ['a component with a reason outside the vocabulary', { ...found, components: [{ id: 'a.ts', path: 'a.ts', relations: 'unknown', reason: 'binary' }, found.components[1]] }],
  ]

  it('accepts the block that is consistent, and reads a component written before relations were recorded as found', () => {
    expect(parseModel(document(found), MODEL_FILE).mechanics?.components).toEqual([{ id: 'a.ts', path: 'a.ts', relations: 'found' }, { id: 'b.ts', path: 'b.ts', relations: 'found' }])
  })

  it('refuses a mechanics block whose component carries a state or whose status contradicts its evidence', () => {
    for (const [, mechanics] of refused)
      expect(() => parseModel(document(mechanics), MODEL_FILE)).toThrow()
  })
})
