import { Buffer } from 'node:buffer'
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { bumpVerdict, conceptsGateAt } from '../../scripts/contract/bump.js'
import { assembleConcepts, BUCKET_MARK, CONCEPT_FILE_LIMIT, CONCEPT_FOLDER, conceptFiles, conceptGate, generatorOf, isListOfLikeRecords, NESTED_SUFFIX, recordedConcepts, RECORDS_SUFFIX, renderAssembled, ROOT_CONCEPT, sectionOf, staleConceptFiles } from '../../scripts/contract/factory/by-concept.js'
import { GENERATED_FILES } from '../../scripts/core/generated-files.js'

const REPO_ROOT = path.resolve(import.meta.dirname, '../..')
const FACTORY_TEXT = readFileSync(path.join(REPO_ROOT, GENERATED_FILES.factory.path), 'utf8')
const RECORDED = recordedConcepts(REPO_ROOT)
const GREEN = { red: false, lines: [] }
const scratch: string[] = []

afterEach(() => {
  for (const dir of scratch.splice(0))
    rmSync(dir, { recursive: true, force: true })
})

function record(index: number): { owner: string, size: number, text: string } {
  return { owner: `owner-${index}`, size: index, text: 'x'.repeat(400) }
}

function manyRecords(prefixes: readonly string[], each: number): Record<string, ReturnType<typeof record>> {
  return Object.fromEntries(prefixes.flatMap(prefix => Array.from({ length: each }, (_, index) => [`scripts/${prefix}/file-${String(index).padStart(3, '0')}.ts`, record(index)])))
}

const LARGE = {
  factoryVersion: 1,
  ports: { portsVersion: 2, modules: manyRecords(['alpha', 'beta', 'gamma'], 30) },
  card: { cardVersion: 3, fields: { touches: { kind: 'list', of: ['path'] }, size: { kind: 'word' } } },
  bus: { busVersion: 4, events: manyRecords(['a', 'b'], 40), waits: { owner: { lifts: ['answer'] } }, notes: 'x'.repeat(CONCEPT_FILE_LIMIT) },
}

function lineRecords(text: string): Array<{ key: string, value: unknown }> {
  return text.split('\n').filter(line => line !== '').map(line => JSON.parse(line) as { key: string, value: unknown })
}

function treeWithConcepts(edit: (folder: string) => void): string {
  const root = mkdtempSync(path.join(tmpdir(), 'factory-by-concept-'))
  scratch.push(root)
  const factory = path.join(root, GENERATED_FILES.factory.path)
  mkdirSync(path.dirname(factory), { recursive: true })
  writeFileSync(factory, FACTORY_TEXT)
  cpSync(path.join(REPO_ROOT, CONCEPT_FOLDER), path.join(root, CONCEPT_FOLDER), { recursive: true })
  edit(path.join(root, CONCEPT_FOLDER))
  return root
}

describe('the factory contract, file by concept', () => {
  it('every concept file of the factory contract is at most 20 KB', () => {
    expect(Object.keys(RECORDED).length).toBeGreaterThan(1)
    const over = Object.entries(RECORDED).filter(([, text]) => Buffer.byteLength(text, 'utf8') > CONCEPT_FILE_LIMIT).map(([file, text]) => `${file}: ${Buffer.byteLength(text, 'utf8')} bytes`)

    expect(over).toEqual([])
  })

  it('the concept files assemble to the whole factory contract', () => {
    expect(renderAssembled(RECORDED), `${CONCEPT_FOLDER}/ is stale: run \`pnpm contract:update\``).toBe(FACTORY_TEXT)
    expect(staleConceptFiles(conceptFiles(JSON.parse(FACTORY_TEXT) as object), RECORDED)).toEqual([])
  })

  it('a concept that is a list of like records is JSONL with one record per line and a nested concept is JSON', () => {
    const records = Object.keys(RECORDED).filter(file => file.endsWith(RECORDS_SUFFIX))
    const nested = Object.keys(RECORDED).filter(file => file.endsWith(NESTED_SUFFIX))

    expect(records.length).toBeGreaterThan(0)
    expect(nested.length).toBeGreaterThan(0)
    expect(records.length + nested.length).toBe(Object.keys(RECORDED).length)
    for (const file of records) {
      const lines = lineRecords(RECORDED[file]!)
      expect(RECORDED[file]!.split('\n').filter(line => line !== '')).toHaveLength(lines.length)
      expect(lines.every(line => typeof line.key === 'string' && line.value !== null && typeof line.value === 'object'), file).toBe(true)
    }
    const listsByConcept = new Map<string, Record<string, unknown>>()
    for (const file of records) {
      const concept = file.slice(0, -RECORDS_SUFFIX.length).split(BUCKET_MARK)[0]!
      listsByConcept.set(concept, { ...listsByConcept.get(concept), ...Object.fromEntries(lineRecords(RECORDED[file]!).map(line => [line.key, line.value])) })
    }
    for (const [concept, list] of listsByConcept)
      expect(isListOfLikeRecords(list as never), concept).toBe(true)
    for (const file of nested)
      expect(isListOfLikeRecords(JSON.parse(RECORDED[file]!) as never), file).toBe(false)
  })

  it('splits a section over the limit by its own keys and keeps a small section whole', () => {
    const files = conceptFiles(LARGE)

    expect(Object.keys(files)).toContain('card.json')
    expect(Object.keys(files)).toContain(`${ROOT_CONCEPT}.json`)
    expect(Object.keys(files)).toContain('bus.waits.json')
    expect(JSON.parse(files['bus.json']!)).toEqual({ busVersion: 4, notes: LARGE.bus.notes })
    expect(JSON.parse(files['ports.json']!)).toEqual({ portsVersion: 2 })
    expect(Object.keys(files).filter(file => file.startsWith(`ports.modules${BUCKET_MARK}`)).sort()).toEqual([
      `ports.modules${BUCKET_MARK}a.jsonl`,
      `ports.modules${BUCKET_MARK}b.jsonl`,
      `ports.modules${BUCKET_MARK}g.jsonl`,
    ])
    expect(lineRecords(files[`ports.modules${BUCKET_MARK}a.jsonl`]!)).toHaveLength(30)
    expect(assembleConcepts(files)).toEqual(LARGE)
  })

  it('a list of like records that fits the limit is one JSONL file without a bucket', () => {
    const files = conceptFiles({ concepts: { git: { owner: 'a', title: 'A' }, layers: { owner: 'b', title: 'B' } } })

    expect(files).toEqual({ 'concepts.jsonl': '{"key":"git","value":{"owner":"a","title":"A"}}\n{"key":"layers","value":{"owner":"b","title":"B"}}\n' })
  })

  it('a map whose every value is a list of objects is a list of like records, and a map of plain lists is not', () => {
    const parts = { atlas: [{ id: 'product', owns: ['src/atlas/**'] }], board: [{ id: 'page', owns: [] }, { id: 'command', owns: [] }] }
    const files = conceptFiles({ parts })

    expect(isListOfLikeRecords(parts)).toBe(true)
    expect(isListOfLikeRecords({ a: ['x'], b: ['y'] })).toBe(false)
    expect(isListOfLikeRecords({ a: [{ id: 'x' }], b: { id: 'y' } })).toBe(false)
    expect(Object.keys(files)).toEqual(['parts.jsonl'])
    expect(lineRecords(files['parts.jsonl']!)).toEqual([{ key: 'atlas', value: parts.atlas }, { key: 'board', value: parts.board }])
    expect(assembleConcepts(files)).toEqual({ parts })
  })

  it('a bucket label carries no character a file name cannot hold or a case-blind disk would merge', () => {
    const files = conceptFiles({ ports: { modules: { ...manyRecords(['Up'], 30), ...manyRecords(['up'], 30) } } })

    expect(Object.keys(files).every(file => /^[\w.~+-]+$/.test(file))).toBe(true)
    expect(new Set(Object.keys(files).map(file => file.toLowerCase())).size).toBe(Object.keys(files).length)
    expect(Object.keys(files).length).toBeGreaterThan(1)
    expect(assembleConcepts(files)).toEqual({ ports: { modules: { ...manyRecords(['Up'], 30), ...manyRecords(['up'], 30) } } })
  })

  it('reports a missing, a changed and an extra concept file', () => {
    const expected = { 'a.json': '{}\n', 'b.json': '{"x":1}\n' }

    expect(staleConceptFiles(expected, { 'b.json': '{"x":2}\n', 'c.json': '{}\n' })).toEqual([
      `${CONCEPT_FOLDER}/a.json is missing`,
      `${CONCEPT_FOLDER}/b.json differs from ${GENERATED_FILES.factory.path}`,
      `${CONCEPT_FOLDER}/c.json is no concept of ${GENERATED_FILES.factory.path}`,
    ])
  })

  it('assembly refuses two concept files that set the same value', () => {
    expect(() => assembleConcepts({ 'bus.json': '{"a":1}\n', 'bus.a.json': '2\n' })).toThrow(/already set/)
  })

  it('the concept gate is green on the recorded files and red on an extra or a missing folder', () => {
    expect(conceptGate(FACTORY_TEXT, RECORDED).red).toBe(false)
    const stale = conceptGate(FACTORY_TEXT, { ...RECORDED, 'extra.json': '{}\n' })

    expect(stale.red).toBe(true)
    expect(stale.lines.join('\n')).toContain(`${CONCEPT_FOLDER}/extra.json is no concept`)
    expect(conceptGate(FACTORY_TEXT, {}).red).toBe(true)
  })

  it('contract:bump is red when the concept files are stale and every other gate is green', () => {
    const gates = { lines: [], declared: 'patch' as const, required: 'patch' as const, factory: GREEN, reportContract: GREEN }
    const current = treeWithConcepts(() => {})
    const changed = treeWithConcepts((folder) => {
      const file = Object.keys(RECORDED).find(name => name.endsWith(NESTED_SUFFIX))!
      writeFileSync(path.join(folder, file), `${RECORDED[file]!.trimEnd()} \n`)
    })
    const removed = treeWithConcepts(folder => rmSync(path.join(folder, Object.keys(RECORDED)[0]!)))

    expect(bumpVerdict({ ...gates, concepts: conceptsGateAt(current) }).exit).toBe(0)
    for (const root of [changed, removed]) {
      const verdict = bumpVerdict({ ...gates, concepts: conceptsGateAt(root) })
      expect(verdict.exit, root).toBe(1)
      expect(verdict.report).toContain(`${CONCEPT_FOLDER}/ is stale against ${GENERATED_FILES.factory.path}`)
    }
    expect(bumpVerdict({ ...gates, declared: 'patch', required: 'minor', concepts: GREEN }).exit).toBe(1)
    expect(bumpVerdict({ ...gates, factory: { red: true, lines: [] }, concepts: GREEN }).exit).toBe(1)
    expect(bumpVerdict({ ...gates, reportContract: { red: true, lines: [] }, concepts: GREEN }).exit).toBe(1)
  })

  it('an oversized section whose nested key holds a dot or a tilde assembles back to the same section', () => {
    const contract = { bus: { 'busVersion': 4, 'a.b': { lifts: ['answer'] }, 'c~d': { lifts: ['owner'] }, 'plain': { lifts: ['bus'] }, 'notes': 'x'.repeat(CONCEPT_FILE_LIMIT) } }
    const files = conceptFiles(contract)

    expect(Object.keys(files).sort()).toEqual(['bus.json', 'bus.plain.json'])
    expect(JSON.parse(files['bus.json']!)).toEqual({ 'busVersion': 4, 'a.b': { lifts: ['answer'] }, 'c~d': { lifts: ['owner'] }, 'notes': contract.bus.notes })
    expect(assembleConcepts(files)).toEqual(contract)
    expect(assembleConcepts(files).bus).toEqual(contract.bus)
  })

  it('every concept file follows the generator of its section in scripts/contract/factory/', () => {
    for (const file of Object.keys(RECORDED)) {
      const generator = generatorOf(file)
      if (sectionOf(file) === null) {
        expect(file).toBe(`${ROOT_CONCEPT}${NESTED_SUFFIX}`)
        continue
      }
      expect(generator !== null && existsSync(path.join(REPO_ROOT, generator)), `${file} → ${generator}`).toBe(true)
    }
  })
})
