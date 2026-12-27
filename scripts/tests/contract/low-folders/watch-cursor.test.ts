import { existsSync, readdirSync, readFileSync } from 'node:fs'
import path from 'node:path'
import ts from 'typescript'
import { expect, it } from 'vitest'
import { repositoryRoot } from '../../../core/built-entry.js'

const REPO_ROOT = repositoryRoot(import.meta.dirname, '../../../..')
const IN_THE_WINDOW = 'scripts/window/watch-cursor-repository.ts'
const IN_THE_CORE = 'scripts/core/repositories/watch-cursor-repository.ts'
const WINDOW_WATCH = 'scripts/window/watch.ts'
const SOURCE_FOLDERS = ['scripts', 'src', 'tests']
const SOURCE_FILE = /\.[cm]?[jt]sx?$/
const SOURCE_SUFFIX = /\.[cm]?[jt]s$/

function sourceFiles(folder: string): string[] {
  return readdirSync(path.join(REPO_ROOT, folder), { withFileTypes: true, recursive: true })
    .filter(entry => entry.isFile() && SOURCE_FILE.test(entry.name))
    .map(entry => path.relative(REPO_ROOT, path.join(entry.parentPath, entry.name)).split(path.sep).join('/'))
    .filter(file => !file.includes('node_modules/'))
}

function imports(file: string, target: string): boolean {
  const { importedFiles } = ts.preProcessFile(readFileSync(path.join(REPO_ROOT, file), 'utf8'))
  return importedFiles
    .filter(({ fileName }) => fileName.startsWith('.'))
    .some(({ fileName }) => path.posix.join(path.posix.dirname(file), fileName).replace(SOURCE_SUFFIX, '') === target.replace(SOURCE_SUFFIX, ''))
}

it('the watch cursor stands in the folder of the window, and nothing imports its old path', () => {
  const files = SOURCE_FOLDERS.flatMap(sourceFiles)

  expect(existsSync(path.join(REPO_ROOT, IN_THE_WINDOW))).toBe(true)
  expect(existsSync(path.join(REPO_ROOT, IN_THE_CORE))).toBe(false)
  expect(files.filter(file => imports(file, IN_THE_WINDOW))).toContain(WINDOW_WATCH)
  expect(files.filter(file => imports(file, IN_THE_CORE))).toEqual([])
})
