import { spawnSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { ESLint } from 'eslint'
import { afterAll, describe, expect, it } from 'vitest'
import { listTemplateFiles, render } from '../src/materialize/templates.js'

const REPO_ROOT = path.resolve(import.meta.dirname, '..')

const TOOL_OUTPUT_FOLDERS = ['.playwright-cli', 'playwright-report', 'test-results', 'coverage', '.pnpm-store']

const PLACES_A_TOOL_RUNS_IN = ['', 'apps/web/']
const WRITTEN_BY_A_TOOL = TOOL_OUTPUT_FOLDERS.flatMap(folder => PLACES_A_TOOL_RUNS_IN.map(place => `${place}${folder}/output.js`))
const WRITTEN_BY_THE_PROJECT = PLACES_A_TOOL_RUNS_IN.map(place => `${place}src/index.js`)

const ALL_TEMPLATES = '.'
const VARS = {
  scope: '@tool-output',
  contractTypesOutput: 'src/contracts/openapi.ts',
  workspacePackages: '[]',
  allowedWorkspaceImports: '{}',
  webPackages: '',
}

const consumers: string[] = []

function shipped(basename: string): { name: string, content: string }[] {
  return listTemplateFiles(ALL_TEMPLATES)
    .filter(file => path.posix.basename(file.target) === basename)
    .map((file) => {
      const content = readFileSync(file.source, 'utf8')
      return { name: path.relative(REPO_ROOT, file.source), content: file.rendered ? render(content, VARS) : content }
    })
}

function consumerWith(basename: string, content: string): string {
  const dir = mkdtempSync(path.join(tmpdir(), 'construct-tool-output-'))
  consumers.push(dir)
  writeFileSync(path.join(dir, basename), content)
  return dir
}

function git(dir: string, ...args: string[]): { status: number | null, stdout: string } {
  return spawnSync('git', ['-C', dir, '-c', 'core.excludesFile=/dev/null', ...args], { encoding: 'utf8' })
}

function ignoredByGitignore(content: string, files: string[]): string[] {
  const dir = consumerWith('.gitignore', content)
  expect(git(dir, 'init', '--quiet').status).toBe(0)
  return git(dir, 'check-ignore', '--no-index', ...files).stdout.split('\n').filter(line => line !== '')
}

async function ignoredByEslintConfig(content: string, files: string[]): Promise<string[]> {
  const dir = consumerWith('eslint.config.mjs', content)
  symlinkSync(path.join(REPO_ROOT, 'node_modules'), path.join(dir, 'node_modules'))
  const eslint = new ESLint({ cwd: dir })
  const ignored: string[] = []
  for (const file of files) {
    if (await eslint.isPathIgnored(path.join(dir, file)))
      ignored.push(file)
  }
  return ignored
}

afterAll(() => {
  for (const dir of consumers)
    rmSync(dir, { recursive: true, force: true })
})

describe('what a shipped tool writes into a consumer tree stays out of git and lint', () => {
  it('the shipped gitignore ignores every folder a shipped tool writes', () => {
    const gitignores = shipped('.gitignore')
    expect(gitignores).not.toEqual([])

    for (const { name, content } of gitignores)
      expect(ignoredByGitignore(content, [...WRITTEN_BY_A_TOOL, ...WRITTEN_BY_THE_PROJECT]), name).toEqual(WRITTEN_BY_A_TOOL)
  })

  it('every shipped eslint config ignores every folder a shipped tool writes', async () => {
    const configs = shipped('eslint.config.mjs')
    expect(configs).not.toEqual([])

    for (const { name, content } of configs)
      expect(await ignoredByEslintConfig(content, [...WRITTEN_BY_A_TOOL, ...WRITTEN_BY_THE_PROJECT]), name).toEqual(WRITTEN_BY_A_TOOL)
  }, 60_000)
})
