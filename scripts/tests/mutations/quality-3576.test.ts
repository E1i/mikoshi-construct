/* eslint-disable test/prefer-lowercase-title -- card #3576 asks each title to be the id of its mutation */
import type { Mutant } from '../../ci/mutants/generate.js'
import type { MutantTask } from '../../ci/mutants/run.js'
import type { CheckCatalogReader, CheckCatalogRepository } from '../../core/quality/check-catalog-tables.js'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { expect, it, vi } from 'vitest'
import { branchCardRuns, everyWitnessIsRead, runsSourceOfBranch } from '../../ci/card-runs.js'
import { judgeMutants, rankOf, testsOfChange } from '../../ci/gate-mutations.js'
import { workingTreeHash } from '../../ci/gate-runs.js'
import { filesOfChange, minutesSince, runMutationsInCi } from '../../ci/mutants/ci-run.js'
import { thisRepository } from '../../ci/mutants/project.js'
import { SURVIVORS_FILE } from '../../ci/mutants/survivors.js'
import { InMemoryGit } from '../../ports/git.js'

const BRANCH = 'feat/a-card'
const CARD = 3576
const TEST = 'scripts/tests/ci/changed.test.ts'
const FILE = 'scripts/ci/changed.ts'
const NOT_CODE = 'docs/cli.md'
const TREE = 'a'.repeat(40)
const HEAD = 'b'.repeat(40)
const TEN_HOURS_MS = 36_000_000

function witnessIsRead(run: string): boolean {
  return everyWitnessIsRead(`witnesses: ${JSON.stringify([{ id: 'W1', run, test: null, head: 'pass', base: 'fail', proves: 'it holds' }])}`)
}

function minutesOfTenHours(): string {
  const now = vi.spyOn(Date, 'now').mockReturnValue(TEN_HOURS_MS)
  try {
    return minutesSince(0)
  }
  finally {
    now.mockRestore()
  }
}

async function printedWithNoCodeChanged(): Promise<string[]> {
  const root = mkdtempSync(path.join(tmpdir(), 'quality-3576-'))
  const printed: string[] = []
  try {
    await runMutationsInCi({
      project: { ...thisRepository(), root, weights: () => ({}), graph: async () => { throw new Error('the import graph is read for no changed code') } },
      out: path.join(root, SURVIVORS_FILE),
      start: () => { throw new Error('a mutant process is started for no changed code') },
      log: line => printed.push(line),
      read: args => args[0] === 'rev-parse' ? `${HEAD}\n` : `${NOT_CODE}\0`,
    })
    return printed
  }
  finally {
    rmSync(root, { recursive: true, force: true })
  }
}

it('M203ff6ddbaf20413cf6067dc29c6e4a292ad4f075191322373cefcbe0dbae784', () => {
  const textOf = vi.fn(() => null)
  expect(runsSourceOfBranch({ cardOfBranch: () => null, textOf }, BRANCH)).toBeNull()
  expect(textOf).not.toHaveBeenCalled()
})

it('M9f393c6ad738371b5d551a6493a9c926bfca504127b3a23bc9b350bd735b386e', () => {
  expect(witnessIsRead(`pnpm --silent exec vitest run ${TEST}`)).toBe(true)
})

it('M44b2b31aeba00b1b2113cffbed2f296c6d134992b2b37106d75f19c0db6209a2', () => {
  expect(witnessIsRead(`pnpm exec vitest run ${TEST} --testNamePattern 'a name'`)).toBe(true)
})

it('M58781d9714a4f08a0769fdfcbe44b6411818fc082030c7901d3d099fb2dcc421', () => {
  expect(witnessIsRead(TEST)).toBe(false)
})

it('Md40cd9ffe41792ff6df9c1a1cac9c6d44c90ca7ca500e6b63b0d3e53ea9a1726', () => {
  const repository = { cardOfBranch: () => CARD, textOf: () => 'a text that is no card' } as Partial<CheckCatalogRepository> as CheckCatalogRepository
  const catalogs: CheckCatalogReader = { read: (_busPath, _absent, use) => use(repository) }
  expect(branchCardRuns(BRANCH, catalogs, '/construct/bus.db')).toEqual({ kind: 'no-card' })
})

it('Mf51747c6f76c4058ba8d653af051d83ed280902c23712e21624642122eba4522', () => {
  const asked = new Set<string>()
  const isNoTest = (file: string): boolean => {
    if (asked.has(file))
      throw new Error(`${file} is walked twice`)
    asked.add(file)
    return false
  }
  const importersInACycle = new Map([['b.ts', ['a.ts', 'c.ts']], ['c.ts', ['b.ts']]])
  expect(testsOfChange(importersInACycle, isNoTest)('a.ts')).toEqual([])
  expect([...asked]).toEqual(['b.ts', 'c.ts'])
})

it('Mcf232a16003043efd29dff634f0e2dc620d8e06755cce3f116b4955acadbdf13', async () => {
  const mutant: Mutant = { operator: 'code:number', kind: 'code', line: 1, start: 0, end: 1, was: '1', text: '2', gap: { start: 0, end: 1, kind: 'code' } }
  const tasks: MutantTask[] = []
  await judgeMutants([{ file: FILE, mutant, nights: 1 }], {
    read: () => '1',
    testsOf: () => [TEST],
    weights: {},
    run: async (given) => {
      tasks.push(...given)
      return given.map(() => ({ outcome: 'killed', why: null, screened: false }))
    },
  })
  expect(tasks.map(({ rank }) => rank)).toEqual([rankOf('code:number') - 0.5])
})

it('Me5e4085721e8d788e8d3ea3be7be8a12880847a53b1d2992db0207b53b78164b', () => {
  const withNoCommit = new InMemoryGit(({ args }) => {
    if (args[0] === 'read-tree')
      return args.includes('HEAD') ? new Error('fatal: Not a valid object name HEAD') : ''
    return args[0] === 'write-tree' ? `${TREE}\n` : ''
  })
  expect(workingTreeHash('/a-new-repository', withNoCommit)).toBe(TREE)
})

it('M65b84e0c125550faad87ccf60c245a44b485981b2ec33b897fce0530e5486f8e', () => {
  expect(minutesOfTenHours()).toBe('600.0')
})

it('M4b53ffae55579aa528a176bfc52c98c2d8fc2fb379213d7b79fd1c2628a86e50', () => {
  expect(minutesOfTenHours()).toBe('600.0')
})

it('M83319d2f52e408c397fcf828b39a97cf48c91ae6f993c419316239672c3b2b55', () => {
  expect(minutesOfTenHours()).toBe('600.0')
})

it('Ma17b22af6e04cd000bb1b89f416cede356ad788ce67559e47d800282fd47f9b4', () => {
  expect(minutesOfTenHours()).toBe('600.0')
})

it('M4dd648e2fd21500bd6d66b1cd822073649ef3b5d11ef43b9e731b32437acc052', () => {
  expect(filesOfChange(() => `${FILE}\0${NOT_CODE}\0`)).toEqual([FILE, NOT_CODE])
})

it('M43fd6b8ab9ab64a1274e572c67eda48544acd07c2f198157a3638a2e7e3d10e4', async () => {
  await expect(printedWithNoCodeChanged()).resolves.toHaveLength(1)
})

it('M13be15289c144ff01082488cdd5474f883b08f0debbddc5154d219c822266e74', async () => {
  const printed = await printedWithNoCodeChanged()
  expect(printed.at(-1)).toContain(`mutations on ${HEAD}: 0 changed files, 0 judged, 0 survived, 0 unchecked`)
})
