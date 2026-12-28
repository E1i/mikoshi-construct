import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import ts from 'typescript'
import { describe, expect, it } from 'vitest'

interface Place { word: string, file: string }

const REPO_ROOT = path.resolve(import.meta.dirname, '../../..')
const SCRIPTS = 'scripts'
const SRC = 'src'
const TESTS = 'scripts/tests/'
const SOURCE_FILE = /\.[cm]?[jt]s$/
const GIT_PORT = 'scripts/ports/git.ts'
const PID_ALIVE = 'scripts/quality/pid-alive.ts'

const SECOND_WORDS: readonly Place[] = []

const DECISION_RECORDER = 'recordDecision'
const SECOND_TYPE_OF_A_DECISION_IN_FORCE = 'InForceDecision'

const CI_AND_BUS_READ_WORDS = ['BusReadOnlyPort', 'BusReader', 'CiState']
const WAIT_WORDS_OF_A_CARD = ['CARD_WAITS', 'CardWait', 'CardWaitsPort', 'IntakeWait', 'WaitKind', 'WaitTerm', 'cardWaits', 'cardWaitsCode']
const OWNER_WAIT_WORD = 'Wait'
const OWNER_WAIT_FILE = 'scripts/window/requests/chosen-action.ts'
const WAIT_WORDS_OF_A_DELAY = ['BusWait', 'WaitStep', 'waitTask', 'isWait', OWNER_WAIT_WORD]
const WORDS_WITH_NO_ROW_LEFT = {
  'git': ['GitRead', 'GitRun', 'GitRunner', 'TreeGit', 'execGit', 'portGit'],
  'live-session': ['isSessionAlive', 'sessionLiveness'],
  'pid-liveness': ['PidAlive', 'isAlive'],
  'process-table': ['ProcessTable'],
  'window-requests': ['WindowRequests'],
}

const OWNERS: Readonly<Record<string, string>> = {
  GitRead: GIT_PORT,
  GitRunner: GIT_PORT,
  PidAlive: PID_ALIVE,
  ProcessTable: 'scripts/ports/process-table.ts',
  [DECISION_RECORDER]: 'scripts/policy/decisions/index.ts',
  [OWNER_WAIT_WORD]: OWNER_WAIT_FILE,
}

const WATCHED: ReadonlySet<string> = new Set([...SECOND_WORDS.map(({ word }) => word), ...Object.values(WORDS_WITH_NO_ROW_LEFT).flat(), ...CI_AND_BUS_READ_WORDS, ...WAIT_WORDS_OF_A_CARD, ...WAIT_WORDS_OF_A_DELAY, DECISION_RECORDER, SECOND_TYPE_OF_A_DECISION_IN_FORCE])

function declaredName(node: ts.Node): ts.Node | undefined {
  if (ts.isVariableDeclaration(node) || ts.isBindingElement(node) || ts.isFunctionDeclaration(node) || ts.isClassDeclaration(node))
    return node.name
  if (ts.isInterfaceDeclaration(node) || ts.isTypeAliasDeclaration(node) || ts.isEnumDeclaration(node) || ts.isExportSpecifier(node) || ts.isNamespaceExport(node))
    return node.name
  return undefined
}

function wordsIn(file: string, text: string): string[] {
  const words = new Set<string>()
  const visit = (node: ts.Node): void => {
    const name = declaredName(node)
    if (name !== undefined && (ts.isIdentifier(name) || ts.isStringLiteral(name)) && WATCHED.has(name.text))
      words.add(name.text)
    ts.forEachChild(node, visit)
  }
  visit(ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true))
  return [...words]
}

function sorted(places: readonly Place[]): string[] {
  return places.map(({ word, file }) => `${word}: ${file}`).sort()
}

function filesOf(folder: string, tree: string): string[] {
  return readdirSync(folder, { recursive: true, encoding: 'utf8' })
    .map(file => `${tree}/${file.split(path.sep).join('/')}`)
    .filter(file => SOURCE_FILE.test(file) && !file.startsWith(TESTS))
}

function watchedWordsUnder(root: string): Place[] {
  const files = [...filesOf(path.join(root, SCRIPTS), SCRIPTS), ...filesOf(path.join(root, SRC), SRC)]
  return files.flatMap(file => wordsIn(file, readFileSync(path.join(root, file), 'utf8')).map(word => ({ word, file })))
}

function secondWordsUnder(root: string): string[] {
  return sorted(watchedWordsUnder(root).filter(({ word, file }) => OWNERS[word] !== file))
}

function secondWordsOfTree(files: Readonly<Record<string, string>>): string[] {
  const root = mkdtempSync(path.join(tmpdir(), 'second-words-'))
  try {
    for (const [file, text] of Object.entries({ 'scripts/a.ts': '', 'src/a.ts': '', ...files })) {
      mkdirSync(path.dirname(path.join(root, file)), { recursive: true })
      writeFileSync(path.join(root, file), text)
    }
    return secondWordsUnder(root)
  }
  finally {
    rmSync(root, { recursive: true, force: true })
  }
}

describe('the second words of a concept', () => {
  it('the second words still in the code are exactly the listed ones', () => {
    expect(secondWordsUnder(REPO_ROOT)).toEqual(sorted(SECOND_WORDS))
  })

  it('process-table has no second word left in the code', () => {
    const owner = 'scripts/ports/process-table.ts'
    expect(wordsIn(owner, readFileSync(path.join(REPO_ROOT, owner), 'utf8'))).toContain('ProcessTable')
    expect(secondWordsUnder(REPO_ROOT).filter(place => place.startsWith('ProcessTable: '))).toEqual([])
  })

  it('a decision is recorded by one function, in the folder of its owner', () => {
    expect(watchedWordsUnder(REPO_ROOT).filter(({ word }) => word === DECISION_RECORDER))
      .toEqual([{ word: DECISION_RECORDER, file: 'scripts/policy/decisions/index.ts' }])
  })

  it('a decision in force has no second type name left in the code', () => {
    expect(watchedWordsUnder(REPO_ROOT).filter(({ word }) => word === SECOND_TYPE_OF_A_DECISION_IN_FORCE)).toEqual([])
  })

  it.each(Object.entries(WORDS_WITH_NO_ROW_LEFT))('%s has no second word left in the code', (_concept, words) => {
    expect(secondWordsUnder(REPO_ROOT).filter(place => words.includes(place.split(':')[0]!))).toEqual([])
  })

  it('ci-reading and bus-read have no second word left in the code', () => {
    const ofCiAndBusRead = new Set(CI_AND_BUS_READ_WORDS)

    expect(secondWordsUnder(REPO_ROOT).filter(place => ofCiAndBusRead.has(place.split(':')[0]!))).toEqual([])
  })

  it('what keeps a card from moving is nowhere called a wait', () => {
    const ofACard = new Set(WAIT_WORDS_OF_A_CARD)

    expect(sorted(watchedWordsUnder(REPO_ROOT).filter(({ word }) => ofACard.has(word)))).toEqual([])
    expect(secondWordsOfTree({
      'scripts/window/board.ts': 'export interface CardWait {}\nexport function cardWaits() {}\n',
      'scripts/core/events/events.ts': 'export const CARD_WAITS = {}\nexport type WaitKind = keyof typeof CARD_WAITS\nexport interface WaitTerm {}\n',
      'scripts/contract/factory/card.ts': 'export function cardWaitsCode() {}\n',
      'src/commands/intake/admit.ts': 'export type CardWaitsPort = () => void\nexport const options = { cardWaits: 1 }\n',
      'src/commands/intake/index.ts': 'export interface IntakeWait {}\n',
    })).toEqual([
      'CARD_WAITS: scripts/core/events/events.ts',
      'CardWait: scripts/window/board.ts',
      'CardWaitsPort: src/commands/intake/admit.ts',
      'IntakeWait: src/commands/intake/index.ts',
      'WaitKind: scripts/core/events/events.ts',
      'WaitTerm: scripts/core/events/events.ts',
      'cardWaits: scripts/window/board.ts',
      'cardWaitsCode: scripts/contract/factory/card.ts',
    ])
  })

  it('a task put off until a time is nowhere called a wait', () => {
    const ofADelay = new Set(WAIT_WORDS_OF_A_DELAY)

    expect(watchedWordsUnder(REPO_ROOT).filter(({ word }) => ofADelay.has(word))).toEqual([{ word: OWNER_WAIT_WORD, file: OWNER_WAIT_FILE }])
    expect(secondWordsOfTree({
      [OWNER_WAIT_FILE]: 'export type Wait = string\n',
      'scripts/core/ports/bus-contract.ts': 'export interface BusWait {}\n',
      'scripts/core/lease.ts': 'export type Wait = string\nexport function waitTask() {}\n',
      'scripts/core/node.ts': 'export interface WaitStep {}\nexport function isWait() {}\n',
    })).toEqual([
      'BusWait: scripts/core/ports/bus-contract.ts',
      'Wait: scripts/core/lease.ts',
      'WaitStep: scripts/core/node.ts',
      'isWait: scripts/core/node.ts',
      'waitTask: scripts/core/lease.ts',
    ])
  })

  it('a second word declared in a new file is red', () => {
    expect(secondWordsOfTree({
      'scripts/ports/git.ts': 'export interface GitRunner {}\nexport type GitRead = () => string\n',
      'scripts/ports/process-table.ts': 'export interface ProcessTable {}\n',
      [PID_ALIVE]: 'export type PidAlive = (pid: number) => boolean\n',
      'scripts/tests/fake.ts': 'export type GitRun = () => string\n',
      'scripts/uses.ts': 'import type { GitRunner } from \'./ports/git.js\'\nexport const run = (git: GitRunner): GitRunner => git\n',
    })).toEqual([])
    expect(secondWordsOfTree({
      'scripts/ports/worktree.ts': 'export type GitRun = () => string\n',
      'scripts/ladder/sketch.ts': 'type GitRunner = () => string\n',
      'scripts/ports/hands-on.ts': 'export type { GitRunner } from \'./git.js\'\n',
      'scripts/quality/lock.ts': 'export { pidAlive as isAlive }\n',
      'scripts/supervisor/worker.ts': 'export type PidAlive = (pid: number) => boolean\n',
      'scripts/ports/main-merge.ts': 'export interface TreeGit {}\n',
      'scripts/policy/live.ts': 'export type InForceDecision = ScopedDecision\n',
      'src/new.ts': 'export function recordDecision() {}\nexport const portGit = 1\nexport class WindowRequests {}\n',
      'src/session.ts': 'export function isSessionAlive() {}\nexport const sessionLiveness = 1\n',
    })).toEqual([
      'GitRun: scripts/ports/worktree.ts',
      'GitRunner: scripts/ladder/sketch.ts',
      'GitRunner: scripts/ports/hands-on.ts',
      'InForceDecision: scripts/policy/live.ts',
      'PidAlive: scripts/supervisor/worker.ts',
      'TreeGit: scripts/ports/main-merge.ts',
      'WindowRequests: src/new.ts',
      'isAlive: scripts/quality/lock.ts',
      'isSessionAlive: src/session.ts',
      'portGit: src/new.ts',
      'recordDecision: src/new.ts',
      'sessionLiveness: src/session.ts',
    ])
  })
})
