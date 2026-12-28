import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import process from 'node:process'
import { build } from 'tsup'
import { afterEach, describe, expect, it } from 'vitest'
import { BUS_DB_VARIABLE } from '../scripts/core/layout/bus-path.js'
import { productBuild } from '../tsup.config.js'

const REPOSITORY = path.resolve(import.meta.dirname, '..')
const FACTORY_SOURCE = 'scripts/'
const SHARED_WITH_THE_PRODUCT = ['scripts/cli/board-page/question-options.ts', 'scripts/owner/channel.ts', 'scripts/core/command-registry/consumer-commands.ts', 'scripts/core/layout/session-marks.ts', 'scripts/core/ports/process-listing.ts', 'scripts/core/layout/bus-path.ts', 'scripts/core/bus-readings.ts', 'scripts/core/ports/read-only-bus.ts', 'scripts/core/card/card-reads.ts', 'scripts/core/events-query.ts', 'scripts/core/tasks-query.ts', 'scripts/core/session/roles.ts', 'scripts/core/session/window-live.ts', 'scripts/core/session/cadence.ts', 'scripts/core/pr/merge-event.ts', 'scripts/core/pr/pr-readings.ts', 'scripts/core/plan/plan-readings.ts', 'scripts/core/ports/question.ts', 'scripts/core/stored.ts', 'scripts/core/events/stored-event.ts', 'scripts/core/projection-types.ts', 'scripts/core/layout/handoff-dir.ts', 'scripts/core/session/handoff-status.ts', 'scripts/core/events/events.ts', 'scripts/core/layout/factory-paths.ts', 'scripts/core/layout/generated-files.ts', 'scripts/core/command-registry/owner-commands.ts', 'scripts/policy/decisions/decisions.ts', 'scripts/policy/derived-files.ts', 'scripts/policy/live-decision.ts', 'scripts/policy/placement-growth.ts', 'scripts/policy/question-decider.ts', 'scripts/policy/touch-scope.ts']
const BUS_STORE_MODULE = 'node:sqlite'
const BUS_STORE_READER = 'scripts/core/ports/read-only-bus.ts'
const SPAWN_MODULE = 'node:child_process'
const SPAWN_CARRIERS = ['src/commands/board/opener.ts', 'src/commands/intake/bash-syntax.ts', 'src/detect/git.ts', 'src/detect/package-manager.ts']
const STATIC_IMPORT = 'import-statement'
const DYNAMIC_IMPORT = 'dynamic-import'
const OPTIONAL_PTY = { input: 'src/commands/board/pty.ts', path: 'node-pty' }
const TERMINAL_PACKAGES = /node_modules\/.*(?:node-pty|@xterm)/
const BUS_STORE_OPEN = /DatabaseSync\(([^)]*)\)/g
const READ_ONLY_OPEN = /readOnly:\s*true/
const BUILTIN_REACH = /getBuiltinModule\(/
const BUS_WRITE_STATEMENT = /\b(?:INSERT\s+INTO|CREATE\s+(?:TABLE|INDEX|TRIGGER|VIEW)|DELETE\s+FROM|DROP\s+TABLE|ALTER\s+TABLE|UPDATE\s+\w+\s+SET)\b/
const EXPERIMENTAL_WARNING = 'ExperimentalWarning'
const BUILD_TIMEOUT_MS = 120_000

interface BundleImport { path: string, kind: string, external?: boolean }
type BundleInputs = Record<string, { imports: BundleImport[] }>

const roots: string[] = []

afterEach(() => {
  for (const root of roots.splice(0))
    rmSync(root, { recursive: true, force: true })
})

function scratch(): string {
  const root = mkdtempSync(path.join(tmpdir(), 'delivery-boundary-'))
  roots.push(root)
  return root
}

function scratchBesideDependencies(): string {
  const cache = path.join(REPOSITORY, 'node_modules', '.cache')
  mkdirSync(cache, { recursive: true })
  const outDir = mkdtempSync(path.join(cache, 'delivery-boundary-'))
  roots.push(outDir)
  return outDir
}

interface ProductBundle { cli: string, inputs: BundleInputs }

async function buildProduct(outDir: string): Promise<ProductBundle> {
  await build({ ...productBuild, outDir, metafile: true, silent: true, config: false })
  const metafile = JSON.parse(readFileSync(path.join(outDir, 'metafile-esm.json'), 'utf8')) as { inputs: BundleInputs }
  return { cli: path.join(outDir, 'cli.js'), inputs: metafile.inputs }
}

function isTheOptionalPty(input: string, found: BundleImport): boolean {
  return input === OPTIONAL_PTY.input && found.kind === DYNAMIC_IMPORT && found.path === OPTIONAL_PTY.path
}

function boundaryCrossings(inputs: BundleInputs): string[] {
  return Object.entries(inputs).flatMap(([input, { imports }]) => [
    ...(input.startsWith(FACTORY_SOURCE) && !SHARED_WITH_THE_PRODUCT.includes(input) ? [`${input}: bus code in the product`] : []),
    ...imports.filter(found => found.kind !== STATIC_IMPORT && !isTheOptionalPty(input, found)).map(found => `${input}: ${found.kind} of ${found.path}`),
    ...imports.filter(found => found.path === BUS_STORE_MODULE && input !== BUS_STORE_READER).map(() => `${input}: ${BUS_STORE_MODULE} outside ${BUS_STORE_READER}`),
    ...imports.filter(found => found.path === SPAWN_MODULE && !SPAWN_CARRIERS.includes(input)).map(() => `${input}: ${SPAWN_MODULE} outside the spawn carriers`),
  ])
}

describe('the product boundary of dist/cli.js', () => {
  it('names a dynamic import() other than the pty import of node-pty, a require, child_process outside its carriers and node:sqlite outside its reader', () => {
    expect(boundaryCrossings({
      'src/a.ts': { imports: [{ path: './b.js', kind: 'dynamic-import' }, { path: 'node:fs', kind: 'require-call', external: true }] },
      'src/b.ts': { imports: [{ path: SPAWN_MODULE, kind: STATIC_IMPORT, external: true }, { path: BUS_STORE_MODULE, kind: STATIC_IMPORT, external: true }] },
      [BUS_STORE_READER]: { imports: [{ path: BUS_STORE_MODULE, kind: STATIC_IMPORT, external: true }] },
      [SPAWN_CARRIERS[0]]: { imports: [{ path: SPAWN_MODULE, kind: STATIC_IMPORT, external: true }] },
      [OPTIONAL_PTY.input]: { imports: [{ path: OPTIONAL_PTY.path, kind: DYNAMIC_IMPORT, external: true }, { path: 'node-pty/lib/index.js', kind: DYNAMIC_IMPORT, external: true }, { path: OPTIONAL_PTY.path, kind: 'require-call', external: true }] },
      'src/c.ts': { imports: [{ path: OPTIONAL_PTY.path, kind: DYNAMIC_IMPORT, external: true }] },
      'scripts/core/db.ts': { imports: [] },
    })).toEqual([
      'src/a.ts: dynamic-import of ./b.js',
      'src/a.ts: require-call of node:fs',
      `src/b.ts: ${BUS_STORE_MODULE} outside ${BUS_STORE_READER}`,
      `src/b.ts: ${SPAWN_MODULE} outside the spawn carriers`,
      `${OPTIONAL_PTY.input}: dynamic-import of node-pty/lib/index.js`,
      `${OPTIONAL_PTY.input}: require-call of ${OPTIONAL_PTY.path}`,
      `src/c.ts: dynamic-import of ${OPTIONAL_PTY.path}`,
      'scripts/core/db.ts: bus code in the product',
    ])
  })

  it('the product build imports node:sqlite statically from its reader alone, opens it read-only, and the cli runs through its own shebang without the bus writer or an ExperimentalWarning', async () => {
    const root = scratch()
    const bundle = await buildProduct(scratchBesideDependencies())
    expect(Object.keys(bundle.inputs).some(input => input.startsWith('src/'))).toBe(true)
    expect(boundaryCrossings(bundle.inputs)).toEqual([])
    expect(Object.keys(bundle.inputs).filter(input => TERMINAL_PACKAGES.test(input))).toEqual([])
    expect(bundle.inputs[OPTIONAL_PTY.input]?.imports).toContainEqual({ path: OPTIONAL_PTY.path, kind: DYNAMIC_IMPORT, external: true })
    expect(bundle.inputs[BUS_STORE_READER]?.imports).toContainEqual(expect.objectContaining({ path: BUS_STORE_MODULE, kind: STATIC_IMPORT }))
    const cli = readFileSync(bundle.cli, 'utf8')
    expect(cli).not.toMatch(BUILTIN_REACH)
    const opens = [...cli.matchAll(BUS_STORE_OPEN)].map(([, options]) => options)
    expect(opens).toHaveLength(1)
    expect(opens[0]).toMatch(READ_ONLY_OPEN)
    expect(cli).not.toMatch(BUS_WRITE_STATEMENT)

    const repo = path.join(root, 'repo')
    mkdirSync(path.join(repo, 'src'), { recursive: true })
    writeFileSync(path.join(repo, 'src', 'a.ts'), '')
    const draft = path.join(root, 'draft.json')
    writeFileSync(draft, JSON.stringify({ choices: [], choicesChecked: 'the drafted paths were read', cards: [{ name: 'boundary-card', kind: 'implement', milestone: 'runner', size: 'S', contour: 'cheap', decision: 'owner', who: 'shift', touches: ['src/a.ts'], task: 'Cross the boundary.', witnesses: ['`pnpm run quality` is green'] }] }))
    const taken = path.join(root, 'taken.txt')
    writeFileSync(taken, '12\n')
    const parking = path.join(root, 'parking')
    const run = spawnSync(bundle.cli, ['intake', '--draft', draft, '--taken', taken, '--parking', parking, '--dir', repo, '--plain'], { cwd: root, encoding: 'utf8', env: { ...process.env, NODE_OPTIONS: '', [BUS_DB_VARIABLE]: path.join(root, 'bus.db') } })
    expect(run.status, run.stderr).toBe(0)
    expect(run.stderr).not.toContain(EXPERIMENTAL_WARNING)
    expect(existsSync(path.join(parking, '13.md'))).toBe(true)
    expect(existsSync(path.join(root, 'bus.db'))).toBe(false)
  }, BUILD_TIMEOUT_MS)
})
