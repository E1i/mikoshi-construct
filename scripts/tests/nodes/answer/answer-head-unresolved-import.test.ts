import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { unresolvedImportQuestion } from '../../../nodes/answer/duties/imports-resolve.js'

const roots: string[] = []

afterEach(() => {
  for (const root of roots.splice(0))
    rmSync(root, { recursive: true, force: true })
})

function treeOf(files: Record<string, string>): string {
  const root = mkdtempSync(path.join(tmpdir(), 'answer-head-import-'))
  roots.push(root)
  for (const [file, body] of Object.entries(files)) {
    mkdirSync(path.dirname(path.join(root, file)), { recursive: true })
    writeFileSync(path.join(root, file), body)
  }
  return root
}

describe('answer head imports resolve before the push', () => {
  it('an answer whose changed file imports a missing module is not pushed', () => {
    const changed = 'scripts/tests/bus/card-state-one-reader.test.ts'
    const tree = treeOf({ [changed]: `import { queued } from '../../nodes/launch/queued-policy.js'\n` })
    const question = unresolvedImportQuestion(tree, [changed])
    expect(question).not.toBeNull()
    expect(question).toContain('scripts/nodes/launch/queued-policy.js')
    expect(question).toContain(changed)
  })

  it('a side-effect import of a missing module is named too', () => {
    const tree = treeOf({ 'a/changed.ts': `import './gone.js'\n` })
    expect(unresolvedImportQuestion(tree, ['a/changed.ts'])).toContain('a/gone.js')
  })

  it('a changed file whose imports resolve to their TypeScript twins passes', () => {
    const tree = treeOf({
      'a/changed.ts': `import './side.js'\nimport { present } from './present.js'\nexport type { Shape } from '../b/shape.js'\n`,
      'a/side.ts': 'export {}\n',
      'a/present.ts': 'export const present = 1\n',
      'b/shape.ts': 'export interface Shape { x: number }\n',
    })
    expect(unresolvedImportQuestion(tree, ['a/changed.ts'])).toBeNull()
  })

  it('an extensionless import resolves to a file or a directory index', () => {
    const tree = treeOf({
      'a/changed.ts': `import { one } from './one'\nimport { two } from './two'\n`,
      'a/one.ts': 'export const one = 1\n',
      'a/two/index.ts': 'export const two = 2\n',
    })
    expect(unresolvedImportQuestion(tree, ['a/changed.ts'])).toBeNull()
  })

  it('an import written inside a template literal or a comment is not read', () => {
    const tree = treeOf({
      'a/changed.ts': 'const sample = `\nimport { gone } from \'./gone.js\'\n`\n// import { also } from \'./also.js\'\nexport { sample }\n',
    })
    expect(unresolvedImportQuestion(tree, ['a/changed.ts'])).toBeNull()
  })

  it('an import written inside a single-quoted string is not read', () => {
    const tree = treeOf({
      'a/changed.ts': 'const sample = \'import { x } from "./gone.js"\'\nconst other = "import \'./also.js\'"\nexport { other, sample }\n',
    })
    expect(unresolvedImportQuestion(tree, ['a/changed.ts'])).toBeNull()
  })

  it('a nested template literal does not desynchronise the reading of the imports after it', () => {
    const tree = treeOf({
      'a/changed.ts': `const x = 1\nconst sample = \`outer \${\`import { y } from './fixture.js'\`} tail \${x}\`\nconst quote = /['"\`]/\nimport { real } from './real-gone.js'\nexport { quote, real, sample }\n`,
    })
    const question = unresolvedImportQuestion(tree, ['a/changed.ts'])
    expect(question).toContain('a/real-gone.js')
    expect(question).not.toContain('fixture.js')
  })

  const realImport = 'import { real } from \'./real-gone.js\''
  const fixtureLine = 'const after = `import \'./fixture.js\'`'

  const readingStaysInStep = [
    {
      name: 'an escaped quote inside a string',
      lines: ['const said = \'it\\\'s import { y } from "./fixture.js"\''],
    },
    {
      name: 'an escaped backtick inside a template',
      lines: ['const tick = `a \\` import \'./fixture.js\' \\` end`'],
    },
    {
      name: 'a regex literal holding a backtick after punctuation',
      lines: ['const quote = /`/', fixtureLine],
    },
    {
      name: 'a regex literal holding quotes after a keyword',
      lines: ['function quoted(x: string) {', '  return /`\'/.test(x)', '}', fixtureLine],
    },
    {
      name: 'a placeholder followed by more template text holding an import-like line',
      lines: ['const x = 1', `const shown = \`head \${x} tail`, 'import { y } from \'./fixture.js\'', '`'],
    },
  ]

  for (const { name, lines } of readingStaysInStep) {
    it(`${name} does not desynchronise the reading of the imports after it`, () => {
      const tree = treeOf({ 'a/changed.ts': `${[...lines, realImport, 'export { real }'].join('\n')}\n` })
      const question = unresolvedImportQuestion(tree, ['a/changed.ts'])
      expect(question).toContain('a/real-gone.js')
      expect(question).not.toContain('fixture.js')
    })
  }

  it('an extensionless import of a directory without an index file is named', () => {
    const tree = treeOf({
      'a/changed.ts': `import { bare } from './bare'\n`,
      'a/bare/readme.md': 'no index here\n',
    })
    expect(unresolvedImportQuestion(tree, ['a/changed.ts'])).toContain('a/bare')
  })

  it('a template file is not judged, since its imports resolve only in the project init composes', () => {
    const tree = treeOf({ 'templates/stacks/x/app/src/app.ts': `import { config } from './config.js'\n` })
    expect(unresolvedImportQuestion(tree, ['templates/stacks/x/app/src/app.ts'])).toBeNull()
  })

  it('a deleted changed file and a non-code file are skipped', () => {
    const tree = treeOf({ 'a/notes.md': `import { x } from './missing.js'\n` })
    expect(unresolvedImportQuestion(tree, ['a/deleted.ts', 'a/notes.md'])).toBeNull()
  })
})
