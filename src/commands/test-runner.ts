import path from 'node:path'
import { TEST_NAME_ARGUMENT as NAMED_TEST_ARGUMENT } from './intake/command-word.js'

export interface TestRunner {
  runs: (command: string) => boolean
  ranNoTests: (output: string) => boolean
  isTestFile: (file: string) => boolean
  retargeted: (run: string, files: readonly string[]) => string | null
}

export interface CardScope { touches: readonly string[], creates: readonly string[] }

export type CardTreeReader = (file: string) => string | null

export type CardHeadPort = (cardId: number) => CardTreeReader | null

const VITEST = /\bvitest\b/
const VITEST_TEST_FILE = /\.(?:test|spec)\.[cm]?[jt]sx?$/
const VITEST_NO_TEST = /No test files found|matched no test/
const VITEST_INVOCATION = /^\S.*?\bvitest\b(?:\s+run\b)?/
const RUN_VERB = ' run'
const NEGATION = /^!\s+/
const TEST_NAME_ARGUMENT = /(?:^|\s)(?:-t|--testNamePattern)(?:=|\s+)(?:'[^']*'|"(?:[^"\\]|\\.)*"|\S+)/g
const OUTPUT_REDIRECT = /(?:\d|&)?>>?\s*\S+/g
const ARGUMENT_PREFIX = /^(?:[\w-]+=|\d*[<>]+&?|['"(])+/
const TRAILING_QUOTES = /['");]+$/
const HOME_REFERENCE = /^~(?:\/|$)|\$\{?HOME\b/
const NOT_A_PLAIN_PATH = /[:*?$`()|[\]+^\\'"]/
const PATTERN_FLAG = /^-[a-zA-Z]*[eEF]$/
const QUOTE_LED = /^(?:[\w-]+=)?['"]['"]/
const GREP = /^[ef]?grep$/
const COMMAND_SEPARATOR = /^(?:&&|\|\||;|\|)$/
const GLUED_SEPARATOR = /(;|&&|\|\|)/
const QUOTE = /['"]/
const CURRENT_DIRECTORY = /^\.\//
const SCOPE_GLOB_TAIL = /\/\*\*$/
const TRAILING_SLASHES = /\/+$/
const TEST_FILE_OPERAND = /\S+\.(?:test|spec)\.[cm]?[jt]sx?(?=\s|$)/g
const MOVED_TEST_FILE = '<test file>'
const ESCAPED_CHARACTER = /\\(.)/g

function unnegated(run: string): string {
  return run.trim().replace(NEGATION, '').trim()
}

const VITEST_RUNNER: TestRunner = {
  runs: command => VITEST.test(command),
  ranNoTests: output => VITEST_NO_TEST.test(output),
  isTestFile: file => VITEST_TEST_FILE.test(file),
  retargeted: (run, files) => {
    const invocation = VITEST_INVOCATION.exec(unnegated(run))?.[0]
    if (invocation === undefined)
      return null
    return [invocation.endsWith(RUN_VERB) ? invocation : `${invocation}${RUN_VERB}`, ...files].join(' ')
  },
}

const TEST_RUNNERS: readonly TestRunner[] = [VITEST_RUNNER]

export function testRunnerOf(command: string): TestRunner | null {
  return TEST_RUNNERS.find(runner => runner.runs(command)) ?? null
}

function isPlainRelativePath(token: string): boolean {
  return token.includes('/') && !token.startsWith('-') && !path.isAbsolute(token) && !HOME_REFERENCE.test(token) && !NOT_A_PLAIN_PATH.test(token)
}

function separated(token: string): string[] {
  const quoteAt = token.search(QUOTE)
  const unquoted = quoteAt === -1 ? token : token.slice(0, quoteAt)
  const quoted = quoteAt === -1 ? '' : token.slice(quoteAt)
  const pieces = unquoted.split(GLUED_SEPARATOR)
  pieces[pieces.length - 1] += quoted
  return pieces.filter(piece => piece !== '')
}

function grepPatternIndexes(tokens: readonly string[]): Set<number> {
  const patterns = new Set<number>()
  let inGrep = false
  tokens.forEach((token, index) => {
    if (COMMAND_SEPARATOR.test(token))
      inGrep = false
    else if (GREP.test(token))
      inGrep = true
    else if (inGrep && PATTERN_FLAG.test(token))
      patterns.add(index + 1)
  })
  return patterns
}

export function namedPaths(run: string): string[] {
  const tokens = unnegated(run).replace(TEST_NAME_ARGUMENT, ' ').replace(OUTPUT_REDIRECT, ' ').split(/\s+/).flatMap(separated)
  const patterns = grepPatternIndexes(tokens)
  const operands = tokens.filter((token, index) => !patterns.has(index) && !QUOTE_LED.test(token))
  const named = operands.map(token => token.replace(ARGUMENT_PREFIX, '').replace(TRAILING_QUOTES, '')).filter(isPlainRelativePath)
  return [...new Set(named.map(token => token.replace(CURRENT_DIRECTORY, '').replace(TRAILING_SLASHES, '')))]
}

export function findsNoTest(run: string, absent: (file: string) => boolean): boolean {
  const named = namedPaths(run)
  const runner = testRunnerOf(run)
  return runner !== null && named.length > 0 && named.every(absent) && !named.some(runner.isTestFile)
}

export function withinScope(file: string, scope: readonly string[]): boolean {
  return scope.some((entry) => {
    const root = entry.replace(SCOPE_GLOB_TAIL, '').replace(TRAILING_SLASHES, '')
    return file === root || file.startsWith(`${root}/`) || root.startsWith(`${file}/`)
  })
}

export function namedAbsentOutside(run: string, scope: CardScope, absent: (file: string) => boolean, changed: readonly string[] = []): string[] {
  const card = [...scope.touches, ...scope.creates, ...changed]
  return namedPaths(run).filter(file => absent(file) && !withinScope(file, card))
}

function testNamesOf(command: string): string[] {
  return [...command.matchAll(NAMED_TEST_ARGUMENT)].map(match => match[1] ?? match[2] ?? match[3]!)
}

function testNameOf(command: string): string | null {
  const names = testNamesOf(command)
  return VITEST.test(command) && names.length === 1 ? names[0]! : null
}

export function sameTestMoved(left: string, right: string): boolean {
  const name = testNameOf(left)
  return name !== null && name === testNameOf(right) && left.replace(TEST_FILE_OPERAND, MOVED_TEST_FILE) === right.replace(TEST_FILE_OPERAND, MOVED_TEST_FILE)
}

function filterMatches(filter: string, name: string): boolean {
  try {
    return new RegExp(filter).test(name)
  }
  catch {
    return false
  }
}

export function narrowsTheFilter(original: string, replacement: string): boolean {
  const name = testNameOf(replacement)
  if (name === null || original.replace(NAMED_TEST_ARGUMENT, '') !== replacement.replace(NAMED_TEST_ARGUMENT, ''))
    return false
  const filters = testNamesOf(original)
  return filters.length === 0 || (filters.length === 1 && filterMatches(filters[0]!, name.replace(ESCAPED_CHARACTER, '$1')))
}
