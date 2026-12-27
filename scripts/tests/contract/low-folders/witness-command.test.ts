import { existsSync, readFileSync } from 'node:fs'
import path from 'node:path'
import ts from 'typescript'
import { expect, it } from 'vitest'
import { repositoryRoot } from '../../../core/built-entry.js'

const REPO_ROOT = repositoryRoot(import.meta.dirname, '../../../..')
const IN_THE_CARD = ['src/card/test-runner.ts', 'src/card/command-word.ts']
const IN_THE_COMMANDS = ['src/commands/test-runner.ts', 'src/commands/intake/command-word.ts']
const PORTS = ['scripts/ports/witnesses.ts', 'scripts/ports/isolation.ts']
const COMMANDS_FOLDER = 'src/commands/'

function stands(file: string): boolean {
  return existsSync(path.join(REPO_ROOT, file))
}

function importsOf(file: string): string[] {
  const { importedFiles } = ts.preProcessFile(readFileSync(path.join(REPO_ROOT, file), 'utf8'))
  return importedFiles
    .filter(({ fileName }) => fileName.startsWith('.'))
    .map(({ fileName }) => path.posix.join(path.posix.dirname(file), fileName))
}

it('the readers of a witness command stand in src/card, and the two ports import no command', () => {
  expect(IN_THE_CARD.filter(stands)).toEqual(IN_THE_CARD)
  expect(IN_THE_COMMANDS.filter(stands)).toEqual([])
  for (const port of PORTS) {
    expect(importsOf(port)).toContain('src/card/command-word.js')
    expect(importsOf(port).filter(file => file.startsWith(COMMANDS_FOLDER))).toEqual([])
  }
})
