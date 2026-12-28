import type { Mutant } from '../../ci/mutants/generate.js'
import { beforeAll, describe, expect, it } from 'vitest'
import { applied, changedLines, DROP_BRANCH, DROP_OPTIONAL_GROUP, everyLine, MutantGenerator } from '../../ci/mutants/generate.js'

let generator: MutantGenerator

beforeAll(async () => {
  generator = await MutantGenerator.load()
})

function all(source: string): Mutant[] {
  return generator.mutantsOf(source, everyLine(source))
}

function mutated(source: string): string[] {
  return all(source).map(mutant => `${mutant.operator} ${applied(source, mutant)}`)
}

function gapsOf(source: string): string[] {
  return [...new Set(all(source).map(({ gap }) => `${gap.kind} ${source.slice(gap.start, gap.end)}`))]
}

describe('mutants of the changed lines', () => {
  it('mutants are made only on the changed lines, ordinary code before regular expressions', () => {
    const source = [
      'const old = a === b',
      'const words = /^(?:one|two)$/',
      'const same = c === d',
      'const more = /x|y/',
    ].join('\n')

    const mutants = generator.mutantsOf(source, changedLines('@@ -2 +2,2 @@\n-was\n+is\n+is'))

    expect(mutants.map(({ line, operator }) => `${line} ${operator}`)).toEqual([`3 code:===`, `2 ${DROP_BRANCH}`, `2 ${DROP_BRANCH}`])
  })

  it('reads the added and changed lines of a diff, and no line of a removal', () => {
    const diff = ['@@ -1,2 +1 @@', '@@ -9 +8,3 @@ function f() {', '@@ -20,4 +21,0 @@'].join('\n')

    expect([...changedLines(diff)]).toEqual([1, 8, 9, 10])
    expect([...everyLine('a\nb\nc')]).toEqual([1, 2, 3])
  })

  it.each([
    ['a === b', ['code:=== a !== b']],
    ['a + b', ['code:+ a - b']],
    ['a + "text"', []],
    [`a + \`text\${b}\``, []],
    ['"text" + a + b', []],
    ['!a', ['code:drop-not a']],
    ['a ? b : c', ['code:condition-true true ? b : c', 'code:condition-false false ? b : c']],
    ['true', ['code:boolean false']],
    ['false', ['code:boolean true']],
    ['41', ['code:number 42']],
    ['a.filter(b)', ['code:drop-call a']],
    ['a.some(b)', ['code:swap-call a.every(b)']],
    ['-a', []],
    ['a.constructor(b)', []],
    ['a as 1', []],
  ])('the expression %s gives %j', (expression, expected) => {
    expect(mutated(`const it = ${expression}`)).toEqual(expected.map(each => each.replace(' ', ' const it = ')))
  })

  it.each([
    ['if (a) { }', ['code:condition-true if (true) { }', 'code:condition-false if (false) { }']],
    ['if (true) { }', ['code:condition-false if (false) { }', 'code:boolean if (false) { }']],
    ['while (a) { }', ['code:condition-false while (false) { }']],
    ['a()', ['code:drop-statement ;']],
    ['import a from "b"', []],
    ['interface A { b: 1 }', []],
    ['type A = 1 | 2', []],
  ])('the statement %s gives %j', (statement, expected) => {
    expect(mutated(statement)).toEqual(expected)
  })

  it.each([
    ['/a|b|c/', ['/b|c/', '/a|c/', '/a|b/']],
    ['/(?:a|b)c/', ['/(?:b)c/', '/(?:a)c/']],
    ['/(a)?b/', ['/b/']],
    ['/(?:a)*b/', ['/b/']],
    ['/(?:a){0,2}b/', ['/b/']],
    ['/(?:a)+b/', []],
    ['/(?:a){1,2}b/', []],
    ['/a?^b$/', []],
    ['/[ab]?c/', []],
    [String.raw`/\d?a/`, []],
    [String.raw`/\d|a/`, ['/a/', String.raw`/\d/`]],
    ['/(?=a|b)c/', ['/(?=b)c/', '/(?=a)c/']],
    [String.raw`/[|(]\|[\]|]/`, []],
    [String.raw`/(?<name>a|(?<=b)c)/`, [String.raw`/(?<name>(?<=b)c)/`, '/(?<name>a)/']],
  ])('the regular expression %s loses only a branch or an optional group: %j', (pattern, expected) => {
    expect(all(`const it = ${pattern}`).map(mutant => applied(`const it = ${pattern}`, mutant).slice('const it = '.length))).toEqual(expected)
  })

  it('reads a regular expression inside String.raw around its holes, and the code inside a hole', () => {
    const source = `const it = String.raw\`(?:a|\${b === c})?\${d}?|e\``

    expect(mutated(source)).toEqual([
      `code:=== const it = String.raw\`(?:a|\${b !== c})?\${d}?|e\``,
      `${DROP_BRANCH} const it = String.raw\`(?:\${b === c})?\${d}?|e\``,
      `${DROP_BRANCH} const it = String.raw\`(?:a)?\${d}?|e\``,
      `${DROP_OPTIONAL_GROUP} const it = String.raw\`\${d}?|e\``,
      `${DROP_OPTIONAL_GROUP} const it = String.raw\`(?:a|\${b === c})?|e\``,
      `${DROP_BRANCH} const it = String.raw\`e\``,
      `${DROP_BRANCH} const it = String.raw\`(?:a|\${b === c})?\${d}?\``,
    ])
  })

  it('leaves a raw text that is no regular expression, and any other tag, alone', () => {
    expect(all('const it = String.raw`[a|b`')).toEqual([])
    expect(all('const it = html`a|b`')).toEqual([])
  })

  it('judges a raw text with holes by itself, whatever stands around it', () => {
    const source = `const open = "("\nconst it = String.raw\`a\${b}|c\``

    expect(mutated(source)).toEqual([`${DROP_BRANCH} const open = "("\nconst it = String.raw\`c\``, `${DROP_BRANCH} const open = "("\nconst it = String.raw\`a\${b}\``])
  })

  it('one regular expression is one gap, and one statement of ordinary code is one gap', () => {
    expect(gapsOf('const it = /(?:a|b)(?:c|d)/')).toEqual(['regex /(?:a|b)(?:c|d)/'])
    expect(gapsOf('function f() {\n  if (a === b)\n    return c && d\n  g(1)\n}')).toEqual(['code if (a === b)\n    return c && d', 'code return c && d', 'code g(1)'])
    expect(gapsOf('class A {\n  b = 1\n  c = 2\n}')).toEqual(['code b = 1', 'code c = 2'])
  })

  it('places a mutation of the catalog in the gap it changes', () => {
    const source = 'const a = 1\nconst b = /x|y/\n'
    const at = (find: string, text: string): Mutant => generator.mutantAt(source, { operator: 'by hand', start: source.indexOf(find), end: source.indexOf(find) + find.length, text })

    expect(at('a = 1', 'a = 2')).toMatchObject({ line: 1, was: 'a = 1', gap: { start: 0, end: 11, kind: 'code' } })
    expect(at('x|y', 'x')).toMatchObject({ line: 2, gap: { start: 22, end: 27, kind: 'regex' } })
    expect(at('1\nconst', '2\nlet')).toMatchObject({ line: 1, gap: { start: 0, end: source.length, kind: 'code' } })
  })
})
