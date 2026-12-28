import type { Graph } from '../../ci/layers.js'
import type { SessionCard, SessionLists } from '../../ci/prepush.js'
import { readdirSync, readFileSync } from 'node:fs'
import path from 'node:path'
import ts from 'typescript'
import { expect, it } from 'vitest'
import { judgesMet, NO_BASE, repositoryTests, SEAL_TESTS } from '../../ci/layers.js'
import { GATE_WIDTHS, gateSelection } from '../../ci/prepush.js'
import { repositoryRoot } from '../../core/layout/built-entry.js'

const REPO_ROOT = repositoryRoot(import.meta.dirname, '../../..')
const SELF = 'scripts/tests/contract/low-folders-import-nothing-above.test.ts'
const JUDGED_FOLDERS = ['scripts/core', 'scripts/policy', 'scripts/ports']
const LOW_FOLDERS = [...JUDGED_FOLDERS, 'src/card', 'src/materialize', 'src/presets', 'src/ui']
const LOW_FILES = ['src/manifest.ts', 'src/client-record.ts', 'src/ci-state.ts']
const CODE_FILE = /\.[cm]?[jt]sx?$/
const JS_SUFFIX = /\.js$/
const CROWD_FOLDER = 'scripts/tests/crowd/'
const PLANTED = 'scripts/ports/planted.ts'

function textOf(file: string): string {
  return readFileSync(path.join(REPO_ROOT, file), 'utf8')
}

function filesOf(folder: string): string[] {
  return readdirSync(path.join(REPO_ROOT, folder), { recursive: true, encoding: 'utf8' })
    .map(file => `${folder}/${file.split(path.sep).join('/')}`)
    .filter(file => CODE_FILE.test(file))
    .sort()
}

function specifierOf(node: ts.Node): ts.Node | undefined {
  if (ts.isImportDeclaration(node) || ts.isExportDeclaration(node))
    return node.moduleSpecifier
  if (ts.isImportTypeNode(node))
    return ts.isLiteralTypeNode(node.argument) ? node.argument.literal : undefined
  if (ts.isExternalModuleReference(node))
    return node.expression
  return ts.isCallExpression(node) && node.expression.kind === ts.SyntaxKind.ImportKeyword ? node.arguments[0] : undefined
}

function isLow(target: string): boolean {
  return LOW_FILES.includes(target) || LOW_FOLDERS.some(folder => target.startsWith(`${folder}/`))
}

function importsAbove(file: string, text: string): string[] {
  const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true)
  const found: string[] = []
  const visit = (node: ts.Node): void => {
    const specifier = specifierOf(node)
    if (specifier !== undefined && ts.isStringLiteralLike(specifier) && specifier.text.startsWith('.')) {
      const target = path.posix.join(path.posix.dirname(file), specifier.text).replace(JS_SUFFIX, '.ts')
      if (!isLow(target))
        found.push(`${file}:${source.getLineAndCharacterOfPosition(specifier.getStart(source)).line + 1}: ${target}`)
    }
    ts.forEachChild(node, visit)
  }
  visit(source)
  return found
}

it('no file of core, policy or ports imports a folder that stands above it', () => {
  const files = JUDGED_FOLDERS.flatMap(filesOf)

  expect(files).toEqual(expect.arrayContaining(['scripts/core/repositories/session-beat-repository.ts', 'scripts/policy/round-limit-decision.ts', 'scripts/ports/client/claude/transcript.ts', 'scripts/ports/netwatch.ts']))
  expect(files.flatMap(file => importsAbove(file, textOf(file)))).toEqual([])
})

it('a planted import, type import, re-export and import() of a higher folder are each found, and an import of a low folder is not', () => {
  const upward = [
    `import { beat } from '../supervisor/heartbeat.js'`,
    `import type { Beat } from '../supervisor/heartbeat.js'`,
    `export { beat } from '../supervisor/heartbeat.js'`,
    `export * from '../intake/intake.js'`,
    `const loaded = await import('../window/watch.js')`,
    `type Loaded = typeof import('../window/watch.js')`,
    `import '../cli/slot.js'`,
    `import legacy = require('../ladder/launch.js')`,
    `import {`,
    `  hook,`,
    `} from '../../.claude/hooks/tab-window.mjs'`,
    `import { run } from '../../src/commands/init.js'`,
    `import { beside } from '../../src/manifest-other.js'`,
    `import { near } from '../policy-other/near.js'`,
    'const template = await import(`../nodes/node-rows.js`)',
  ].join('\n')
  const lawful = [
    `import { a } from './github.js'`,
    `import type { B } from '../core/events/events.js'`,
    `export { c } from '../policy/shards.js'`,
    `const d = await import('../../src/card/grammar.js')`,
    `import { e } from '../../src/materialize/daemon-commands.js'`,
    `import { f } from '../../src/presets/index.js'`,
    `import { g } from '../../src/ui/theme.js'`,
    `import { h } from '../../src/manifest.js'`,
    `import { i } from '../../src/client-record.js'`,
    `import { j } from '../../src/ci-state.js'`,
    `import process from 'node:process'`,
    `import ts from 'typescript'`,
    `const text = "import { beat } from '../supervisor/heartbeat.js'"`,
  ].join('\n')

  expect(importsAbove(PLANTED, upward)).toEqual([
    `${PLANTED}:1: scripts/supervisor/heartbeat.ts`,
    `${PLANTED}:2: scripts/supervisor/heartbeat.ts`,
    `${PLANTED}:3: scripts/supervisor/heartbeat.ts`,
    `${PLANTED}:4: scripts/intake/intake.ts`,
    `${PLANTED}:5: scripts/window/watch.ts`,
    `${PLANTED}:6: scripts/window/watch.ts`,
    `${PLANTED}:7: scripts/cli/slot.ts`,
    `${PLANTED}:8: scripts/ladder/launch.ts`,
    `${PLANTED}:11: .claude/hooks/tab-window.mjs`,
    `${PLANTED}:12: src/commands/init.ts`,
    `${PLANTED}:13: src/manifest-other.ts`,
    `${PLANTED}:14: scripts/policy-other/near.ts`,
    `${PLANTED}:15: scripts/nodes/node-rows.ts`,
  ])
  expect(importsAbove(PLANTED, lawful)).toEqual([])
})

it('the gate holds this test as a seal', () => {
  const crowd = Array.from({ length: 20 }, (_, index) => `${CROWD_FOLDER}crowd-${index}.test.ts`)
  const textOfGraph = (file: string): string => file.startsWith(CROWD_FOLDER) ? '' : textOf(file)
  const lists: SessionLists = { failing: [], slow: [SELF], weights: () => ({ [SELF]: 200, ...Object.fromEntries(crowd.map(test => [test, 100])) }) }

  expect(SEAL_TESTS).not.toContain(SELF)
  for (const changed of ['scripts/ports/netwatch.ts', 'scripts/core/events/events.ts', 'scripts/policy/round-limit-decision.ts']) {
    const graph: Graph = new Map([SELF, changed, ...crowd].map((file): [string, string[]] => [file, []]))
    expect(judgesMet(repositoryTests(graph, textOfGraph), [changed]), changed).toEqual([SELF])
    for (const size of ['XS', 'S', 'M', 'L']) {
      const card: SessionCard = { reading: { layers: [], paths: [], tests: crowd }, witnesses: [], touches: [], size }
      for (const width of GATE_WIDTHS)
        expect(gateSelection([changed], graph, card, textOfGraph, undefined, lists, NO_BASE, width).run.tests, `${changed} ${width} ${size}`).toContain(SELF)
      expect(gateSelection([changed], graph, card, textOfGraph, undefined, lists, NO_BASE, 'tier').skipped?.budget?.trimmed.length, `${changed} ${size}`).toBeGreaterThan(0)
    }
  }
})
