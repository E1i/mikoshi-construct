import type { ScriptSurface, Surface } from '../../scripts/contract/surface.js'
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { REFUSAL_NOT_READ, REFUSED_BY_STRICT_PARSE_ARGS, scriptSurfaces, undeclaredScripts } from '../../scripts/contract/surface.js'

const RECORDED = JSON.parse(readFileSync(path.resolve(import.meta.dirname, '../../contract/surface.json'), 'utf8')) as Pick<Surface, 'scripts'>

const SCRIPTS_WITH_FLAGS_IN_THE_GAP_REPORT = [
  'approve',
  'board',
  'bus:agent',
  'bus:bg',
  'bus:launch',
  'bus:netwatch',
  'bus:report',
  'bus:request',
  'bus:review',
  'bus:slot',
  'card',
  'card:measure',
  'checks:catalog',
  'checks:matrix',
  'ci:select',
  'contract:bump',
  'contract:update',
  'decisions:add',
  'done:check',
  'factory:start',
  'gate:window',
  'ghosts:cleanup',
  'ghosts:expect-sample',
  'ghosts:hash',
  'ghosts:launch',
  'ghosts:role',
  'ghosts:verdict',
  'ghosts:watch',
  'handoff:write',
  'intake',
  'miko',
  'miko:watch',
  'morse:predict',
  'owner:command',
  'release',
  'shard',
  'task:close',
  'task:start',
  'test:weights',
]

const STRICT_ENTRY = `import { parseArgs } from 'node:util'
const APPLY_FLAG = 'apply'
const { values } = parseArgs({ args: process.argv.slice(2), options: { card: { type: 'string' }, [APPLY_FLAG]: { type: 'boolean' } } })
if (values.card === undefined)
  process.exitCode = 2
`

const LOOSE_ENTRY = `const args = process.argv.slice(2)
const json = args.includes('--json')
console.log(\`usage: pnpm loose [--\${'tail'}]\`, json)
if (args.includes('--once'))
  process.exit(3)
`

const LENIENT_ENTRY = `import { parseArgs } from 'node:util'
const OPTIONS = { verbose: { type: 'boolean' } } satisfies Record<string, unknown>
const { values } = parseArgs(({ options: OPTIONS, strict: false } as const))
const depth = values.verbose ? 2 : 1
console.log(\`--depth=\${depth}\`)
const result = { exitCode: 4 }
process.exitCode = result.exitCode
`

const WITH_UNDECLARED_FLAG = LOOSE_ENTRY.replace('\'--once\'', '\'--once\') || args.includes(\'--since\'')

function tree(entries: Record<string, string>): string {
  const root = mkdtempSync(path.join(tmpdir(), 'construct-surface-scripts-'))
  mkdirSync(path.join(root, 'scripts'))
  for (const [name, source] of Object.entries(entries))
    writeFileSync(path.join(root, 'scripts', `${name}.ts`), source)
  const scripts = Object.fromEntries(Object.keys(entries).map(name => [name, `node --import tsx scripts/${name}.ts`]))
  writeFileSync(path.join(root, 'package.json'), JSON.stringify({ scripts: { ...scripts, build: 'tsup' }, scriptsOutsideTheHarness: {} }))
  return root
}

function declared(surface: ScriptSurface, change: Partial<ScriptSurface>): ScriptSurface {
  return { ...surface, ...change }
}

describe('the scripts section of contract/surface.json declares what every package.json script accepts', () => {
  it('declares every flag, json form, exit code and refusal the head\'s scripts read as', () => {
    expect(undeclaredScripts(RECORDED.scripts, scriptSurfaces())).toEqual([])
  })

  it('records flags for each of the 39 scripts the gap report names', () => {
    const flagless = SCRIPTS_WITH_FLAGS_IN_THE_GAP_REPORT.filter(name => (RECORDED.scripts[name]?.flags.length ?? 0) === 0)
    expect(SCRIPTS_WITH_FLAGS_IN_THE_GAP_REPORT).toHaveLength(39)
    expect(flagless).toEqual([])
  })

  it('reads parseArgs options, constants behind them, literal flags, template flags and exit codes from the entry', () => {
    const read = scriptSurfaces(tree({ strict: STRICT_ENTRY, loose: LOOSE_ENTRY, lenient: LENIENT_ENTRY }))
    expect(read).toEqual({
      build: { entries: [], flags: [], json: false, exits: [], unknownFlag: REFUSAL_NOT_READ },
      lenient: { entries: ['scripts/lenient.ts'], flags: ['depth', 'verbose'], json: false, exits: [4], unknownFlag: REFUSAL_NOT_READ },
      loose: { entries: ['scripts/loose.ts'], flags: ['json', 'once', 'tail'], json: true, exits: [3], unknownFlag: REFUSAL_NOT_READ },
      strict: { entries: ['scripts/strict.ts'], flags: ['apply', 'card'], json: false, exits: [2], unknownFlag: REFUSED_BY_STRICT_PARSE_ARGS },
    })
  })

  it('a flag or json form a package.json script accepts that the scripts section of contract/surface.json does not declare fails the check', () => {
    const recorded = scriptSurfaces(tree({ loose: LOOSE_ENTRY }))
    const head = scriptSurfaces(tree({ loose: WITH_UNDECLARED_FLAG }))
    expect(undeclaredScripts(recorded, head)).toEqual(['pnpm loose --since: the flag is not declared'])
    const withoutJsonForm = { ...recorded, loose: declared(recorded.loose, { json: false }) }
    expect(undeclaredScripts(withoutJsonForm, recorded)).toEqual(['pnpm loose --json: the json form is not declared'])
  })

  it('fails on a json form, an exit code or a refusal the section does not declare', () => {
    const head = scriptSurfaces(tree({ loose: LOOSE_ENTRY }))
    const recorded = { ...head, loose: declared(head.loose, { flags: ['json', 'once', 'tail'], json: false, exits: [], unknownFlag: REFUSED_BY_STRICT_PARSE_ARGS }) }
    expect(undeclaredScripts(recorded, head)).toEqual([
      'pnpm loose --json: the json form is not declared',
      'pnpm loose: exit 3 is not declared',
      `pnpm loose --undeclared-flag-probe: the refusal of an unknown flag reads as ${REFUSAL_NOT_READ}, declared as ${REFUSED_BY_STRICT_PARSE_ARGS}`,
    ])
  })

  it('fails on a script the section does not declare at all', () => {
    const head = scriptSurfaces(tree({ loose: LOOSE_ENTRY }))
    const { loose: _, ...recorded } = head
    expect(undeclaredScripts(recorded, head)).toEqual(['pnpm loose: the script is not declared'])
  })
})

const LEAF_SOURCE = `export const ON_FLAG = '--on'\n`
const HUB_SOURCE = `export { ON_FLAG } from './leaf.js'\nexport { ON_FLAG as RENAMED_FLAG } from './leaf.js'\n`
const DIRECT_ENTRY = `import { ON_FLAG } from './leaf.js'\nconsole.log(process.argv.includes(ON_FLAG))\n`
const THROUGH_HUB_ENTRY = `import { ON_FLAG } from './hub.js'\nconsole.log(process.argv.includes(ON_FLAG))\n`
const RENAMED_ENTRY = `import { RENAMED_FLAG } from './hub.js'\nconsole.log(process.argv.includes(RENAMED_FLAG))\n`

function reExportTree(): string {
  const root = mkdtempSync(path.join(tmpdir(), 'construct-surface-reexport-'))
  mkdirSync(path.join(root, 'scripts'))
  const files = { 'leaf.ts': LEAF_SOURCE, 'hub.ts': HUB_SOURCE, 'direct.ts': DIRECT_ENTRY, 'through-hub.ts': THROUGH_HUB_ENTRY, 'renamed.ts': RENAMED_ENTRY }
  for (const [name, source] of Object.entries(files))
    writeFileSync(path.join(root, 'scripts', name), source)
  const scripts = { 'direct': 'node --import tsx scripts/direct.ts', 'through-hub': 'node --import tsx scripts/through-hub.ts', 'renamed': 'node --import tsx scripts/renamed.ts', 'build': 'tsup' }
  writeFileSync(path.join(root, 'package.json'), JSON.stringify({ scripts, scriptsOutsideTheHarness: {} }))
  return root
}

describe('a constant imported through a named re-export resolves like a direct import', () => {
  it('reads the flag the same through the leaf, a hub that re-exports it, and a renamed re-export', () => {
    const read = scriptSurfaces(reExportTree())

    expect(read.direct?.flags).toEqual(['on'])
    expect(read['through-hub']?.flags).toEqual(read.direct?.flags)
    expect(read.renamed?.flags).toEqual(read.direct?.flags)
  })
})
