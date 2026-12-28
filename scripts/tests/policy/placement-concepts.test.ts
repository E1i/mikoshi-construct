import { readdirSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { recordedFactory } from '../../contract/factory/by-concept.js'
import { FACTORY_CONCEPT_FOLDER } from '../../core/layout/generated-files.js'
import { placementGraphOf, placementGraphOfConcepts } from '../../policy/touch-scope.js'

const REPO_ROOT = path.resolve(import.meta.dirname, '../../..')

function read(file: string): string {
  return readFileSync(path.join(REPO_ROOT, file), 'utf8')
}

function committedConcepts(): Record<string, string> {
  return Object.fromEntries(readdirSync(path.join(REPO_ROOT, FACTORY_CONCEPT_FOLDER)).map(file => [file, read(`${FACTORY_CONCEPT_FOLDER}/${file}`)]))
}

const MODULE = { owns: ['scripts/a/**'], contract: ['scripts/a/index.ts'], may_use: ['b'], status: 'decided' }
const OTHER = { owns: ['scripts/b/**'], contract: [], may_use: [], status: 'undecided' }

function record(key: string, value: unknown): string {
  return `${JSON.stringify({ key, value })}\n`
}

const SMALL_SECTION: Record<string, string> = {
  'modules.json': JSON.stringify({ composition_roots: ['src/cli.ts'] }),
  'modules.modules~a.jsonl': record('a', MODULE),
  'modules.modules~b.jsonl': record('b', OTHER),
  'modules.composition_imports.json': JSON.stringify({ 'src/cli.ts': ['src/program.ts'] }),
  'modules.exclusions.json': JSON.stringify({ fixtures: ['tests/fixtures/**'] }),
  'ports.modules~a.jsonl': record('a', { owns: 'not a list' }),
  'index.json': JSON.stringify({ factoryVersion: 1 }),
}

describe('the placement graph reads from the concept files of the factory contract', () => {
  it('the committed concept files give the graph the assembled contract gives', () => {
    const graph = placementGraphOfConcepts(committedConcepts())
    expect(graph).not.toBeNull()
    expect(graph).toEqual(placementGraphOf(JSON.stringify(recordedFactory(REPO_ROOT))))
  })

  it('the bucketed records, the nested files and the section root land in one modules section, and another section is not read', () => {
    expect(placementGraphOfConcepts(SMALL_SECTION)).toEqual({
      modules: { a: MODULE, b: OTHER },
      composition_roots: ['src/cli.ts'],
      composition_imports: { 'src/cli.ts': ['src/program.ts'] },
      exclusions: { fixtures: ['tests/fixtures/**'] },
    })
  })

  it('a section that would not assemble beside the modules section leaves the graph readable', () => {
    const broken = { ...SMALL_SECTION, 'ports.json': JSON.stringify({ a: 1 }), 'ports.a.json': JSON.stringify(['clash']) }
    expect(placementGraphOfConcepts(broken)).toEqual(placementGraphOfConcepts(SMALL_SECTION))
    expect(placementGraphOfConcepts(broken)).not.toBeNull()
  })

  it('no concept file of the section, a file that does not parse or a root that is no object reads as null', () => {
    expect(placementGraphOfConcepts({})).toBeNull()
    expect(placementGraphOfConcepts({ 'index.json': '{}' })).toBeNull()
    expect(placementGraphOfConcepts({ ...SMALL_SECTION, 'modules.modules~a.jsonl': 'not json' })).toBeNull()
    expect(placementGraphOfConcepts({ ...SMALL_SECTION, 'modules.json': '[]' })).toBeNull()
  })

  it('a section missing one of its parts reads as null, as the assembled contract does', () => {
    const { 'modules.exclusions.json': _exclusions, ...withoutExclusions } = SMALL_SECTION
    expect(placementGraphOfConcepts(withoutExclusions)).toBeNull()
  })

  it('two concept files that set the same key read as null, as the contract assembler refuses them', () => {
    const clash = { ...SMALL_SECTION, 'modules.composition_roots.json': JSON.stringify(['src/other.ts']) }
    expect(placementGraphOfConcepts(clash)).toBeNull()
  })

  it('a section root listed after the records under its object key keeps those records', () => {
    const { 'modules.json': _root, ...rest } = SMALL_SECTION
    const rootLast = { ...rest, 'modules.json': JSON.stringify({ composition_roots: ['src/cli.ts'], modules: { c: OTHER } }) }
    expect(Object.keys(placementGraphOfConcepts(rootLast)?.modules ?? {}).sort()).toEqual(['a', 'b', 'c'])
  })

  it('a nested file that holds a list sits under its key as the list', () => {
    const concepts = { ...SMALL_SECTION, 'modules.json': JSON.stringify({}), 'modules.composition_roots.json': JSON.stringify(['src/cli.ts']) }
    expect(placementGraphOfConcepts(concepts)?.composition_roots).toEqual(['src/cli.ts'])
  })
})
