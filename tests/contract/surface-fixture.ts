import type { SurfaceReading } from '../../scripts/contract/semantic-diff.js'
import type { Surface } from '../../scripts/contract/surface.js'
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { REFUSAL_NOT_READ } from '../../scripts/contract/surface-scripts.js'
import { SURFACE_VERSION } from '../../scripts/contract/surface.js'

const LEAF_SOURCE = `const ON = '--on'\nexport const ON_FLAG = ON\n`
const HUB_SOURCE = `export { ON_FLAG } from './leaf.js'\nexport { ON_FLAG as RENAMED_FLAG } from './leaf.js'\n`
const DIRECT_ENTRY = `import { ON_FLAG } from './leaf.js'\nconsole.log(process.argv.includes(ON_FLAG))\n`
const THROUGH_HUB_ENTRY = `import { ON_FLAG } from './hub.js'\nconsole.log(process.argv.includes(ON_FLAG))\n`
const RENAMED_ENTRY = `import { RENAMED_FLAG } from './hub.js'\nconsole.log(process.argv.includes(RENAMED_FLAG))\n`

const HOPS_PAST_THE_CONSTANT_DEPTH = 9

function hopSource(hop: number): string {
  const tail = hop === HOPS_PAST_THE_CONSTANT_DEPTH - 1
  return tail ? `export const NEAR_FLAG = '--near'\nexport { ON_FLAG } from './leaf.js'\n` : `export { NEAR_FLAG } from './hop-${hop + 1}.js'\n`
}

const CHAIN_ENTRY = `import { NEAR_FLAG } from './hop-0.js'\nconsole.log(process.argv.includes(NEAR_FLAG))\n`
const TAIL_ENTRY = `import { ON_FLAG } from './hop-${HOPS_PAST_THE_CONSTANT_DEPTH - 1}.js'\nconsole.log(process.argv.includes(ON_FLAG))\n`

const RE_EXPORT_ENTRIES = { 'direct': DIRECT_ENTRY, 'through-hub': THROUGH_HUB_ENTRY, 'renamed': RENAMED_ENTRY, 'a-chain': CHAIN_ENTRY, 'b-tail': TAIL_ENTRY }

export function reExportTree(): string {
  const root = mkdtempSync(path.join(tmpdir(), 'construct-surface-reexport-'))
  mkdirSync(path.join(root, 'scripts'))
  const hops = Object.fromEntries(Array.from({ length: HOPS_PAST_THE_CONSTANT_DEPTH }, (_, hop) => [`hop-${hop}`, hopSource(hop)]))
  const files = { leaf: LEAF_SOURCE, hub: HUB_SOURCE, ...hops, ...RE_EXPORT_ENTRIES }
  for (const [name, source] of Object.entries(files))
    writeFileSync(path.join(root, 'scripts', `${name}.ts`), source)
  const scripts = Object.fromEntries(Object.keys(RE_EXPORT_ENTRIES).map(name => [name, `node --import tsx scripts/${name}.ts`]))
  writeFileSync(path.join(root, 'package.json'), JSON.stringify({ scripts: { ...scripts, build: 'tsup' }, scriptsOutsideTheHarness: {} }))
  return root
}

export function fixtureSurface(): Surface {
  return {
    surfaceVersion: SURFACE_VERSION,
    commands: {
      doctor: { flags: { dir: { type: 'string' }, json: { type: 'boolean' } } },
      init: { flags: { yes: { type: 'boolean', alias: 'y' } } },
      inspect: { aliasOf: 'doctor' },
    },
    exits: { doctor: { ok: 0, notOk: 1, noManifest: 1 }, init: { written: 0, failed: 1 } },
    jsonKeys: { doctor: { ok: { root: 'object', keys: ['ok', 'schemaVersion'] }, noManifest: { root: 'object', keys: ['schemaVersion'] } } },
    jsonForms: { doctor: ['--json'] },
    unknownFlag: { doctor: 1, init: 1 },
    formats: { manifestVersion: 1, modelVersion: 1, recordVersion: 1 },
    paths: { init: { 'node-library': ['AGENTS.md', 'package.json'] }, attach: { writes: ['AGENTS.md'], edits: ['.git/info/exclude'] } },
    markers: { block: [['<!-- construct:begin -->', '<!-- construct:end -->']], discover: { tags: ['<!-- construct:discover:<marker> -->'], markers: ['product'] } },
    contours: { 'ledger-row': 'mikoshi-construct/contours/ledger-row/1' },
    outside: ['lore strings'],
    scripts: { quality: { entries: ['scripts/quality/lock.ts'], flags: [], json: false, exits: [], unknownFlag: REFUSAL_NOT_READ } },
    report: { countLine: '■ \\d+ □ \\d+ · \\d+', countLineRefusal: 'no_matrix_count_line', countLineUnder: ['src/'], readFrom: 'pull request description', writtenIn: '.construct/report.md', reportVersion: 1 },
  }
}

export function reading(surface: Surface): SurfaceReading {
  const { surfaceVersion: _, scripts: __, ...sections } = surface
  return sections
}
