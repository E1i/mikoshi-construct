import type { Needs } from '../../ci/required.js'
import type { GhCaller } from '../../ports/gh.js'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import YAML from 'yaml'
import { blockingJobs } from '../../ci/required.js'
import { readGhJson } from '../../ports/gh.js'

const REPO_ROOT = path.resolve(import.meta.dirname, '..', '..', '..')

interface Step { id?: string, name?: string, if?: string, uses?: string, run?: string, env?: Record<string, string>, with?: Record<string, unknown> }
interface Job { needs?: string | string[], if?: string, concurrency?: unknown, steps: Step[], outputs?: Record<string, string>, strategy?: { matrix?: unknown } }
interface Workflow { name: string, on: Record<string, unknown>, concurrency?: unknown, permissions?: Record<string, string>, jobs: Record<string, Job> }

function workflow(name: string): Workflow {
  return YAML.parse(readFileSync(path.join(REPO_ROOT, '.github/workflows', name), 'utf8')) as Workflow
}

const ci = workflow('ci.yml')
const release = workflow('release.yml')

const TREE = 'b'.repeat(40)
const actionsExpression = (body: string): string => `\${{ ${body} }}`
const VERDICT_ARTIFACT = `release-verdict-${TREE}`
const VERSION_BRANCH = 'changeset-release/main'
const PACKAGE = JSON.stringify({ name: 'pkg', version: '0.48.0', scripts: { build: 'tsup' } }, null, 2)
const BUMPED = PACKAGE.replace('0.48.0', '0.49.0')
const VERSION_DIFF = ['M\tCHANGELOG.md', 'D\t.changeset/one-change.md', 'M\tdocs/release-notes/index.md', 'A\tdocs/release-notes/0.49.0.md', 'M\tpackage.json']

const RELEASE_LANE_RUNS = ['changes', 'checks', 'contract-bump', 'docs', 'package', 'acceptance']
const RELEASE_LANE_SKIPS = ['lint', 'typecheck', 'vitest', 'browser', 'sandbox-list']

type Script = (...args: unknown[]) => Promise<void>
const AsyncFunction = Object.getPrototypeOf(async () => {}).constructor as new (...params: string[]) => Script

function inlineScript(step: Step): string {
  const body = /-e '([\s\S]*)'\s*$/.exec(step.run ?? '')?.[1] ?? ''
  expect(body, 'the step names its script inline').not.toBe('')
  return body.replace(/^\s*import .*$/gm, '')
}

function outputsOf(written: string[]): Record<string, string> {
  return Object.fromEntries(written.join('').split('\n').filter(line => line !== '').map(line => [line.slice(0, line.indexOf('=')), line.slice(line.indexOf('=') + 1)]))
}

interface LaneRun { event: string, headRef?: string, diff?: string[], basePackage?: string, headPackage?: string, artifacts?: unknown[] | 'unread' }

function laneStep(): Step {
  return ci.jobs.changes!.steps.find(step => step.id === 'lane')!
}

async function lane(run: LaneRun): Promise<Record<string, string>> {
  const step = laneStep()
  const git = (_command: string, args: string[]): string => {
    const line = args.join(' ')
    if (line === 'rev-parse HEAD^{tree}')
      return `${TREE}\n`
    if (line.startsWith('diff --name-status'))
      return `${(run.diff ?? []).join('\n')}\n`
    if (line === 'show HEAD^1:package.json')
      return run.basePackage ?? PACKAGE
    if (line === 'show HEAD:package.json')
      return run.headPackage ?? BUMPED
    throw new Error(`unexpected git ${line}`)
  }
  const asked: string[][] = []
  const gh: GhCaller = (args) => {
    asked.push(args)
    if (run.artifacts === 'unread')
      return { kind: 'failed', cause: 'failed', reason: 'HTTP 403', stdout: '', stderr: 'HTTP 403', attempts: 1 }
    return { kind: 'ran', stdout: JSON.stringify({ artifacts: run.artifacts ?? [] }), attempts: 1 }
  }
  const written: string[] = []
  const env = { ...step.env, EVENT: run.event, HEAD_REF: run.headRef ?? '', GITHUB_REPOSITORY: 'o/r', GITHUB_OUTPUT: 'out' }
  const body = new AsyncFunction('execFileSync', 'appendFileSync', 'execGh', 'readGhJson', 'process', 'console', inlineScript(step))
  await body(git, (_file: string, text: string) => written.push(text), gh, readGhJson, { env }, { log: () => {} })
  for (const args of asked)
    expect(args).toEqual(['api', `repos/o/r/actions/artifacts?name=${VERDICT_ARTIFACT}&per_page=100`])
  return outputsOf(written)
}

function evaluate(expression: string, outputs: Record<string, string>): boolean {
  let text = expression.replace(/needs\.changes\.outputs\.([\w-]+)/g, (_, key: string) => `'${outputs[key] ?? ''}'`)
  const atom = (part: string): boolean => {
    const trimmed = part.trim()
    if (trimmed === 'true' || trimmed === 'false')
      return trimmed === 'true'
    const compared = /^'([^']*)' (==|!=) '([^']*)'$/.exec(trimmed)
    if (compared == null)
      throw new Error(`an expression this reader does not know: ${trimmed}`)
    return (compared[1] === compared[3]) === (compared[2] === '==')
  }
  const flat = (part: string): boolean => part.split('||').some(alternative => alternative.split('&&').every(atom))
  for (let inner = /\(([^()]*)\)/.exec(text); inner != null; inner = /\(([^()]*)\)/.exec(text))
    text = text.replace(inner[0], String(flat(inner[1]!)))
  return flat(text)
}

function releaseRuns(run: { conclusion: string, event: string, headSha: string, sha: string }): boolean {
  const context: Record<string, string> = {
    'github.event.workflow_run.conclusion': run.conclusion,
    'github.event.workflow_run.event': run.event,
    'github.event.workflow_run.head_sha': run.headSha,
    'github.sha': run.sha,
  }
  const expression = release.jobs.release!.if!.replace(/github\.[\w.]+/g, (name) => {
    expect(context, `the release condition reads ${name}`).toHaveProperty([name])
    return `'${context[name]}'`
  })
  return evaluate(expression, {})
}

const FEATURE_PULL_REQUEST: Trigger = { event: 'pull_request', headRef: 'feat/x' }

interface Trigger { event: string, headRef: string }

function triggered(condition: string, { event, headRef }: Trigger): string {
  return condition
    .replace(/!startsWith\(github\.head_ref, '([^']*)'\)/g, (_, prefix: string) => String(!headRef.startsWith(prefix)))
    .replaceAll('github.event_name', `'${event}'`)
}

function jobsThatRun(outputs: Record<string, string>, trigger: Trigger = FEATURE_PULL_REQUEST): string[] {
  return Object.entries(ci.jobs)
    .filter(([name]) => name !== 'required')
    .filter(([, job]) => job.if === undefined || evaluate(triggered(job.if, trigger), outputs))
    .map(([name]) => name)
    .sort()
}

function legs(matrix: string): number {
  const { include = [], ...axes } = JSON.parse(matrix) as Record<string, unknown[]> & { include?: unknown[] }
  return Object.values(axes).reduce((count, values) => count * values.length, 1) + include.length
}

async function verdictNeeds(needs: Needs, laneName: string): Promise<Needs> {
  const step = ci.jobs.required!.steps.find(entry => entry.id === 'lane')!
  const written: string[] = []
  const env = { ...step.env, NEEDS: JSON.stringify(needs), LANE: laneName, GITHUB_OUTPUT: 'out' }
  const body = new AsyncFunction('appendFileSync', 'process', 'console', inlineScript(step))
  await body((_file: string, text: string) => written.push(text), { env }, { log: () => {} })
  return JSON.parse(outputsOf(written).needs!) as Needs
}

function resultsOf(outputs: Record<string, string>, override: Record<string, Needs[string]['result']> = {}): Needs {
  const ran = jobsThatRun(outputs)
  return Object.fromEntries([ci.jobs.required!.needs].flat().map(job => [job!, { result: override[job!] ?? (ran.includes(job!) ? 'success' : 'skipped'), ...(job === 'changes' ? { outputs } : {}) }]))
}

const GREEN_VERSION_PR = { name: VERDICT_ARTIFACT, expired: false, workflow_run: { head_branch: VERSION_BRANCH, repository_id: 1, head_repository_id: 1 } }

describe('cut 1: release starts on CI, not on a runner waiting for it', () => {
  it('release runs on the workflow_run of a successful CI on main and polls nothing', () => {
    expect(Object.keys(release.on)).toEqual(['workflow_run'])
    expect(release.on.workflow_run).toEqual({ workflows: [ci.name], types: ['completed'], branches: ['main'] })
    expect(ci.name).toBe('CI')
    const job = release.jobs.release!
    expect(job.if).toContain('github.event.workflow_run.conclusion == \'success\'')
    expect(job.if).toContain('github.event.workflow_run.event == \'push\'')
    expect(job.concurrency ?? release.concurrency).toBeDefined()
    expect(job.steps[0]!.with?.ref).toBe(actionsExpression('github.event.workflow_run.head_sha'))
    const runs = job.steps.map(step => step.run ?? '').join('\n')
    for (const polling of ['check-runs', 'setTimeout', 'sleep'])
      expect(runs).not.toContain(polling)
    expect(job.steps.some(step => step.env?.CI_CHECK !== undefined)).toBe(false)
    expect(release.permissions).not.toHaveProperty('checks')
    const publish = job.steps.find(step => step.uses?.startsWith('changesets/action@'))
    expect(publish?.with).toMatchObject({ 'version-script': 'pnpm version-packages', 'publish-script': 'pnpm release' })
  })
})

describe('cut 2: a release-only version pull request runs the release job set', () => {
  it('a release-only version pull request runs only the release job set', async () => {
    const outputs = await lane({ event: 'pull_request', headRef: VERSION_BRANCH, diff: VERSION_DIFF })
    expect(outputs.lane).toBe('release')
    expect(outputs.tree).toBe(TREE)
    expect(legs(outputs.acceptance!)).toBe(1)
    expect(jobsThatRun({ ...outputs, 'fast-path': 'false' })).toEqual([...RELEASE_LANE_RUNS].sort())
    for (const skipped of RELEASE_LANE_SKIPS)
      expect(jobsThatRun({ ...outputs, 'fast-path': 'false' })).not.toContain(skipped)
    expect(ci.jobs.checks!.steps.map(step => step.run ?? '')).toContain('pnpm exec tsx scripts/release/version-pr-guard.ts')

    const verdict = await verdictNeeds(resultsOf({ ...outputs, 'fast-path': 'false' }), 'release')
    expect(Object.keys(verdict).sort()).toEqual([...RELEASE_LANE_RUNS].sort())
    expect(blockingJobs(verdict)).toEqual([])
  })

  it('the full lane runs every job and every acceptance leg, and a lane skip there is red', async () => {
    const outputs = await lane({ event: 'pull_request', headRef: 'feat/x', diff: ['M\tsrc/cli.ts'] })
    expect(outputs.lane).toBe('full')
    expect(legs(outputs.acceptance!)).toBe(9)
    expect(jobsThatRun({ ...outputs, 'fast-path': 'false' })).toEqual(Object.keys(ci.jobs).filter(job => job !== 'required').sort())
    const verdict = await verdictNeeds(resultsOf({ ...outputs, 'fast-path': 'false' }, { lint: 'skipped' }), 'full')
    expect(blockingJobs(verdict)).toEqual(['lint: skipped'])
  })

  it.each<[string, Trigger]>([
    ['a push', { event: 'push', headRef: '' }],
    ['a merge group', { event: 'merge_group', headRef: '' }],
    ['the version pull request', { event: 'pull_request', headRef: VERSION_BRANCH }],
  ])('the full lane of %s runs every job but the mutations', (_, trigger) => {
    const outputs = { 'lane': 'full', 'fast-path': 'false' }
    expect(jobsThatRun(outputs, trigger)).toEqual(jobsThatRun(outputs).filter(job => job !== 'mutations'))
    expect(jobsThatRun(outputs)).toContain('mutations')
  })

  it.each<[string, LaneRun]>([
    ['a source file', { event: 'pull_request', headRef: VERSION_BRANCH, diff: [...VERSION_DIFF, 'M\tsrc/cli.ts'] }],
    ['a package.json change beside the version', { event: 'pull_request', headRef: VERSION_BRANCH, diff: VERSION_DIFF, headPackage: BUMPED.replace('tsup', 'tsc') }],
    ['the deleted changeset README', { event: 'pull_request', headRef: VERSION_BRANCH, diff: [...VERSION_DIFF, 'D\t.changeset/README.md'] }],
    ['an added changeset', { event: 'pull_request', headRef: VERSION_BRANCH, diff: [...VERSION_DIFF, 'A\t.changeset/new.md'] }],
    ['a release-only diff on another branch', { event: 'pull_request', headRef: 'feat/version', diff: VERSION_DIFF }],
    ['a release-only diff in the merge queue', { event: 'merge_group', diff: VERSION_DIFF }],
    ['an empty diff', { event: 'pull_request', headRef: VERSION_BRANCH, diff: [] }],
    ['a docs file beside the release notes', { event: 'pull_request', headRef: VERSION_BRANCH, diff: [...VERSION_DIFF, 'M\tdocs/.vitepress/config.ts'] }],
    ['release notes in a nested folder', { event: 'pull_request', headRef: VERSION_BRANCH, diff: [...VERSION_DIFF, 'A\tdocs/release-notes/sub/x.md'] }],
  ])('a version diff with %s takes the full lane', async (_, run) => {
    expect((await lane(run)).lane).toBe('full')
  })

  it.each(RELEASE_LANE_RUNS.filter(job => job !== 'changes'))('a skipped %s on the release lane stays red, so required reads only the jobs the lane skips by design', async (job) => {
    const outputs = { ...(await lane({ event: 'pull_request', headRef: VERSION_BRANCH, diff: VERSION_DIFF })), 'fast-path': 'false' }
    expect(blockingJobs(await verdictNeeds(resultsOf(outputs, { [job]: 'skipped' }), 'release'))).toEqual([`${job}: skipped`])
  })

  it('a failed job on the release lane stays red', async () => {
    const outputs = { ...(await lane({ event: 'pull_request', headRef: VERSION_BRANCH, diff: VERSION_DIFF })), 'fast-path': 'false' }
    expect(blockingJobs(await verdictNeeds(resultsOf(outputs, { 'docs': 'failure', 'contract-bump': 'cancelled' }), 'release'))).toEqual(['docs: failure', 'contract-bump: cancelled'])
    expect(blockingJobs(await verdictNeeds(resultsOf(outputs, { vitest: 'failure' }), 'release'))).toEqual(['vitest: failure'])
  })
})

describe('cut 3: the merge of the version pull request reuses its verdict', () => {
  it('the version pull request merge push reuses the tested verdict for the required check', async () => {
    const upload = ci.jobs.required!.steps.find(step => step.uses?.startsWith('actions/upload-artifact@') && step.if === 'needs.changes.outputs.lane == \'release\'')
    expect(upload?.with?.name).toBe(`release-verdict-${actionsExpression('needs.changes.outputs.tree')}`)
    const verdictStep = ci.jobs.required!.steps.findIndex(step => step.run === 'pnpm exec tsx scripts/ci/verdict.ts')
    expect(ci.jobs.required!.steps.indexOf(upload!)).toBeGreaterThan(verdictStep)
    expect(ci.jobs.required!.steps[verdictStep]!.env?.NEEDS).toBe(actionsExpression('steps.lane.outputs.needs'))

    const outputs = await lane({ event: 'push', artifacts: [GREEN_VERSION_PR] })
    expect(outputs.lane).toBe('reuse')
    expect(jobsThatRun({ ...outputs, 'fast-path': 'false' })).toEqual(['changes'])
    const verdict = await verdictNeeds(resultsOf({ ...outputs, 'fast-path': 'false' }), 'reuse')
    expect(Object.keys(verdict)).toEqual(['changes'])
    expect(blockingJobs(verdict)).toEqual([])
    const reportSteps = ci.jobs.required!.steps.filter(step => step.run?.includes('--merge-reports') || step.with?.name === 'vitest-report')
    for (const step of reportSteps)
      expect(step.if).toContain('needs.changes.outputs.lane == \'full\'')
  })

  it.each([
    ['the head of main', { headSha: 'a'.repeat(40), sha: 'a'.repeat(40) }, true],
    ['a commit main has moved past, as the version pull request merge whose reuse run another merge overtook', { headSha: 'a'.repeat(40), sha: 'd'.repeat(40) }, true],
  ])('a successful CI push run on %s releases its own commit', (_, shas, runs) => {
    expect(releaseRuns({ conclusion: 'success', event: 'push', ...shas })).toBe(runs)
  })

  it.each([
    ['a failed CI run', { conclusion: 'failure', event: 'push' }],
    ['a cancelled CI run', { conclusion: 'cancelled', event: 'push' }],
    ['a CI run of a pull request', { conclusion: 'success', event: 'pull_request' }],
  ])('%s releases nothing', (_, run) => {
    expect(releaseRuns({ ...run, headSha: 'a'.repeat(40), sha: 'a'.repeat(40) })).toBe(false)
  })

  it.each<[string, unknown[] | 'unread']>([
    ['no verdict on the tree', []],
    ['an expired verdict', [{ ...GREEN_VERSION_PR, expired: true }]],
    ['a verdict from a fork', [{ ...GREEN_VERSION_PR, workflow_run: { ...GREEN_VERSION_PR.workflow_run, head_repository_id: 2 } }]],
    ['a verdict from another branch', [{ ...GREEN_VERSION_PR, workflow_run: { ...GREEN_VERSION_PR.workflow_run, head_branch: 'feat/x' } }]],
    ['a verdict of another tree', [{ ...GREEN_VERSION_PR, name: `release-verdict-${'c'.repeat(40)}` }]],
    ['unread verdicts', 'unread'],
  ])('a push with %s takes the full lane', async (_, artifacts) => {
    expect((await lane({ event: 'push', artifacts })).lane).toBe('full')
  })

  it('a verdict on the tree reuses nothing for a pull request', async () => {
    expect((await lane({ event: 'pull_request', headRef: 'feat/x', diff: ['M\tsrc/cli.ts'], artifacts: [GREEN_VERSION_PR] })).lane).toBe('full')
  })

  it('a lane the run did not name drops no job from the verdict', async () => {
    const needs = resultsOf({ 'lane': '', 'fast-path': 'false' })
    expect(await verdictNeeds(needs, '')).toEqual(needs)
    expect(blockingJobs(await verdictNeeds(needs, ''))).not.toEqual([])
  })
})
