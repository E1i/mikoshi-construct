import { existsSync, mkdirSync, mkdtempSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { ESLint } from 'eslint'
import { describe, expect, it } from 'vitest'
import { parse } from 'yaml'
import { NIGHT_ARTIFACT, NIGHT_FILE, SURVIVORS_ARTIFACT, SURVIVORS_FILE } from '../scripts/ci/mutants/survivors.js'
import { runInit } from '../src/commands/init.js'
import { applySync, runSync } from '../src/commands/sync/index.js'
import { DEFAULT_MUTATIONS, MANIFEST_FILE, mutationsOf, readManifest } from '../src/manifest.js'
import { PRESET_IDS } from '../src/presets/index.js'
import { createUi, silentWriter } from '../src/ui/console.js'
import { resolveTheme } from '../src/ui/theme.js'
import { VERSION } from '../src/version.js'
import { useIsolatedHome } from './isolated-home.js'

const WORKFLOW = '.github/workflows/mutations.yml'
const PINNED = `npx --yes --package mikoshi-construct@${VERSION} construct-mutations`

interface Step {
  uses?: string
  run?: string
  with?: Record<string, unknown>
  env?: Record<string, string>
}

interface Job {
  'if': string
  'needs'?: unknown
  'timeout-minutes': number
  'permissions'?: Record<string, string>
  'steps': Step[]
}

interface Workflow {
  name: string
  on: Record<string, unknown>
  permissions: Record<string, string>
  jobs: Record<string, Job>
}

useIsolatedHome()

function scratch(): string {
  return mkdtempSync(path.join(tmpdir(), 'construct-mutations-field-'))
}

async function init(dir: string, flags: { preset?: string, mutations?: string, mutationMinutes?: string } = {}): Promise<string> {
  const lines: string[] = []
  const result = await runInit(createUi(resolveTheme({ plain: true }), line => lines.push(line)), { dir, preset: 'node-library', yes: true, dryRun: false, ...flags })
  expect(result.status).toBe('done')
  return lines.join('\n')
}

async function initialized(flags: Parameters<typeof init>[1] = {}): Promise<string> {
  const dir = scratch()
  await init(dir, flags)
  return dir
}

function rawRecord(dir: string): Record<string, unknown> {
  return JSON.parse(readFileSync(path.join(dir, MANIFEST_FILE), 'utf8')) as Record<string, unknown>
}

function record(dir: string, mutations: unknown): void {
  writeFileSync(path.join(dir, MANIFEST_FILE), JSON.stringify({ ...rawRecord(dir), mutations }))
}

async function connectedBeforeTheKey(): Promise<string> {
  const dir = await initialized({ mutations: 'off' })
  record(dir, undefined)
  expect(rawRecord(dir)).not.toHaveProperty('mutations')
  return dir
}

function hasWorkflow(dir: string): boolean {
  return existsSync(path.join(dir, WORKFLOW))
}

function workflowText(dir: string): string {
  return readFileSync(path.join(dir, WORKFLOW), 'utf8')
}

function workflowOf(dir: string): Workflow {
  return parse(workflowText(dir)) as Workflow
}

function syncClass(dir: string): string | undefined {
  return runSync(dir, VERSION)?.classifications.find(each => each.target === WORKFLOW)?.class
}

function commandOf(job: Job): Step {
  return job.steps.find(step => step.run?.includes('construct-mutations'))!
}

function uploadOf(job: Job): Record<string, unknown> {
  return job.steps.find(step => step.uses?.startsWith('actions/upload-artifact'))!.with!
}

describe('the mutations key of construct.json', () => {
  it('a new project records ci with 15 minutes and gets the workflow', async () => {
    for (const preset of PRESET_IDS) {
      const dir = await initialized({ preset })
      expect(rawRecord(dir).mutations, preset).toEqual({ run: 'ci', minutes: 15 })
      expect(readManifest(dir)?.files, preset).toHaveProperty([WORKFLOW])
      expect(hasWorkflow(dir), preset).toBe(true)
      expect(syncClass(dir), preset).toBe('keep')
    }
  })

  it('off writes the key and no workflow', async () => {
    const dir = await initialized({ mutations: 'off' })
    expect(rawRecord(dir).mutations).toEqual({ run: 'off', minutes: 15 })
    expect(hasWorkflow(dir)).toBe(false)
    expect(syncClass(dir)).toBeUndefined()
  })

  it('a record without the key reads as off and sync offers it no workflow', async () => {
    const dir = await connectedBeforeTheKey()
    expect(readManifest(dir)?.mutations).toBeUndefined()
    expect(mutationsOf(readManifest(dir))).toEqual({ run: 'off', minutes: 15 })
    expect(mutationsOf(null)).toEqual({ run: 'off', minutes: 15 })
    expect(syncClass(dir)).toBeUndefined()
    applySync(dir, VERSION)
    expect(hasWorkflow(dir)).toBe(false)
  })

  it('a value that is not one of the forms reads as off', () => {
    for (const mutations of [null, 'ci', [], {}, { run: 'ci' }, { run: 'local', minutes: 15 }, { minutes: 15 }, ...[0, -1, 1.5, '15', null].map(minutes => ({ run: 'ci', minutes }))])
      expect(mutationsOf({ mutations }), JSON.stringify(mutations)).toEqual({ run: 'off', minutes: 15 })
    expect(mutationsOf({ mutations: { run: 'ci', minutes: 7 } })).toEqual({ run: 'ci', minutes: 7 })
    expect(DEFAULT_MUTATIONS).toEqual({ run: 'ci', minutes: 15 })
  })

  it('a second init keeps the record, and one without the key stays off until the flag is given', async () => {
    const recorded = await initialized({ mutationMinutes: '40' })
    expect(await init(recorded)).toMatch(/construct\.json.*mutations|mutations.*construct\.json/)
    expect(rawRecord(recorded).mutations).toEqual({ run: 'ci', minutes: 40 })

    const off = await initialized({ mutations: 'off' })
    await init(off)
    expect(rawRecord(off).mutations).toEqual({ run: 'off', minutes: 15 })
    expect(hasWorkflow(off)).toBe(false)

    const connected = await connectedBeforeTheKey()
    await init(connected)
    expect(rawRecord(connected)).not.toHaveProperty('mutations')
    await init(connected, { mutationMinutes: '20' })
    expect(rawRecord(connected).mutations).toEqual({ run: 'off', minutes: 20 })
    expect(hasWorkflow(connected)).toBe(false)
    await init(connected, { mutations: 'ci' })
    expect(rawRecord(connected).mutations).toEqual({ run: 'ci', minutes: 20 })
    expect(workflowText(connected)).toContain('--minutes 20')
  })

  it('a flag that is not one of the forms is refused and nothing is written', async () => {
    for (const flags of [{ mutations: 'local' }, ...['0', '-1', '1.5', '015', 'ten', '', '9007199254740993'].map(mutationMinutes => ({ mutationMinutes }))]) {
      const dir = scratch()
      await expect(runInit(createUi(resolveTheme({ plain: true }), silentWriter), { dir, preset: 'node-library', yes: true, dryRun: false, ...flags }), JSON.stringify(flags)).rejects.toThrow(/mutation/)
      expect(existsSync(path.join(dir, MANIFEST_FILE))).toBe(false)
    }
  })

  it('init names the setting in its configuration block', async () => {
    expect(await init(scratch(), { mutationMinutes: '25' })).toMatch(/Mutations.*25 min/)
    expect(await init(scratch(), { mutations: 'off' })).toMatch(/Mutations.*off/)
  })
})

describe('the workflow init writes for ci', () => {
  it('the workflow starts the pinned package with the recorded minutes', async () => {
    const dir = await initialized({ mutationMinutes: '30' })
    const { mutations, night } = workflowOf(dir).jobs
    expect(commandOf(mutations!).run).toBe(`${PINNED} pr --out "$RUNNER_TEMP/mutations" --minutes 30`)
    expect(commandOf(night!).run).toBe(`${PINNED} night --out "$RUNNER_TEMP/mutations" --range "$RANGE"`)
    expect(mutations!['timeout-minutes']).toBe(50)
  })

  it('judges a pull request and the night on the default branch, and only reads', async () => {
    const workflow = workflowOf(await initialized())
    expect(workflow.name).toBe('Mutations')
    expect(Object.keys(workflow.on)).toEqual(['pull_request', 'schedule', 'workflow_dispatch'])
    expect(Object.keys(workflow.jobs)).toEqual(['mutations', 'night'])
    const { mutations, night } = workflow.jobs
    expect(mutations!.if).toBe('github.event_name == \'pull_request\'')
    expect(night!.if).toContain('github.ref == format(\'refs/heads/{0}\', github.event.repository.default_branch)')
    expect(night!.if).not.toContain('pull_request')
    const permissions = [workflow.permissions, mutations!.permissions ?? {}, night!.permissions ?? {}].flatMap(each => Object.values(each))
    expect(new Set(permissions)).toEqual(new Set(['read']))
    expect(night!.permissions).toEqual({ 'contents': 'read', 'actions': 'read', 'pull-requests': 'read' })
    expect(commandOf(night!).env).toEqual({ GH_TOKEN: '$' + '{{ github.token }}', RANGE: '$' + '{{ inputs.range }}' })
    expect(commandOf(mutations!).env).toBeUndefined()
  })

  it('uploads the artifacts the night and the bus read, by the names they read', async () => {
    const { mutations, night } = workflowOf(await initialized()).jobs
    expect(uploadOf(mutations!)).toMatchObject({ 'name': SURVIVORS_ARTIFACT, 'path': `$${`{{ runner.temp }}/mutations/${SURVIVORS_FILE}`}`, 'if-no-files-found': 'error' })
    expect(uploadOf(night!)).toMatchObject({ 'name': NIGHT_ARTIFACT, 'path': `$${`{{ runner.temp }}/mutations/${NIGHT_FILE}`}`, 'if-no-files-found': 'error', 'retention-days': 90 })
  })

  it('no job of the generated CI needs it', async () => {
    const dir = await initialized()
    const ci = parse(readFileSync(path.join(dir, '.github/workflows/ci.yml'), 'utf8')) as Workflow
    expect(ci.jobs.required!.needs).toEqual(['quality'])
    expect(Object.values(workflowOf(dir).jobs).map(job => job.needs)).toEqual([undefined, undefined])
  })

  it('is clean under the lint of the project it is written into', async () => {
    for (const preset of PRESET_IDS) {
      const dir = await initialized({ preset })
      symlinkSync(path.join(import.meta.dirname, '../node_modules'), path.join(dir, 'node_modules'))
      const linted = await new ESLint({ cwd: dir }).lintFiles([WORKFLOW])
      expect(linted.map(each => path.basename(each.filePath)), preset).toEqual([path.basename(WORKFLOW)])
      expect(linted.flatMap(each => each.messages), preset).toEqual([])
    }
  })

  it('sync brings the file up to the recorded minutes and the installed version', async () => {
    const dir = await initialized()
    record(dir, { run: 'ci', minutes: 45 })
    expect(syncClass(dir)).toBe('update')
    applySync(dir, VERSION)
    expect(workflowText(dir)).toContain('--minutes 45')
    expect(syncClass(dir)).toBe('keep')
    expect(runSync(dir, '99.0.0')?.classifications.find(each => each.target === WORKFLOW)?.class).toBe('update')
  })

  it('a workflow of the user under the same name is left alone', async () => {
    const dir = scratch()
    mkdirSync(path.join(dir, path.dirname(WORKFLOW)), { recursive: true })
    writeFileSync(path.join(dir, WORKFLOW), 'name: Mine\n')
    await init(dir)
    expect(workflowText(dir)).toBe('name: Mine\n')
    expect(readManifest(dir)?.files).not.toHaveProperty([WORKFLOW])
    applySync(dir, VERSION)
    expect(workflowText(dir)).toBe('name: Mine\n')
  })
})
