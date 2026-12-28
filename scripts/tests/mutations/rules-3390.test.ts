/* eslint-disable test/prefer-lowercase-title -- card #3390 asks each title to be the id of its mutation */
import type { ScopedDecision } from '../../core/decisions/decision-tables.js'
import type { DropRequests } from '../../policy/decisions-drop.js'
import type { DecisionUseReads } from '../../policy/decisions-in-use.js'
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, expect, it } from 'vitest'
import { OWNER_ITSELF, sayToOwnerChannel } from '../../owner/channel.js'
import { dropBeforeTheBus } from '../../owner/drop-door.js'
import { requestDropFromOwnerShell } from '../../policy/decisions-drop.js'
import { dropPlanOf } from '../../policy/decisions-in-use.js'
import { predict } from '../../policy/morse/predict.js'
import { PORT_START, portStartsOn } from '../../policy/port-starts.js'

const NOW = new Date('2026-12-28T10:00:00Z')
const USAGE = 'usage: the decisions to drop'
const NOTHING_REQUESTED = 'no decision to drop; nothing requested'
const NOT_DROPPED_YET = 'not dropped yet'
const [CARD, PR, DECISION] = [3390, 70, 7]
const HEAD = 'a'.repeat(40)
const TEXT = 'keep the lock.'
const IN_FORCE: ScopedDecision[] = [{ decisionId: DECISION, text: TEXT, cards: [] }]
const NOTHING_IN_USE: DecisionUseReads = {
  queues: [],
  cards: () => ({ cardsWithAState: () => new Map() }),
  openPullRequests: () => [],
  unspentShardRows: () => [],
  cleanUpdatesOf: () => [],
}

let world: string

beforeEach(() => {
  world = mkdtempSync(path.join(tmpdir(), 'rules-3390-'))
})

afterEach(() => rmSync(world, { recursive: true, force: true }))

interface Said {
  code: number | null
  out: string[]
  err: string[]
}

function beforeTheBus(args: readonly string[]): Said {
  const [out, err]: [string[], string[]] = [[], []]
  const code = dropBeforeTheBus(args, USAGE, OWNER_ITSELF, line => out.push(line), line => err.push(line))
  return { code, out, err }
}

function fromTheShell(args: readonly string[], runCode = 0): Said {
  const [out, err]: [string[], string[]] = [[], []]
  const requests: DropRequests = { ...NOTHING_IN_USE, decisionsInForceAt: () => IN_FORCE }
  const code = requestDropFromOwnerShell(args, USAGE, text => sayToOwnerChannel(path.join(world, 'answers'), text, NOW), requests, NOW, line => out.push(line), line => err.push(line), () => runCode)
  return { code, out, err }
}

function shardUnderTheDecision(cardOfTheShard: number): DecisionUseReads['unspentShardRows'] {
  return cardId => cardId === cardOfTheShard ? [{ id: 'shard', under: DECISION }] : []
}

function stopsWithoutTheDecision(reads: Partial<DecisionUseReads>): string[] {
  return dropPlanOf([DECISION], IN_FORCE, { ...NOTHING_IN_USE, ...reads }, false).inUse.flatMap(({ stops }) => stops)
}

function git(repo: string, ...args: string[]): void {
  execFileSync('git', ['-C', repo, '-c', 'user.name=t', '-c', 'user.email=t@example.com', '-c', 'commit.gpgsign=false', ...args], { stdio: 'ignore' })
}

function repositoryOfTwoCommits(): string {
  const repo = path.join(world, 'repo')
  mkdirSync(repo)
  git(repo, 'init')
  for (const name of ['one', 'two']) {
    writeFileSync(path.join(repo, `${name}.md`), `${name}\n`)
    git(repo, 'add', '.')
    git(repo, 'commit', '-m', name)
  }
  return repo
}

function startOfTheProgram(program: string): string[] {
  const hunk = ['@@ -1,1 +1,2 @@', ' import { outputOf } from \'../../ports/child-process.js\'', `+outputOf(${program}, ['install'])`].join('\n')
  return portStartsOn([hunk], '+').map(({ start }) => start)
}

function readStart(program: string): string {
  return [PORT_START, 'outputOf', program, '[\'install\']'].join('\u0000')
}

it('M314264a2c4c2492a3b0d3f322578b6e6b484312f9348dbea1fbf8602f31314b3', () => {
  expect(beforeTheBus(['--help'])).toMatchObject({ code: 0, err: [] })
})

it('M9625f1ca92e36aa51d8edaefa7c4cf19f874d80300ba0cb3082403dd45b213c3', () => {
  expect(beforeTheBus(['--help']).out).toEqual([expect.stringContaining(USAGE)])
})

it('M947dc00fdb75d30e92809944e1addc38c8245d66f5c5971598b3b44343d44e8e', () => {
  expect(beforeTheBus(['7'])).toEqual({ code: 2, out: [], err: [expect.stringContaining(USAGE)] })
})

it('Mcfad5b66b168fae166cad7b25227c105bbea954c0dcde6026616918316b30caa', () => {
  expect(fromTheShell(['7']).code).toBe(2)
})

it('M5341b1469e4c1626d3c7a6cac7d2df9e2b5687f46e3da4ed7e9a6aa479845734', () => {
  expect(fromTheShell(['7']).err).toEqual([expect.stringContaining(USAGE)])
})

it('M343eab1a99882db5d3f3f53a2e1d1b0d8481466c2074bd5cc68cdfa94e2c271f', () => {
  const said = fromTheShell(['D-9'])
  expect(said.code).toBe(1)
  expect(said.err).toEqual([expect.stringContaining('D-9 is not in force'), expect.stringContaining(NOTHING_REQUESTED)])
})

it('Me853cee103dd4a3c82b751f392225d1093009b84f1ed7652501fb9cb903ea115', () => {
  expect(fromTheShell([`D-${DECISION}`], 3)).toEqual({ code: 3, out: [], err: [] })
})

it('M8e37710b788866fd819db1cff3f6726573f435602a557e81e90e049ca237077f', () => {
  const said = fromTheShell([`D-${DECISION}`])
  expect(said.out).toEqual([expect.stringMatching(/D-7: keep the lock\.$/), expect.stringContaining(NOT_DROPPED_YET)])
})

it('M0d9e3e1b50e0c18c1e87948e5cb557eb57c345f47a5a7adbd081ab8a386135ee', () => {
  const inState = (state: string): string[] => stopsWithoutTheDecision({ cards: () => ({ cardsWithAState: () => new Map([[CARD, state]]) }), unspentShardRows: shardUnderTheDecision(CARD) })
  expect(inState('running')).toEqual([`the unspent shard of card #${CARD} no longer covers it`])
  expect(inState('merged')).toEqual([])
})

it('M7601b6db1c810608de7c3ffc025677b6ad97ff58350f7eaf779f731ab386236b', () => {
  const stops = stopsWithoutTheDecision({ openPullRequests: () => [{ pr: PR, card_id: CARD, head: HEAD }], unspentShardRows: shardUnderTheDecision(CARD) })
  expect(stops).toEqual([`the unspent shard of PR #${PR} no longer covers it`])
})

it('M5c9a59460723231c917ef24629b8a023124c800d11350b27ae0b4bc0e3871e55', () => {
  const askedForUpdates: number[] = []
  const cleanUpdatesOf = (pr: number): [] => {
    askedForUpdates.push(pr)
    return []
  }
  const readAt = (head: string | null): string[] => stopsWithoutTheDecision({ openPullRequests: () => [{ pr: PR, card_id: CARD, head }], cleanUpdatesOf })
  readAt(null)
  expect(askedForUpdates).toEqual([])
  readAt(HEAD)
  expect(askedForUpdates).toEqual([PR])
})

it('M039b546334672ce0d4d8841685860f6783c14f9592eccf630578aa18a16ed8c4', () => {
  const placed: unknown[] = []
  const journalPort = {
    realFolder: (folder: string) => {
      placed.push(folder)
      return folder
    },
    append: () => {},
  }
  const outsideGit = path.join(world, 'no-repository')
  mkdirSync(outsideGit)
  expect(() => predict({ task: 't', base: 'HEAD', head: 'HEAD', journal: path.join(world, 'morse.jsonl'), repo: outsideGit, journalPort })).toThrow('unknown revision: HEAD')
  expect(placed).not.toContain(null)
})

it('M4748643a1e650a23bdf717d5e3709b23ce154908fb039edcc3caf5af1e26c5e0', () => {
  const appended: [string, string][] = []
  const journal = path.join(world, 'morse.jsonl')
  const journalPort = { realFolder: (folder: string) => folder, append: (to: string, line: string) => void appended.push([to, line]) }
  const { line } = predict({ task: 't', base: 'HEAD~1', head: 'HEAD', journal, repo: repositoryOfTwoCommits(), journalPort })
  expect(line.task).toBe('t')
  expect(appended).toEqual([[journal, JSON.stringify(line)]])
})

it('M405a2da1787d344cb59e18cba679015f7ec80575dc7ce64e63a1b97ea66be5b6', () => {
  const program = '`$' + '{names[\'tool\']}`'
  expect(startOfTheProgram(program)).toEqual([readStart(program)])
})

it('M4c06ce7230ea8f39922f56db8c50b16d23186a4e8d86ab3c21556ea7958124ce', () => {
  const program = '`$' + '{names["tool"]}`'
  expect(startOfTheProgram(program)).toEqual([readStart(program)])
})
