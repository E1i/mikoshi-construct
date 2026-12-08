import { Buffer } from 'node:buffer'
import { existsSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { bumpVerdict } from '../../scripts/contract/bump.js'
import { assembleConcepts, BUCKET_MARK, CONCEPT_FILE_LIMIT, CONCEPT_FOLDER, conceptFiles, conceptGate, generatorOf, isListOfLikeRecords, NESTED_SUFFIX, recordedConcepts, RECORDS_SUFFIX, renderAssembled, ROOT_CONCEPT, sectionOf, staleConceptFiles } from '../../scripts/contract/factory/by-concept.js'
import { GENERATED_FILES } from '../../scripts/core/generated-files.js'

const REPO_ROOT = path.resolve(import.meta.dirname, '../..')
const FACTORY_TEXT = readFileSync(path.join(REPO_ROOT, GENERATED_FILES.factory.path), 'utf8')
const RECORDED = recordedConcepts(REPO_ROOT)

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

  it('a bucket label carries no character a file name cannot hold or a case-blind disk would merge', () => {
    const files = conceptFiles({ ports: { modules: { ...manyRecords(['Up'], 30), ...manyRecords(['up'], 30) } } })

    expect(Object.keys(files).every(file => /^[\w.~+-]+$/.test(file))).toBe(true)
    expect(new Set(Object.keys(files).map(file => file.toLowerCase())).size).toBe(Object.keys(files).length)
    expect(Object.keys(files).length).toBeGreaterThan(1)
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

  it('contract:bump is red when the concept files are stale and green when they hold the factory contract', () => {
    expect(conceptGate(FACTORY_TEXT, RECORDED).red).toBe(false)
    const stale = conceptGate(FACTORY_TEXT, { ...RECORDED, 'extra.json': '{}\n' })

    expect(stale.red).toBe(true)
    expect(stale.lines.join('\n')).toContain(`${CONCEPT_FOLDER}/extra.json is no concept`)
    expect(conceptGate(FACTORY_TEXT, {}).red).toBe(true)
  })

  it('contract:bump exits 1 on stale concept files when every other gate of it is green', () => {
    const green = { red: false, lines: [] }
    const gates = { lines: [], declared: 'patch' as const, required: 'patch' as const, factory: green, reportContract: green }

    expect(bumpVerdict({ ...gates, concepts: conceptGate(FACTORY_TEXT, RECORDED) }).exit).toBe(0)
    const stale = bumpVerdict({ ...gates, concepts: conceptGate(FACTORY_TEXT, { ...RECORDED, 'extra.json': '{}\n' }) })
    expect(stale.exit).toBe(1)
    expect(stale.report).toContain(`${CONCEPT_FOLDER}/extra.json is no concept`)
  })

  it('a nested key of an oversized section that holds a dot or a tilde stays inside its parent file and round-trips', () => {
    const contract = { bus: { 'busVersion': 4, 'a.b': { lifts: ['answer'] }, 'c~d': { lifts: ['owner'] }, 'plain': { lifts: ['bus'] }, 'notes': 'x'.repeat(CONCEPT_FILE_LIMIT) } }
    const files = conceptFiles(contract)

    expect(Object.keys(files)).toContain('bus.plain.json')
    expect(Object.keys(files).filter(file => file.includes('a.b') || file.includes('c~d'))).toEqual([])
    expect(JSON.parse(files['bus.json']!)).toEqual({ 'busVersion': 4, 'a.b': { lifts: ['answer'] }, 'c~d': { lifts: ['owner'] }, 'notes': contract.bus.notes })
    expect(assembleConcepts(files)).toEqual(contract)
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
