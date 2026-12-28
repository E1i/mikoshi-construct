import { readFileSync } from 'node:fs'
import path from 'node:path'
import ts from 'typescript'
import { describe, expect, it } from 'vitest'
import * as hook from '../../../../.claude/hooks/tab-window.mjs'

const REPO = path.resolve(import.meta.dirname, '../../../..')
const WORKTREE_HOME_PORT = 'scripts/ports/worktree-home.ts'
const PORTS = ['scripts/ports/serve-record.ts', 'scripts/ports/prepare-tree.ts', WORKTREE_HOME_PORT] as const
const UPPER_FOLDERS = ['src/commands/', '.claude/'] as const
const SHARED_WITH_THE_HOOK = ['WORKTREE_HOME_VARIABLE', 'DEFAULT_WORKTREE_HOME', 'worktreeHome'] as const

type WorktreeHomeFacts = Pick<typeof hook, typeof SHARED_WITH_THE_HOOK[number]>

function sourceOf(file: string): string {
  return readFileSync(path.join(REPO, file), 'utf8')
}

function importsOf(file: string): string[] {
  return ts.preProcessFile(sourceOf(file), true, true).importedFiles.map(({ fileName }) => fileName.startsWith('.') ? path.posix.join(path.posix.dirname(file), fileName) : fileName)
}

function declaredNames(statement: ts.Statement): string[] {
  if (ts.isFunctionDeclaration(statement))
    return statement.name === undefined ? [] : [statement.name.text]
  if (ts.isVariableStatement(statement))
    return statement.declarationList.declarations.map(({ name }) => name.getText())
  return []
}

function importsNode(statement: ts.Statement): boolean {
  return ts.isImportDeclaration(statement) && ts.isStringLiteral(statement.moduleSpecifier) && statement.moduleSpecifier.text.startsWith('node:')
}

async function factsDefinedIn(file: string): Promise<WorktreeHomeFacts> {
  const shared: readonly string[] = SHARED_WITH_THE_HOOK
  const { statements } = ts.createSourceFile(file, sourceOf(file), ts.ScriptTarget.ESNext, true)
  const definitions = statements.filter(statement => declaredNames(statement).some(name => shared.includes(name)))
  expect(definitions.flatMap(declaredNames).sort(), `${file} defines them itself`).toEqual([...shared].sort())
  const text = [...statements.filter(importsNode), ...definitions].map(statement => statement.getText()).join('\n')
  const { outputText } = ts.transpileModule(text, { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ESNext } })
  return await import(`data:text/javascript,${encodeURIComponent(outputText)}`) as WorktreeHomeFacts
}

describe('three ports read their own facts', () => {
  it('the three ports import no command and no hook', () => {
    for (const file of PORTS) {
      const imports = importsOf(file)
      expect(imports.length, file).toBeGreaterThan(0)
      expect(imports.filter(target => UPPER_FOLDERS.some(folder => target.startsWith(folder))), file).toEqual([])
    }
  })

  it('the worktree home of the port is the worktree home of the hook', async () => {
    const port = await factsDefinedIn(WORKTREE_HOME_PORT)
    expect(port.WORKTREE_HOME_VARIABLE).toBe(hook.WORKTREE_HOME_VARIABLE)
    expect(port.DEFAULT_WORKTREE_HOME).toBe(hook.DEFAULT_WORKTREE_HOME)
    const answers = [
      [{}, hook.DEFAULT_WORKTREE_HOME],
      [{ [hook.WORKTREE_HOME_VARIABLE]: '' }, hook.DEFAULT_WORKTREE_HOME],
      [{ [hook.WORKTREE_HOME_VARIABLE]: '/set/trees' }, '/set/trees'],
    ] as const
    for (const [env, home] of answers) {
      expect(port.worktreeHome(env)).toBe(home)
      expect(hook.worktreeHome(env)).toBe(home)
    }
  })
})
