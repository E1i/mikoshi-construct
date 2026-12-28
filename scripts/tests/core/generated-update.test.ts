import type { GeneratedRow } from '../../core/layout/generated-files.js'
import { spawnSync } from 'node:child_process'
import { chmodSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import process from 'node:process'
import { pathToFileURL } from 'node:url'
import { afterEach, describe, expect, it } from 'vitest'
import { launchedBy } from '../../../tsup.config.js'
import { commandLine, GENERATED_FILES, GENERATED_ROWS, LEFT_OUT_OF_THE_UPDATE, RATCHET_FILE } from '../../core/layout/generated-files.js'
import { placeProblems, renderUpdate, updateSteps } from '../../core/layout/generated-update.js'

const REPO_ROOT = path.resolve(import.meta.dirname, '../../..')
const ENTRY = 'scripts/core/layout/generated-update.ts'
const SLOW = 60_000
const DECLARATIONS = commandLine(GENERATED_FILES.moduleFiles.rebuild)
const RATCHET = commandLine(RATCHET_FILE.rebuild)
const NEVER_FAILS = 'no such command'

const roots: string[] = []

afterEach(() => {
  for (const root of roots.splice(0))
    rmSync(root, { recursive: true, force: true })
})

function planted(id: string, rebuild: readonly string[] | null): GeneratedRow {
  return { id, module: 'layout', path: `planted/${id}.json`, rebuild, check: null, rebuiltOnUpdate: false, seamSources: null, followSources: null }
}

function withStubbedPnpm(command: string, failing = NEVER_FAILS) {
  const root = mkdtempSync(path.join(tmpdir(), 'generated-update-'))
  roots.push(root)
  const calls = path.join(root, 'calls')
  const stub = path.join(root, 'pnpm')
  writeFileSync(stub, '#!/bin/sh\necho "pnpm $*" >> "$STUB_CALLS"\n[ "pnpm $*" != "$STUB_FAILS" ]\n')
  chmodSync(stub, 0o755)
  const env = { ...process.env, PATH: `${root}${path.delimiter}${process.env.PATH}`, STUB_CALLS: calls, STUB_FAILS: failing }
  const { status, stderr } = spawnSync('sh', ['-c', command], { cwd: REPO_ROOT, env, encoding: 'utf8' })
  return { status, stderr, ran: existsSync(calls) ? readFileSync(calls, 'utf8').trimEnd().split('\n') : [] }
}

function packageCommand(): string {
  const { scripts } = JSON.parse(readFileSync(path.join(REPO_ROOT, 'package.json'), 'utf8')) as { scripts: Record<string, string> }
  return scripts['generated:update']!
}

function printedFor(rows: readonly GeneratedRow[], reasons: Record<string, string>) {
  const module = pathToFileURL(path.join(REPO_ROOT, ENTRY)).href
  const evaluate = `const { printUpdate } = await import(${JSON.stringify(module)})\nprintUpdate(${JSON.stringify(rows)}, ${JSON.stringify(reasons)})`
  return spawnSync(process.execPath, ['--import', 'tsx', '--input-type=module', '--eval', evaluate], { cwd: REPO_ROOT, encoding: 'utf8' })
}

describe('generated:update is the one command for every derived file', () => {
  it('every registered derived file is rebuilt by generated:update or carries a reason', () => {
    expect(placeProblems()).toEqual([])
    const rebuilt = updateSteps().flatMap(step => step.paths)
    const leftOut = GENERATED_ROWS.filter(row => !rebuilt.includes(row.path)).map(row => row.id)
    expect(leftOut.sort()).toEqual(Object.keys(LEFT_OUT_OF_THE_UPDATE).sort())
    expect(leftOut.sort()).toEqual(['addPopulation', 'knownViolations', 'selfHostingDrift', 'ui-version'])
  })

  it('a row with no place and no reason, a reason for a placed row and a reason for no row are each red', () => {
    expect(placeProblems([planted('orphan', null)], {})).toEqual([expect.stringContaining('orphan (planted/orphan.json) is neither rebuilt')])
    expect(placeProblems([planted('placed', ['some:render'])], { placed: 'a reason' })).toEqual([expect.stringContaining('placed has a reason in LEFT_OUT_OF_THE_UPDATE and a place')])
    expect(placeProblems([], { gone: 'a reason' })).toEqual([expect.stringContaining('gone has a reason in LEFT_OUT_OF_THE_UPDATE and no row')])
    expect(placeProblems([planted('orphan', null), planted('placed', ['some:render'])], { orphan: 'a reason' })).toEqual([])
  })

  it('a row left out with a blank reason is red', () => {
    for (const blank of ['', ' '])
      expect(placeProblems([planted('orphan', null)], { orphan: blank })).toEqual(['orphan has a blank reason in LEFT_OUT_OF_THE_UPDATE'])
  })

  it('the violations only the owner admits need a reason although their row names a rebuild', () => {
    const { knownViolations: _, ...others } = LEFT_OUT_OF_THE_UPDATE
    expect(placeProblems(GENERATED_ROWS, others)).toEqual([expect.stringContaining('knownViolations')])
  })

  it('generated:update runs each rebuild once, declarations first and the ratchet last', () => {
    const { status, ran } = withStubbedPnpm(packageCommand())
    const registered = GENERATED_ROWS.flatMap(row => row.rebuild === null || row.id in LEFT_OUT_OF_THE_UPDATE ? [] : [commandLine(row.rebuild)])
    expect(status).toBe(0)
    expect(ran[0]).toBe(DECLARATIONS)
    expect(ran.at(-1)).toBe(RATCHET)
    expect([...ran].sort()).toEqual([...new Set([...registered, RATCHET])].sort())
  }, SLOW)

  it('declarations run first even when another row is registered before them', () => {
    const steps = updateSteps([planted('early', ['some:render']), GENERATED_FILES.moduleFiles, planted('late', ['some:render'])])
    expect(steps).toEqual([
      { rebuild: GENERATED_FILES.moduleFiles.rebuild, paths: [GENERATED_FILES.moduleFiles.path] },
      { rebuild: ['some:render'], paths: ['planted/early.json', 'planted/late.json'] },
      { rebuild: RATCHET_FILE.rebuild, paths: [RATCHET_FILE.path] },
    ])
  })

  it('generated:update stops at the first failed rebuild and names its file', () => {
    const contract = commandLine(GENERATED_FILES.factory.rebuild)
    const whole = withStubbedPnpm(renderUpdate(updateSteps())).ran
    const { status, stderr, ran } = withStubbedPnpm(packageCommand(), contract)
    expect(status).toBe(1)
    expect(ran).toEqual(whole.slice(0, whole.indexOf(contract) + 1))
    expect(ran).not.toContain(RATCHET)
    expect(stderr).toContain(`stopped at ${GENERATED_FILES.factory.path}, ${GENERATED_FILES.surface.path}: ${contract} failed`)
  }, SLOW)

  it('a steps program that cannot be made is a failure, not an empty update', () => {
    const { status, ran } = withStubbedPnpm(packageCommand().replace('generated-update.ts', 'no-such-entry.ts'))
    expect(status).not.toBe(0)
    expect(ran).toEqual([])
  }, SLOW)

  it('the command refuses to print any step while a row has no place and no reason', () => {
    const refused = printedFor([planted('orphan', null)], {})
    expect(refused.status).toBe(1)
    expect(refused.stdout).toBe('')
    expect(refused.stderr).toContain('orphan (planted/orphan.json) is neither rebuilt')
    const rows = [planted('orphan', null), planted('placed', ['some:render'])]
    const printed = printedFor(rows, { orphan: 'a reason' })
    expect(printed.status).toBe(0)
    expect(printed.stdout).toBe(renderUpdate(updateSteps(rows)))
    expect(printed.stdout).toContain('planted/placed.json')
  }, SLOW)

  it('the launcher readers see the script behind the command, so it is built and its exit code is recorded', () => {
    expect(launchedBy(packageCommand())).toEqual([ENTRY])
    const { scripts } = JSON.parse(readFileSync(path.join(REPO_ROOT, GENERATED_FILES.surface.path), 'utf8')) as { scripts: Record<string, unknown> }
    expect(scripts['generated:update']).toMatchObject({ entries: [ENTRY], exits: [1] })
  })

  it('an argument with a space or a quote reaches the rebuild as one word', () => {
    const { status, ran } = withStubbedPnpm(renderUpdate([{ rebuild: ['exec', 'it\'s $HOME'], paths: ['planted/quoted.json'] }]))
    expect(status).toBe(0)
    expect(ran).toEqual(['pnpm exec it\'s $HOME'])
  })
})
