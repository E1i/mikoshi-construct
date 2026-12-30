/* eslint-disable test/prefer-lowercase-title -- card #3594 asks each title to be the id of its mutation */
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import process from 'node:process'
import ts from 'typescript'
import { expect, it, onTestFinished, vi } from 'vitest'
import { judgeParts, minutesSince, writeReport } from '../../ci/mutants/ci-run.js'
import { importGraph, resolvedInProject } from '../../ci/mutants/import-graph.js'
import { thisRepository } from '../../ci/mutants/project.js'
import { SURVIVORS_FILE } from '../../ci/mutants/survivors.js'
import { InMemoryGit } from '../../ports/git.js'

const CI_RUN = path.resolve(import.meta.dirname, '../../ci/mutants/ci-run.ts')
const HEAD = 'b'.repeat(40)
const NOT_CODE = 'docs/cli.md'
const FIVE_HOURS_MS = 18_000_000
const TEN_HOURS_MS = 36_000_000
const INSTALLED_TOOL = {
  'node_modules/tool/package.json': '{ "name": "tool", "main": "./index.js" }',
  'node_modules/tool/index.js': '',
}

function treeWith(files: Readonly<Record<string, string>> = {}): string {
  const root = realpathSync(mkdtempSync(path.join(tmpdir(), 'quality-3594-')))
  onTestFinished(() => rmSync(root, { recursive: true, force: true }))
  for (const [file, text] of Object.entries(files)) {
    mkdirSync(path.dirname(path.join(root, file)), { recursive: true })
    writeFileSync(path.join(root, file), text)
  }
  return root
}

async function startedAsAScript(...args: string[]): Promise<void> {
  const git = new InMemoryGit(call => call.args[0] === 'rev-parse' ? `${HEAD}\n` : `${NOT_CODE}\0`)
  const { argv } = process
  const log = vi.spyOn(console, 'log').mockImplementation(() => {})
  vi.resetModules()
  vi.doMock('../../ports/git.js', async original => ({ ...await original<typeof import('../../ports/git.js')>(), processGit: git }))
  process.argv = [argv[0]!, CI_RUN, ...args]
  try {
    await import('../../ci/mutants/ci-run.js')
  }
  finally {
    process.argv = argv
    vi.doUnmock('../../ports/git.js')
    vi.resetModules()
    log.mockRestore()
  }
}

async function headReportedByTheScript(): Promise<unknown> {
  const directory = treeWith()
  await startedAsAScript(directory)
  const report = path.join(directory, SURVIVORS_FILE)
  return existsSync(report) ? (JSON.parse(readFileSync(report, 'utf8')) as { head: unknown }).head : 'no report'
}

it('M825b969e621c0e9db0e6844e613d8a9c3f637fe2fb7c933aea5ebc0043f3d22a', async () => {
  const root = treeWith({ 'a.ts': 'the first text' })
  const project = { ...thisRepository(), root, graph: async () => new Map<string, string[]>(), weights: () => ({}) }
  const { read } = await judgeParts({ project, read: () => '', log: () => {}, out: '' }, 0)
  expect(read('a.ts')).toBe('the first text')
  writeFileSync(path.join(root, 'a.ts'), 'a later text')
  expect(read('a.ts')).toBe('the first text')
})

it('Mca249fb77a62fc03e3c0ce4147a50412a591f7754fb73f70318d422b4ab2f784', () => {
  const now = vi.spyOn(Date, 'now').mockReturnValue(TEN_HOURS_MS)
  onTestFinished(() => now.mockRestore())
  expect(minutesSince(FIVE_HOURS_MS)).toBe('300.0')
})

it('M63f153d48501e8a4f64c14b797608ecc91d7a093a6d960641bb7a5236d0c76aa', () => {
  const out = path.join(treeWith(), 'no', 'such', 'folder', SURVIVORS_FILE)
  writeReport(out, 'a report')
  expect(readFileSync(out, 'utf8')).toBe('a report')
})

it('M3bd771105fd156b8d67b4e716e319aac556034b60d5ee9cf48a6b23b630dbfea', async () => {
  expect(await headReportedByTheScript()).toBe(HEAD)
})

it('Mc72183c796a64d2602150825270f015de82a19fe506cc3c168b5c89509bc77cd', async () => {
  expect(await headReportedByTheScript()).toBe(HEAD)
})

it('Ma02eef42e8daf4e3d4506738f783072b3a5a01f03e284d34c62e238b6505c11c', async () => {
  expect(await headReportedByTheScript()).toBe(HEAD)
})

it('M58b8de8109e3415bec604a29164fed8725b162eb8247aa6dff101109032dc095', async () => {
  expect(await headReportedByTheScript()).toBe(HEAD)
})

it('M84828ab36e26daa838146f8dea9b9dca2339936548c2abbc2881e5c2fa78f901', async () => {
  expect(await headReportedByTheScript()).toBe(HEAD)
})

it('M922e07214f5b28ecbe1459abcf7a85ea647aa8f894cdeff9c49533b05a367fee', async () => {
  await expect(startedAsAScript()).rejects.toThrow('name the directory the survivors are written to')
})

it('M7a84f573a4fefa4677579daf7868d561e55bf7eaa72cb2ef601082289557c209', async () => {
  expect(await headReportedByTheScript()).toBe(HEAD)
})

it('M7fa2113869b8e61d379905d55b58025974e9b16e13d5ee4dfc065ea6577f4ab1', () => {
  const root = treeWith({ ...INSTALLED_TOOL, 'packages/a/package.json': '{}' })
  expect(resolvedInProject(path.join(root, 'packages', 'a'), 'tool')).toBe(path.join(root, 'node_modules/tool/index.js'))
})

it('M4f03cff7effaee1ac48c08e78fb13a1e84902ea8ed473d97cebf7d151319ef22', () => {
  const root = treeWith(INSTALLED_TOOL)
  expect(() => resolvedInProject(root, 'tool/gone')).toThrow(new Error(`the tool of ${root} gives no tool/gone: Cannot find module 'tool/gone'`))
})

it('M0d94dd6c41603369db83ed9760248c84db49fe65b9f0ce18ec1eb885f3254854', () => {
  const root = treeWith({ 'a.js': 'const b = require("./b.js")\n', 'b.js': 'module.exports = 1\n' })
  expect(importGraph(ts, root, ['a.js', 'b.js']).get('a.js')).toEqual(['b.js'])
})

it('M3a00caa6516f7c1856f6ba6d2139f4028806902ef7238a5e1a47dc4db6f5322b', () => {
  const outside = treeWith({
    'tsconfig.json': '{ "compilerOptions": { "paths": { "@/*": ["./project/*"] } } }',
    'project/a.ts': 'import "@/b"\nimport "./c"\n',
    'project/b.ts': 'export {}\n',
    'project/c.ts': 'export {}\n',
  })
  expect(importGraph(ts, path.join(outside, 'project'), ['a.ts', 'b.ts', 'c.ts']).get('a.ts')).toEqual(['c.ts'])
})

it('M36be588e05dd604c13056de4e8cdb9eea690f19788deeea75056761ae7ce24f5', () => {
  const root = treeWith({ 'tsconfig.json': '{}', 'a.ts': 'import "./b"\n', 'b.ts': 'export {}\n' })
  const createModuleResolutionCache = vi.fn(ts.createModuleResolutionCache)
  importGraph({ ...ts, createModuleResolutionCache }, root, ['a.ts', 'b.ts'])
  expect(createModuleResolutionCache).toHaveBeenCalledTimes(1)
})
