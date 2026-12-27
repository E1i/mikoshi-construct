import { existsSync, readFileSync } from 'node:fs'
import path from 'node:path'
import ts from 'typescript'
import { expect, it } from 'vitest'
import { repositoryRoot } from '../../../core/built-entry.js'

const REPO_ROOT = repositoryRoot(import.meta.dirname, '../../../..')
const BESIDE_THE_TEMPLATES = 'src/materialize/daemon-commands.ts'
const AMONG_THE_COMMANDS = 'src/commands/attach/daemon-commands.ts'
const SHIFT_SETTINGS = 'scripts/ports/shift-settings.ts'
const COMMANDS_DIRECTORY = 'src/commands/'

function importedPaths(file: string): string[] {
  const { importedFiles } = ts.preProcessFile(readFileSync(path.join(REPO_ROOT, file), 'utf8'))
  return importedFiles.map(({ fileName }) => fileName.startsWith('.') ? path.posix.join(path.posix.dirname(file), fileName) : fileName)
}

it('the daemon commands stand beside the templates, and the shift settings import no command', () => {
  const imported = importedPaths(SHIFT_SETTINGS)

  expect(existsSync(path.join(REPO_ROOT, BESIDE_THE_TEMPLATES))).toBe(true)
  expect(existsSync(path.join(REPO_ROOT, AMONG_THE_COMMANDS))).toBe(false)
  expect(imported).toContain(BESIDE_THE_TEMPLATES.replace(/\.ts$/, '.js'))
  expect(imported.filter(file => file.startsWith(COMMANDS_DIRECTORY))).toEqual([])
})
