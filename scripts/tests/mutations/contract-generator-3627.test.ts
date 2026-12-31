/* eslint-disable test/prefer-lowercase-title -- card #3627 asks each title to be the id of its mutation */
import type { EddiesSummary } from '../../../src/commands/cost/eddies.js'
import type { FileReading, HomeFile } from '../../contract/factory/files.js'
import type { ProgramAnswer, ProgramCall } from '../../ports/child-process.js'
import { execFileSync } from 'node:child_process'
import { cpSync, existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import ts from 'typescript'
import { expect, it, onTestFinished, vi } from 'vitest'
import { readEddies } from '../../../src/commands/cost/eddies.js'
import { fixtureSurface } from '../../../tests/contract/surface-fixture.js'
import { bump, tagObserver, UNCHECKED_EXIT } from '../../contract/bump.js'
import { CONCEPT_FILE_LIMIT, conceptFiles, renderFactoryIndex } from '../../contract/factory/by-concept.js'
import { readingOf } from '../../contract/factory/files.js'
import { ScanMemory } from '../../contract/factory/scan-memory.js'
import { tagCli, tagJsonKeys } from '../../contract/json-samples.js'
import { adapterSuiteOf, BUS_ADAPTER_SUITE, GATE_BUS_KEY, gateGrowthCause, ratchetBreaks } from '../../contract/ratchet.js'
import { generateSurface, tagSurfaceReading } from '../../contract/surface.js'
import { GENERATED_FILES } from '../../core/layout/generated-files.js'
import { InMemoryPrograms } from '../../ports/child-process.js'

vi.mock('node:child_process', async (importOriginal) => {
  const real = await importOriginal<typeof import('node:child_process')>()
  return {
    ...real,
    spawnSync: () => {
      throw new Error('a program was started past the port in memory')
    },
  }
})

const TREE = '/tag-tree'
const PRESET = 'node-library'
const FORMATS = { manifestVersion: 6, modelVersion: 5, recordVersion: 4 }
const TAG = 'v1.0.0'
const OWNER = { kind: 'owner' } as const

function temporaryDirectory(): string {
  const directory = mkdtempSync(path.join(tmpdir(), 'contract-generator-3627-'))
  onTestFinished(() => rmSync(directory, { recursive: true, force: true }))
  return directory
}

function put(root: string, file: string, text: string): void {
  mkdirSync(path.dirname(path.join(root, file)), { recursive: true })
  writeFileSync(path.join(root, file), text)
}

function git(root: string, ...args: string[]): void {
  execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', '-c', 'commit.gpgsign=false', '-c', 'tag.gpgsign=false', ...args], { cwd: root, stdio: 'ignore' })
}

function commitAll(root: string): void {
  git(root, 'add', '-A')
  git(root, 'commit', '-q', '-m', 'a commit')
}

function silencedErrors(): string[] {
  const lines: string[] = []
  const error = vi.spyOn(console, 'error').mockImplementation(line => void lines.push(String(line)))
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
  onTestFinished(() => {
    error.mockRestore()
    warn.mockRestore()
  })
  return lines
}

function directoryOf({ args }: ProgramCall): string {
  return args[args.indexOf('--dir') + 1]!
}

function materializingCli(call: ProgramCall): ProgramAnswer {
  const { program, args } = call
  if (program === 'cp') {
    cpSync(args[1]!, args[2]!, { recursive: true })
    return {}
  }
  if (args.includes('--eval'))
    return { output: JSON.stringify([PRESET]) }
  const directory = directoryOf(call)
  if (args.includes('init') && !directory.includes('construct-json-')) {
    put(directory, 'construct.json', JSON.stringify({ manifestVersion: FORMATS.manifestVersion }))
    put(directory, 'construct.model.json', JSON.stringify({ modelVersion: FORMATS.modelVersion }))
    return {}
  }
  if (args.includes('attach') && !directory.includes('construct-json-')) {
    put(directory, '.construct/attach.json', JSON.stringify({ recordVersion: FORMATS.recordVersion }))
    return {}
  }
  return { exitCode: 1 }
}

function eddiesOfTheRecordedRun(): EddiesSummary[] {
  const seen: EddiesSummary[] = []
  tagJsonKeys(tagCli(TREE), new InMemoryPrograms((call) => {
    if (call.args.includes('cost') && existsSync(path.join(directoryOf(call), '.construct/turns.jsonl')))
      seen.push(readEddies(directoryOf(call)))
    return { output: '{}' }
  }))
  return seen
}

function readingIn(entry: HomeFile, sources: Readonly<Record<string, string>>): FileReading {
  const files = Object.entries(sources).map(([file, text]) => ({ file, source: ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true) }))
  return readingOf(entry, files, new ScanMemory())
}

it('Mdad6ed9d6da27f32e83080715f5ae4aaf346c5926450eba6b41c9c8dac7fbc25', () => {
  const root = temporaryDirectory()
  git(root, 'init', '-q', '-b', 'main')
  put(root, 'a.txt', 'a')
  commitAll(root)
  git(root, 'tag', TAG)
  git(root, 'checkout', '-q', '--orphan', 'apart')
  put(root, 'a.txt', 'apart')
  commitAll(root)
  const errors = silencedErrors()
  expect(bump([], root)).toBe(UNCHECKED_EXIT)
  expect(errors).toEqual(['the tree reaches no release tag'])
})

it('M4d8ea0d2695a297c10a2c0577715a3e2f606c3ce6f7e612738c9c5b21febe64f', () => {
  expect(tagObserver(new InMemoryPrograms(materializingCli)).observe(TREE).formats).toEqual(FORMATS)
})

it('M0a5854dd45a452e1ab3e092bc4dbe35f6b41e28a842bfc593bd1df228afdf2a4', () => {
  const root = temporaryDirectory()
  git(root, 'init', '-q', '-b', 'main')
  put(root, 'package.json', JSON.stringify({ version: '1.0.0' }))
  put(root, '.changeset/README.md', 'changesets')
  put(root, GENERATED_FILES.surface.path, JSON.stringify(fixtureSurface()))
  commitAll(root)
  git(root, 'tag', TAG)
  const errors = silencedErrors()
  put(root, GENERATED_FILES.factory.path, renderFactoryIndex({}))
  expect(bump(['--recorded-base'], root)).toBe(0)
  put(root, GENERATED_FILES.factory.path, '{}\n')
  expect(bump(['--recorded-base'], root)).toBe(1)
  expect(errors).toEqual([expect.stringContaining(`red ${GENERATED_FILES.factory.path} is not the index of the files`)])
})

it('M85d8693a04957ceeaee9c6b537c38d498b4e5aafeea285d108790128338cefa3', () => {
  const large = 'x'.repeat(CONCEPT_FILE_LIMIT)
  expect(Object.keys(conceptFiles({ words: { alpha: { text: large }, beta: { text: 'short' } } }))).toEqual(['words~a.jsonl', 'words~b.jsonl'])
})

it('M363043ae533f249d67c15999527291e9b3e2de7a46e005f93549ce175201a471', () => {
  const files = conceptFiles({ 'dotted.name': { held: 1 } })
  expect(Object.keys(files)).toEqual(['index.json'])
  expect(JSON.parse(files['index.json']!)).toEqual({ 'dotted.name': { held: 1 } })
})

it('M6cee6608a1cbce73a8f0539830c8c32f7b9f2a2f848d11aa71aca2e24dfaf271', () => {
  const entry = { path: '~/.construct/bus.db#tasks', names: ['bus.db'], source: OWNER }
  expect(readingIn(entry, {
    'src/reader.ts': 'export const READ = \'SELECT id FROM tasks\'\n',
    'src/stranger.ts': 'export const GREETING = \'hello\'\n',
  })).toEqual({ namedIn: ['src/reader.ts'], definedIn: ['src/reader.ts'], writers: [] })
})

it('M0bc633ed252eafac92668cf3911036394d5cf4f122e03d2d5e52bf0ba0faefa6', () => {
  const entry = { path: '.construct/ledger.jsonl', names: ['.construct/ledger.jsonl'], source: OWNER }
  expect(readingIn(entry, {
    'src/places.ts': 'export const PLACE = \'.construct/ledger.jsonl\'\n',
    'src/writer.ts': 'import { PLACE } from \'./places.js\'\nappendFileSync(PLACE, \'\')\n',
  })).toEqual({ namedIn: ['src/places.ts', 'src/writer.ts'], definedIn: ['src/places.ts'], writers: ['src/writer.ts'] })
})

it('Mbf256c1cc386d7a6fdfc243bd3a5676a916d601916d67bba52c98b128f5d4b01', () => {
  const seen = eddiesOfTheRecordedRun()
  expect(seen).not.toEqual([])
  for (const eddies of seen)
    expect(eddies).toMatchObject({ sessions: [{ session: 's-1', spent: 1, limit: 1 }], malformed: [{ line: 2, reason: 'not a JSON object' }] })
})

it('M595a2f301b6ac4020d67eebd0dedc8f0185c83732e08f930d38c0480a6d723a1', () => {
  const seen = eddiesOfTheRecordedRun()
  expect(seen).not.toEqual([])
  for (const eddies of seen)
    expect(eddies).toMatchObject({ measured: { transcripts: 1, tokens: { input: 1, cacheWrite: 1, cacheRead: 1 } }, unreadStates: 0 })
})

it('M922b01749d6166b0ffa6d66834869b4e27a06d46901720070197c545ab6a6b1f', () => {
  const root = temporaryDirectory()
  put(root, BUS_ADAPTER_SUITE, JSON.stringify(['tests/a.test.ts', 1]))
  expect(() => adapterSuiteOf(root)).toThrow(`${BUS_ADAPTER_SUITE} is not a list of test file paths`)
})

it('M960b27f83f5faa0bb778229b772cd72263745f9534ca5e420c4f03c48ae89c37', () => {
  expect(gateGrowthCause(['tests/a.test.ts', 'tests/b.test.ts'])).toContain('the test files tests/a.test.ts, tests/b.test.ts reach the bus core')
  expect(gateGrowthCause(['tests/a.test.ts'])).toContain('the test file tests/a.test.ts reaches the bus core')
})

it('M62ba432dac6029ca3d403f8f10bb1841f6ce314099fd82644e29a347298dc1c5', () => {
  expect(ratchetBreaks({ [GATE_BUS_KEY]: 1 }, { [GATE_BUS_KEY]: 2 }, new Map([[GATE_BUS_KEY, 1]]))).toEqual([expect.stringContaining(`${GATE_BUS_KEY} grew from 1 to 2:`)])
})

it('M9bb11ca681930f143ad6315eb03ab66e274dddefdf4eaad14924b32dcb261097', () => {
  const programs = new InMemoryPrograms(materializingCli)
  tagSurfaceReading(TREE, programs)
  const runs = programs.calls.filter(call => call.args.includes('--dir') && directoryOf(call).includes('construct-surface-'))
  expect(runs.map(call => call.options.env?.HOME)).toEqual(runs.map(call => path.join(path.dirname(directoryOf(call)), 'home')))
  expect(runs).toHaveLength(2)
})

it('Md3e91ae11f053154a39ae58b5613943ab7c78988fa1258536f48db1ca035d77e', () => {
  expect(tagSurfaceReading(TREE, new InMemoryPrograms(materializingCli)).paths).toMatchObject({ attach: { writes: ['.construct/attach.json'] } })
})

it('M6786bd7fff5367a84998dfc22758d79567ea9451a861885b1fa0aad9e71c5ac8', () => {
  expect(() => generateSurface(new InMemoryPrograms(materializingCli))).toThrow(`init --preset ${PRESET} exited 1 while building the --json samples`)
})
