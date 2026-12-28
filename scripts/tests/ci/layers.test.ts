import { spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import process from 'node:process'
import { pathToFileURL } from 'node:url'
import { afterEach, describe, expect, it } from 'vitest'
import { selectRun } from '../../ci/layers.js'
import { cruise } from '../../ci/select.js'
import { layerIn, layerOf, readLayerMap } from '../../core/quality/layer-map.js'

const REPO_ROOT = path.resolve(import.meta.dirname, '..', '..', '..')
const DEPCRUISE = path.join(REPO_ROOT, 'node_modules', 'dependency-cruiser', 'bin', 'dependency-cruiser.mjs')
const LAYER_CONFIG = path.join(REPO_ROOT, '.dependency-cruiser.mjs')
const LAYER_BASELINE = path.join(REPO_ROOT, '.dependency-cruiser-known-violations.json')
const LAYERS_CHECK = 'depcruise --config .dependency-cruiser.mjs --ignore-known .dependency-cruiser-known-violations.json scripts src'
const CRUISE_TIMEOUT_MS = 240_000
const FACTORY_SCRIPT_IMPORTERS = [
  'scripts/core/a.ts',
  'scripts/ports/a.ts',
  'scripts/policy/a.ts',
  'scripts/nodes/a.ts',
  'scripts/supervisor/a.ts',
  'scripts/window/a.ts',
  'scripts/intake/a.ts',
  'scripts/cli/a.ts',
  'scripts/morse/cli.ts',
]
const MORSE_OUTSIDE_FACTORY = 'scripts/morse/a.ts'

const roots: string[] = []

afterEach(() => {
  for (const root of roots.splice(0))
    rmSync(root, { recursive: true, force: true })
})

interface Cruise { status: number | null, violations: string[] }
interface Rule { name: string, from: { path: string | string[] }, to: { path: string | string[], pathNot?: string | string[] } }

function depcruise(cwd: string, args: string[]): Cruise {
  const check = spawnSync(process.execPath, [DEPCRUISE, ...args], { cwd, encoding: 'utf8' })
  const run = spawnSync(process.execPath, [DEPCRUISE, ...args, '--output-type', 'json'], { cwd, encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 })
  if (run.stdout === '')
    throw new Error(`depcruise printed no result: ${run.stderr}`)
  const result = JSON.parse(run.stdout) as { summary: { violations: { rule: { name: string, severity: string }, from: string, to: string }[] } }
  return {
    status: check.status,
    violations: result.summary.violations
      .filter(violation => violation.rule.severity !== 'ignore')
      .map(violation => `${violation.rule.name} ${violation.from} -> ${violation.to}`),
  }
}

function sampleTree(files: Record<string, string>): string {
  const root = mkdtempSync(path.join(tmpdir(), 'layers-'))
  roots.push(root)
  for (const [file, text] of Object.entries({ 'tsconfig.json': '{}\n', ...files })) {
    mkdirSync(path.dirname(path.join(root, file)), { recursive: true })
    writeFileSync(path.join(root, file), text)
  }
  return root
}

function specifier(from: string, to: string): string {
  const relative = path.posix.relative(path.posix.dirname(from), to).replace(/\.ts$/, '.js')
  return relative.startsWith('.') ? relative : `./${relative}`
}

function importing(edges: [from: string, ...to: string[]][]): Record<string, string> {
  const files: Record<string, string> = {}
  for (const [from, ...targets] of edges) {
    files[from] = `${targets.map(to => `import '${specifier(from, to)}'`).join('\n')}\nexport {}\n`
    for (const to of targets)
      files[to] ??= 'export {}\n'
  }
  return files
}

function violationsOf(edges: [from: string, ...to: string[]][], ...roots: string[]): Cruise {
  return depcruise(sampleTree(importing(edges)), ['--config', LAYER_CONFIG, ...roots])
}

function packageScripts(): Record<string, string> {
  return (JSON.parse(readFileSync(path.join(REPO_ROOT, 'package.json'), 'utf8')) as { scripts: Record<string, string> }).scripts
}

async function configuredRules(): Promise<Rule[]> {
  const loaded = await import(pathToFileURL(LAYER_CONFIG).href) as { default: { forbidden: Rule[] } }
  return loaded.default.forbidden
}

function recordedViolations(): string[] {
  const recorded = JSON.parse(readFileSync(LAYER_BASELINE, 'utf8')) as { rule: { name: string }, from: string, to: string }[]
  return recorded.map(violation => `${violation.rule.name} ${violation.from} -> ${violation.to}`)
}

function scriptsImportedBySrc(): Set<string> {
  const run = spawnSync(process.execPath, [DEPCRUISE, '--config', LAYER_CONFIG, '--output-type', 'json', 'src'], { cwd: REPO_ROOT, encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 })
  if (run.stdout === '')
    throw new Error(`depcruise printed no result: ${run.stderr}`)
  const result = JSON.parse(run.stdout) as { modules: { source: string, dependencies: { resolved: string }[] }[] }
  return new Set(result.modules
    .filter(module => module.source.startsWith('src/'))
    .flatMap(module => module.dependencies.map(dependency => dependency.resolved))
    .filter(resolved => resolved.startsWith('scripts/')))
}

function scriptFiles(): string[] {
  return readdirSync(path.join(REPO_ROOT, 'scripts'), { recursive: true, withFileTypes: true })
    .filter(entry => entry.isFile() && entry.name.endsWith('.ts'))
    .map(entry => path.posix.join(path.relative(REPO_ROOT, entry.parentPath).split(path.sep).join('/'), entry.name))
    .filter(file => !file.startsWith('scripts/tests/'))
    .sort()
}

function nodeShapedFiles(): string[] {
  const found: string[] = []
  for (const entry of readdirSync(path.join(REPO_ROOT, 'scripts'), { recursive: true, withFileTypes: true })) {
    const relative = path.posix.join(path.relative(REPO_ROOT, entry.parentPath).split(path.sep).join('/'), entry.name)
    if (entry.isFile() && /(?:^|-)(?:worker|executor|starter)\.ts$/.test(entry.name) && !relative.startsWith('scripts/tests/'))
      found.push(relative)
  }
  return found.sort()
}

describe('the layer rules hold over scripts and src', () => {
  it('runs the layer check against the recorded baseline in the harness', () => {
    expect(packageScripts()['layers:check']).toBe(LAYERS_CHECK)
  })

  it('finds no layer violation in this repository beyond the recorded baseline', () => {
    expect(depcruise(REPO_ROOT, LAYERS_CHECK.split(' ').slice(1))).toEqual({ status: 0, violations: [] })
  }, CRUISE_TIMEOUT_MS)

  it('the code of each node lives in one folder nodes/<name>/', () => {
    const files = nodeShapedFiles()
    const elsewhere = files.filter(file => !/^scripts\/nodes\/([a-z]+)\/\1-(?:[a-z]+-)?(?:worker|executor|starter)\.ts$/.test(file))
    expect(elsewhere).toEqual(['scripts/ladder/ladder-starter.ts', 'scripts/supervisor/recorded-worker.ts'])
    const folders = readdirSync(path.join(REPO_ROOT, 'scripts', 'nodes'), { withFileTypes: true }).filter(entry => entry.isDirectory()).map(entry => entry.name).sort()
    expect(folders).toEqual([...new Set(files.filter(file => file.startsWith('scripts/nodes/')).map(file => file.split('/')[2]!))].sort())
    expect(files).toContain('scripts/nodes/merge/merge-executor.ts')
  })

  it('the recorded baseline holds exactly the violations the rules find', () => {
    const found = depcruise(REPO_ROOT, ['--config', LAYER_CONFIG, 'scripts', 'src']).violations
    const recorded = recordedViolations()
    expect(recorded.filter(violation => !found.includes(violation))).toEqual([])
    expect(found.filter(violation => !recorded.includes(violation))).toEqual([])
  }, CRUISE_TIMEOUT_MS)

  it('refuses an import from the bus core into a service module', () => {
    const result = violationsOf([
      ['scripts/core/db.ts', 'scripts/nodes/review/review-worker.ts', 'scripts/ladder/ladder-starter.ts'],
    ], 'scripts')
    expect(result.violations.sort()).toEqual([
      'bus-core-imports-no-service scripts/core/db.ts -> scripts/ladder/ladder-starter.ts',
      'bus-core-imports-no-service scripts/core/db.ts -> scripts/nodes/review/review-worker.ts',
    ])
  }, CRUISE_TIMEOUT_MS)

  it('lets the process roots the module spec lists import the composition module, and refuses every other importer', () => {
    const result = violationsOf([
      ['scripts/supervisor/reduce-root.ts', 'scripts/supervisor/composition.ts'],
      ['scripts/owner/inbox-root.ts', 'scripts/supervisor/composition.ts'],
      ['scripts/core/reducer.ts', 'scripts/supervisor/composition.ts'],
      ['scripts/nodes/review/review-root.ts', 'scripts/supervisor/composition.ts'],
      ['scripts/core/events/events.ts', 'scripts/supervisor/composition.ts'],
      ['scripts/supervisor/heartbeat-root.ts', 'scripts/supervisor/composition.ts'],
      ['scripts/supervisor/scheduler.ts', 'scripts/supervisor/composition.ts'],
    ], 'scripts')
    expect(result.violations.sort()).toEqual([
      'composition-module-only-from-its-listed-roots scripts/core/events/events.ts -> scripts/supervisor/composition.ts',
      'composition-module-only-from-its-listed-roots scripts/core/reducer.ts -> scripts/supervisor/composition.ts',
      'composition-module-only-from-its-listed-roots scripts/supervisor/scheduler.ts -> scripts/supervisor/composition.ts',
    ])
  }, CRUISE_TIMEOUT_MS)

  it('refuses a cycle inside the bus core', () => {
    const root = sampleTree({
      'scripts/core/db.ts': 'import { reduce } from \'./reducer.js\'\nexport const db = () => reduce\n',
      'scripts/core/reducer.ts': 'import { db } from \'./db.js\'\nexport const reduce = () => db\n',
    })
    expect(depcruise(root, ['--config', LAYER_CONFIG, 'scripts'])).toEqual({ status: 1, violations: ['no-circular-bus-core scripts/core/db.ts -> scripts/core/reducer.ts'] })
  }, CRUISE_TIMEOUT_MS)

  it('refuses an import from the product into a core file outside the named ones', () => {
    expect(violationsOf([['src/cli.ts', 'scripts/core/db.ts']], 'src', 'scripts')).toEqual({ status: 1, violations: ['src-imports-no-script src/cli.ts -> scripts/core/db.ts'] })
  }, CRUISE_TIMEOUT_MS)

  it('refuses an import from the product into a contour other than core', () => {
    expect(violationsOf([['src/cli.ts', 'scripts/ports/gh.ts']], 'src', 'scripts')).toEqual({ status: 1, violations: ['src-imports-no-script src/cli.ts -> scripts/ports/gh.ts'] })
  }, CRUISE_TIMEOUT_MS)

  it('lets the product import the named core files and the owner channel', () => {
    expect(violationsOf([['src/cli.ts', 'scripts/core/events/events.ts', 'scripts/core/layout/factory-paths.ts', 'scripts/owner/channel.ts']], 'src', 'scripts')).toEqual({ status: 0, violations: [] })
  }, CRUISE_TIMEOUT_MS)

  it('the script files the product may import are exactly the ones it imports', async () => {
    const rule = (await configuredRules()).find(candidate => candidate.name === 'src-imports-no-script')!
    const admitting = [rule.to.pathNot ?? []].flat().map(pattern => new RegExp(pattern))
    const admitted = scriptFiles().filter(file => admitting.some(pattern => pattern.test(file)))
    const imported = scriptsImportedBySrc()
    expect(admitted.length).toBeGreaterThan(0)
    expect(admitted.filter(file => !imported.has(file))).toEqual([])
  }, CRUISE_TIMEOUT_MS)

  it('refuses an import from the core contour into the owner scripts or the commands', () => {
    const result = violationsOf([['scripts/core/events/events.ts', 'scripts/owner/channel.ts', 'src/commands/doctor/index.ts']], 'scripts', 'src')
    expect(result.violations.sort()).toEqual([
      'core-imports-no-factory scripts/core/events/events.ts -> scripts/owner/channel.ts',
      'core-imports-no-factory scripts/core/events/events.ts -> src/commands/doctor/index.ts',
    ])
  }, CRUISE_TIMEOUT_MS)

  it('refuses an import from the factory contours into the intake command for an event name', () => {
    expect(violationsOf([['scripts/intake/a.ts', 'src/commands/intake/index.ts']], 'scripts', 'src')).toEqual({ status: 1, violations: ['takes-event-names-from-core scripts/intake/a.ts -> src/commands/intake/index.ts'] })
  }, CRUISE_TIMEOUT_MS)

  it('refuses the intake command for an event name from one importer of every factory script contour, and not from a morse file other than its cli', () => {
    const intakeCommand = 'src/commands/intake/index.ts'
    const run = violationsOf([...FACTORY_SCRIPT_IMPORTERS, MORSE_OUTSIDE_FACTORY].map(importer => [importer, intakeCommand]), 'scripts', 'src')
    expect(run.status).toBe(run.violations.length)
    expect(run.violations.filter(violation => violation.startsWith('takes-event-names-from-core ')).sort())
      .toEqual(FACTORY_SCRIPT_IMPORTERS.map(importer => `takes-event-names-from-core ${importer} -> ${intakeCommand}`).sort())
  }, CRUISE_TIMEOUT_MS)
})

describe('the CI selector reads its layers from the one layer map', () => {
  it('the CI selector takes the layer of a file from the layer map', () => {
    const map = { files: { 'scripts/core/queue.ts': 'queue' }, folders: { 'scripts/core/': 'core', 'src/': 'src' } }
    expect(layerIn(map, 'scripts/core/queue.ts')).toBe('queue')
    expect(layerIn(map, 'scripts/core/lease.ts')).toBe('core')
    expect(layerIn(map, 'scripts/ladder/launch.ts')).toBe('ladder')
    expect(layerIn(map, 'bin/index.ts')).toBeNull()
    const recorded = readLayerMap()
    for (const [file, layer] of Object.entries(recorded.files))
      expect([file, layerOf(file)]).toEqual([file, layer])
  })

  it('a file two folders of the map claim belongs to both layers', () => {
    expect(layerIn({ files: {}, folders: { 'scripts/': 'scripts', 'scripts/core/': 'core' } }, 'scripts/core/db.ts')).toBe('core,scripts')
  })
})

describe('a test that scans the scripts or src tree runs on every pull request', () => {
  it('a diff of only scripts/cli/board-page.ts selects scripts/tests/core/events.test.ts', () => {
    const run = selectRun(['scripts/cli/board-page.ts'], cruise(), test => readFileSync(path.join(REPO_ROOT, test), 'utf8'))
    expect(run.kind === 'layers' ? run.tests : run.why).toContain('scripts/tests/core/events.test.ts')
  }, CRUISE_TIMEOUT_MS)
})
