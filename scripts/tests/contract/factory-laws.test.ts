import type { FactoryLaws, LawWitness } from '../../contract/factory-laws.js'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import { FACTORY_LAWS, FACTORY_LAWS_KEY, factoryLawNumbers, liveTestTitles, unwitnessedInTree } from '../../contract/factory-laws.js'
import { checkRatchet, generateNumbers, readRatchet } from '../../contract/ratchet.js'

const ROOT = path.resolve(import.meta.dirname, '../../..')
const DOCUMENT = 'architecture/factory-laws.md'
const SECTION = /^## (C\d+) /
const CLASS_NAME = /\bC\d+\b/g
const CARD_NUMBER = /#(\d+)/g
const NO_WITNESS = 'no witness yet'
const HELD: LawWitness = { file: 'tests/held.test.ts', title: 'the law holds' }
const roots: string[] = []

afterAll(() => {
  for (const root of roots)
    rmSync(root, { recursive: true, force: true })
})

function treeWith(text: string): string {
  const root = mkdtempSync(path.join(tmpdir(), 'factory-laws-'))
  roots.push(root)
  for (const tree of ['scripts', 'src', 'tests'])
    mkdirSync(path.join(root, tree))
  writeFileSync(path.join(root, HELD.file), text)
  return root
}

function classWith(...witnesses: (LawWitness | null)[]): FactoryLaws {
  return { C1: { law: 'one law', laws: witnesses.map((witness, at) => ({ card: at + 1, witness })) } }
}

function sectionsOf(document: string): Map<string, string> {
  return new Map(document.split(/^(?=## )/m).flatMap((section) => {
    const id = SECTION.exec(section)?.[1]
    return id === undefined ? [] : [[id, section] as const]
  }))
}

describe('the laws of the factory', () => {
  it('a class is unwitnessed while it has no law, a law with no witness, or a witness the tree does not hold', () => {
    const root = treeWith(`it('${HELD.title}', () => {})\n`)
    const counted = (laws: FactoryLaws): number | undefined => factoryLawNumbers(root, laws)[FACTORY_LAWS_KEY]
    expect(counted(classWith(HELD))).toBe(0)
    expect(counted(classWith())).toBe(1)
    expect(counted(classWith(HELD, null))).toBe(1)
    expect(counted(classWith(HELD, { ...HELD, file: 'tests/absent.test.ts' }))).toBe(1)
    expect(counted(classWith(HELD, { ...HELD, title: 'the law' }))).toBe(1)
    expect(counted({ ...classWith(null, null), C2: { law: 'another law', laws: [] }, C3: classWith(HELD).C1! })).toBe(2)
    expect(unwitnessedInTree(root, classWith(HELD, null, { ...HELD, title: 'gone' }))).toEqual([
      { id: 'C1', gaps: ['#2: no witness yet', '#3: tests/held.test.ts holds no live test titled "gone"'] },
    ])
  })

  it.each([
    ['a comment', `// it('${HELD.title}', () => {})\n`],
    ['a string', `const text = "it('${HELD.title}', () => {})"\n`],
    ['a suite title', `describe('${HELD.title}', () => {})\n`],
    ['a call of another function', `note('${HELD.title}', () => {})\n`],
    ['a skipped test', `it.skip('${HELD.title}', () => {})\n`],
    ['a test expected to fail', `it.fails('${HELD.title}', () => {})\n`],
    ['a test still to be written', `it.todo('${HELD.title}', () => {})\n`],
    ['a test with no body', `it('${HELD.title}')\n`],
    ['a test of a skipped suite', `describe.skip('suite', () => { it('${HELD.title}', () => {}) })\n`],
    ['a test of a suite skipped under its other name', `suite.skip('suite', () => { it('${HELD.title}', () => {}) })\n`],
    ['a test skipped by an option', `it('${HELD.title}', { skip: true }, () => {})\n`],
    ['a test skipped by a quoted option', `it('${HELD.title}', { 'skip': true }, () => {})\n`],
    ['a test skipped by a shorthand option', `it('${HELD.title}', { skip }, () => {})\n`],
    ['a test still to be written by an option', `it('${HELD.title}', { todo: true }, () => {})\n`],
    ['a test expected to fail by an option', `it('${HELD.title}', { fails: true }, () => {})\n`],
    ['a test skipped by one option among others', `it('${HELD.title}', { timeout: 5, skip: true }, () => {})\n`],
    ['a test with options and no body', `it('${HELD.title}', { timeout: 5 })\n`],
    ['a test of a suite skipped by an option', `describe('suite', { skip: true }, () => { it('${HELD.title}', () => {}) })\n`],
    ['a test of a suite skipped by an option under its other name', `suite('suite', { skip: true }, () => { it('${HELD.title}', () => {}) })\n`],
  ])('a title in %s is no witness', (_, text) => {
    expect(unwitnessedInTree(treeWith(text), classWith(HELD))).toHaveLength(1)
  })

  it('a live test is read in every form this repository writes it', () => {
    expect(liveTestTitles('forms.test.ts', [
      'it(\'plain\', () => {})',
      'test(\'named test\', () => {})',
      'describe(\'suite\', () => { it(\'nested\', () => {}) })',
      'describe.each([1])(\'suite %s\', () => { it(\'in a suite per case\', () => {}) })',
      'it.each([\'x\'])(\'per case: %s\', () => {})',
      'it.skipIf(process.platform === \'win32\')(\'on some hosts\', () => {})',
      'it(`in a template`, () => {})',
      'it.each`a`(\'per row\', () => {})',
      'it(\'with options\', { timeout: 5, skip: false }, () => {})',
    ].join('\n'))).toEqual(['plain', 'named test', 'nested', 'in a suite per case', 'per case: %s', 'on some hosts', 'in a template', 'per row', 'with options'])
  })

  it('the ratchet records factory-laws-unwitnessed as the count of the list on this tree', () => {
    expect(readRatchet(ROOT)[FACTORY_LAWS_KEY]).toBe(unwitnessedInTree(ROOT).length)
    expect(generateNumbers(treeWith(''), 800)[FACTORY_LAWS_KEY]).toBe(Object.keys(FACTORY_LAWS).length)
  })

  it('every witness the list names is a live test of this tree', () => {
    const missing = unwitnessedInTree(ROOT).flatMap(({ id, gaps }) => gaps.filter(gap => !gap.endsWith(NO_WITNESS)).map(gap => `${id} ${gap}`))
    expect(missing).toEqual([])
  })

  it('every law of class C24 names the live test that holds it', () => {
    const { laws } = FACTORY_LAWS.C24!
    expect(laws.map(({ card }) => card)).toEqual(expect.arrayContaining([2679, 3019]))
    expect(laws.filter(({ witness }) => witness === null)).toEqual([])
    expect(unwitnessedInTree(ROOT, { C24: FACTORY_LAWS.C24! })).toEqual([])
  })

  it('every class of the list has a live test for each of its cards, so none is unwitnessed', () => {
    expect(unwitnessedInTree(ROOT)).toEqual([])
    expect(factoryLawNumbers(ROOT)[FACTORY_LAWS_KEY]).toBe(0)
  })

  it('a grown row names every class without a witnessed law', () => {
    const root = treeWith('')
    const grown = checkRatchet(root, { [FACTORY_LAWS_KEY]: 0 }, factoryLawNumbers(root))
    expect(grown).toEqual([expect.stringContaining(`${FACTORY_LAWS_KEY} grew from 0 to ${Object.keys(FACTORY_LAWS).length}`)])
    expect(new Set(grown[0]!.match(CLASS_NAME))).toEqual(new Set(Object.keys(FACTORY_LAWS)))
    expect(checkRatchet(root, factoryLawNumbers(root), factoryLawNumbers(root))).toEqual([])
  })

  it('the document explains every class, card and witness of the list and no other class', () => {
    const document = readFileSync(path.join(ROOT, DOCUMENT), 'utf8')
    const sections = sectionsOf(document)
    expect([...sections.keys()]).toEqual(Object.keys(FACTORY_LAWS))
    expect([...new Set(document.match(CLASS_NAME))].filter(id => !(id in FACTORY_LAWS))).toEqual([])
    for (const [id, { law, laws }] of Object.entries(FACTORY_LAWS)) {
      const section = sections.get(id)!
      expect(section, id).toContain(law)
      expect(new Set([...section.matchAll(CARD_NUMBER)].map(([, card]) => Number(card))), id).toEqual(new Set(laws.map(({ card }) => card)))
      const rows = section.split('\n').filter(line => line.startsWith('- '))
      expect(rows, id).toEqual(laws.map(({ card, witness }) => witness === null ? `- Card #${card}: ${NO_WITNESS}.` : `- Card #${card}: \`${witness.title}\`, in \`${witness.file}\`.`))
    }
  })
})
