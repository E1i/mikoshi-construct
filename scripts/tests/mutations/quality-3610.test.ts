/* eslint-disable test/prefer-lowercase-title -- card #3610 asks each title to be the id of its mutation */
import type { MergedChange, TakenIn } from '../../ci/mutants/night-backlog.js'
import type { ClosedPull, MergedMutations, StoredArtifact } from '../../ports/ci-reading.js'
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import ts from 'typescript'
import { expect, it, onTestFinished, vi } from 'vitest'
import { importGraph } from '../../ci/mutants/import-graph.js'
import { lastNight, takenFromArtifacts, takenFromRange } from '../../ci/mutants/night-backlog.js'
import { SURVIVORS_CONTRACT_BEFORE_UNCHECKED, SURVIVORS_FILE, survivorsText } from '../../ci/mutants/survivors.js'

const HEAD = 'a'.repeat(40)
const OTHER_HEAD = 'b'.repeat(40)
const MERGE = 'c'.repeat(40)
const FIRST_STORED = '2026-12-20T10:00:00.000Z'
const A_DAY_BEFORE_THE_FIRST = '2026-12-19T10:00:00.000Z'
const JUST_OVER_A_DAY_BEFORE_THE_FIRST = '2026-12-19T09:59:59.999Z'
const LAST_STORED = '2026-12-25T10:00:00.000Z'
const REFUSED = { kind: 'failed', reason: 'GitHub is down', cause: 'failed' } as const
const UNREAD: TakenIn = { taken: [], left: [], lines: ['the merged pull requests are taken in by the next night: GitHub is down'] }
const NO_CHANGE: MergedChange = { read: () => '', generator: { mutantsOf: () => [] }, project: { isMutated: () => true } }

interface World {
  stored?: StoredArtifact[]
  closed?: ClosedPull[]
  reports?: Readonly<Record<number, string>>
}

function treeWith(files: Readonly<Record<string, string>>): string {
  const root = realpathSync(mkdtempSync(path.join(tmpdir(), 'quality-3610-')))
  onTestFinished(() => rmSync(root, { recursive: true, force: true }))
  for (const [file, text] of Object.entries(files)) {
    mkdirSync(path.dirname(path.join(root, file)), { recursive: true })
    writeFileSync(path.join(root, file), text)
  }
  return root
}

function artifact(run: number, head = HEAD, createdAt = FIRST_STORED): StoredArtifact {
  return { id: run, run, head, createdAt, fromMain: false }
}

function pull(number: number, head = HEAD): ClosedPull {
  return { number, head, merge: MERGE, updatedAt: LAST_STORED }
}

function ciOf({ stored = [], closed = [], reports = {} }: World): MergedMutations {
  return {
    artifactsStored: () => ({ kind: 'read', value: stored }),
    closedPulls: () => ({ kind: 'read', value: closed }),
    downloadArtifact: (run, { dir }) => {
      const report = reports[Number(run)]
      if (report === undefined)
        return { done: false, reason: `run ${run} has no report` }
      writeFileSync(path.join(dir, SURVIVORS_FILE), report)
      return { done: true }
    },
  }
}

function readingStopsAt(updatedAt: string, stored: StoredArtifact[]): boolean {
  const closedPulls = vi.fn<MergedMutations['closedPulls']>(() => ({ kind: 'read', value: [] }))
  takenFromArtifacts({ ...ciOf({ stored }), closedPulls }, new Set())
  const [, isLast] = closedPulls.mock.calls[0]!
  return isLast({ ...pull(1), updatedAt })
}

function takenOutOfOrder(): number[] {
  const ci = ciOf({
    stored: [artifact(2, OTHER_HEAD), artifact(1)],
    closed: [pull(9), pull(3, OTHER_HEAD)],
    reports: { 1: survivorsText(HEAD, [], []), 2: survivorsText(OTHER_HEAD, [], []) },
  })
  return takenFromArtifacts(ci, new Set()).taken
}

it('Mb994ff82e9fb4782eb36ca2223c85ee7deca6fde585fe0ea413a3bff0e9acefb', () => {
  const root = treeWith({ 'tsconfig.json': '{}', 'a.ts': 'import "./b"\n', 'b.ts': 'export {}\n' })
  const createModuleResolutionCache = vi.fn(ts.createModuleResolutionCache)
  importGraph({ ...ts, createModuleResolutionCache }, root, ['a.ts', 'b.ts'])
  expect(createModuleResolutionCache).toHaveBeenCalledTimes(1)
})

it('M13f57823efda84af8fbb3e4e15119f3ec277765b2298463e0f03e43f7f1435d8', () => {
  const root = treeWith({
    'package.json': '{ "name": "app", "type": "module", "exports": { "import": "./built.js", "default": "./source.ts" } }',
    'a.ts': 'import "app"\n',
    'built.js': 'export {}\n',
    'source.ts': 'export {}\n',
  })
  expect(importGraph(ts, root, ['a.ts', 'built.js', 'source.ts']).get('a.ts')).toEqual(['built.js'])
})

it('M2765d5c0f5294a587295559b3e44c1c45142dbe870848fb124d037f4fadfee51', () => {
  const root = treeWith({ 'a.ts': 'import "./b"\n', 'b.ts': 'export {}\n' })
  const readConfigFile = vi.fn(ts.readConfigFile)
  expect(importGraph({ ...ts, readConfigFile }, root, ['a.ts', 'b.ts']).get('a.ts')).toEqual(['b.ts'])
  expect(readConfigFile).not.toHaveBeenCalled()
})

it('Mf5be0917836f03dd5e097bd0d9055efd057b51bc2ad6294fe723107edd325515', () => {
  expect(readingStopsAt(JUST_OVER_A_DAY_BEFORE_THE_FIRST, [artifact(1)])).toBe(true)
})

it('M9820fc4a6fea4e79a2d1dd2ee23ab4bec817889bb73f042ff7315d21ab2c50b2', () => {
  const ci: MergedMutations = { ...ciOf({}), artifactsStored: () => REFUSED }
  expect(() => lastNight(ci)).toThrow('the artifacts of the nights before are not known, so this night writes none that would hide them: GitHub is down')
  expect(takenFromArtifacts(ci, new Set())).toEqual(UNREAD)
})

it('Mf593f11b457ad70945ab0eeeac302b532a88aeae463847c71b2843bc4b7973df', () => {
  const ci = ciOf({ stored: [artifact(2), artifact(1)], closed: [pull(7)], reports: { 2: survivorsText(HEAD, [], []) } })
  expect(takenFromArtifacts(ci, new Set()).taken).toEqual([7])
})

it('M4176d806b8d411ebdc6827badb4caffd3b9f0e4739d08706df3e473dc40d55b2', () => {
  const ci: MergedMutations = { ...ciOf({}), closedPulls: () => REFUSED }
  expect(takenFromArtifacts(ci, new Set())).toEqual({ taken: [], left: [], lines: [] })
})

it('M0e9c823380e5c335d35f878d95d3e071c3b7e213ad0c8cb94f99a95d872338ec', () => {
  expect(readingStopsAt(FIRST_STORED, [artifact(1)])).toBe(false)
})

it('M78757239d474115848241ba7e04bc9ecc9a140fa3fffe5468008ec417c876fd7', () => {
  expect(readingStopsAt(FIRST_STORED, [artifact(2, OTHER_HEAD, LAST_STORED), artifact(1)])).toBe(false)
})

it('M9970b31a7c73b38e4452d7130f1b9e46741350ca76845c0bd42e713a34782bd3', () => {
  expect(readingStopsAt(A_DAY_BEFORE_THE_FIRST, [artifact(1)])).toBe(false)
})

it('Mc53853904bd826c0139d2b52a8a5fe5c296ad0223e1da1ba85f78327d5582e2a', () => {
  const ci: MergedMutations = { ...ciOf({ stored: [artifact(1)] }), closedPulls: () => REFUSED }
  expect(takenFromArtifacts(ci, new Set())).toEqual(UNREAD)
  expect(() => takenFromRange(ci, { from: 3, to: 9 }, NO_CHANGE)).toThrow('the pull requests of the range 3-9 are not known: GitHub is down')
})

it('Mb1df05e281afefc05f51bbf26845d3faaf840dc7411ad813bb0670976f397487', () => {
  expect(takenOutOfOrder()).toEqual([3, 9])
})

it('Mece812f232bb0327a8b8bbf01e673e435ff1f235e487036371e32f93119ed456', () => {
  expect(takenOutOfOrder()).toEqual([3, 9])
})

it('Md8047f90f1d3a07b08bb530e3de2b29fd1f959a69ec3815669a8c2c54f74c0e6', () => {
  const oneUnnamed = JSON.stringify({ contract: SURVIVORS_CONTRACT_BEFORE_UNCHECKED, head: HEAD, unchecked: 1, survivors: [] })
  expect(takenFromArtifacts(ciOf({ stored: [artifact(1)], closed: [pull(7)], reports: { 1: oneUnnamed } }), new Set())).toEqual({
    taken: [],
    left: [],
    lines: ['pull request #7 left 1 unchecked mutations that its artifact does not name: run this workflow by hand with the range 7-7'],
  })
})

it('M0ba8a414877b038dd32782856f0b403afd169590afd4d05eff855641097e2a5f', () => {
  const read = (args: readonly string[]): string => {
    if (args[0] === 'show')
      throw new Error('the merge deleted this file')
    return args.includes('--name-only') ? 'src/deleted.ts\0' : '@@ -1,2 +0,0 @@'
  }
  expect(takenFromRange(ciOf({ closed: [pull(7)] }), { from: 7, to: 7 }, { ...NO_CHANGE, read }).taken).toEqual([7])
})
