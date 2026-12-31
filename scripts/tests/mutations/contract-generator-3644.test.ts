/* eslint-disable test/prefer-lowercase-title -- card #3644 asks each title to be the id of its mutation */
import path from 'node:path'
import ts from 'typescript'
import { expect, it, onTestFinished, vi } from 'vitest'
import { CONCEPTS } from '../../contract/factory/concepts.js'
import { ScanMemory } from '../../contract/factory/scan-memory.js'
import { GENERATED_FILES } from '../../core/layout/generated-files.js'

const SURFACE_OUT_OF_ORDER = JSON.stringify({ commands: { 'sync': {}, 'doctor': {}, 'client use': {}, 'client list': {}, 'attach': {} } })

const replaced = vi.hoisted(() => new Map<string, string>())

vi.mock('node:fs', async (importOriginal) => {
  const real = await importOriginal<typeof import('node:fs')>()
  const readFileSync = (...args: Parameters<typeof real.readFileSync>): ReturnType<typeof real.readFileSync> =>
    replaced.get(String(args[0])) ?? real.readFileSync(...args)
  return { ...real, readFileSync }
})

function firstStringOf(source: ts.SourceFile): ts.Node {
  const found = source.statements.filter(ts.isVariableStatement)[0]?.declarationList.declarations[0]?.initializer
  if (found === undefined)
    throw new Error('the sample declares no string')
  return found
}

function patternBuiltByTheScan(): RegExp {
  const file = 'src/sample.ts'
  const memory = new ScanMemory()
  const node = firstStringOf(ts.createSourceFile(file, 'export const HINT = \'run construct doctor\'\n', ts.ScriptTarget.Latest, true))
  const forms = CONCEPTS.find(concept => concept.id === 'owner-commands')!.detectors.map(detector => detector(node, file, memory))
  expect(forms).toContain('a construct command in a string')
  return memory.constructCommand(() => {
    throw new Error('the scan built no pattern of construct commands')
  })
}

it('Md2d8105e542e8ca911ea3ddfa2d7a8731184c3b539b6ae90ed3ac52517d1b497', () => {
  replaced.set(path.resolve(import.meta.dirname, '../../..', GENERATED_FILES.surface.path), SURFACE_OUT_OF_ORDER)
  onTestFinished(() => replaced.clear())
  expect(patternBuiltByTheScan().source).toBe('\\bconstruct (?:attach|client|doctor|sync)\\b')
})
