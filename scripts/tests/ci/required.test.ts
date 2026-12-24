import type { JobResult, Needs, RunJob } from '../../ci/required.js'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import YAML from 'yaml'
import { blockingJobs, CLASSIFY_JOB, ranNeeds, REQUIRED_JOB, requiredSummary, rerunDue, SKIPPED_ON_FAST_PATH } from '../../ci/required.js'

const REPO_ROOT = path.resolve(import.meta.dirname, '..', '..', '..')

interface Job { name?: string, needs?: string | string[], if?: string, permissions?: Record<string, string>, steps: { id?: string, if?: string, run?: string, env?: Record<string, string> }[], outputs?: Record<string, string> }
const workflow = YAML.parse(readFileSync(path.join(REPO_ROOT, '.github/workflows/ci.yml'), 'utf8')) as { jobs: Record<string, Job> }
const manifest = JSON.parse(readFileSync(path.join(REPO_ROOT, 'package.json'), 'utf8')) as { scripts: Record<string, string> }

const GITHUB_TOKEN_EXPRESSION = ['$', '{{ github.token }}'].join('')

const JOB_NO_MERGE_WAITS_FOR = 'mutations'
const OTHER_JOBS = ['checks', 'lint', 'typecheck', 'vitest', 'docs', 'package', 'contract-bump', 'acceptance']

const SKIPPED = Object.fromEntries(SKIPPED_ON_FAST_PATH.map(job => [job, 'skipped'])) as Record<string, JobResult>

function needs(fastPath: boolean, results: Partial<Record<string, JobResult>> = {}): Needs {
  return {
    [CLASSIFY_JOB]: { result: 'success', outputs: { 'fast-path': String(fastPath) } },
    ...Object.fromEntries(OTHER_JOBS.map(job => [job, { result: results[job] ?? 'success' }])),
  }
}

describe('the required verdict', () => {
  it('is green on the fast path with the preset matrix skipped', () => {
    expect(blockingJobs(needs(true, SKIPPED))).toEqual([])
  })

  it('is red when the package was skipped, on either path, since it no longer waits on the classification', () => {
    expect(blockingJobs(needs(true, { ...SKIPPED, package: 'skipped' }))).toEqual(['package: skipped'])
    expect(blockingJobs(needs(false, { package: 'skipped' }))).toEqual(['package: skipped'])
  })

  it('is red when the preset matrix was skipped on the full path', () => {
    expect(blockingJobs(needs(false, SKIPPED))).toEqual(['acceptance: skipped'])
    expect(blockingJobs(needs(false, { acceptance: 'skipped' }))).toEqual(['acceptance: skipped'])
  })

  it('is red when a preset job failed or was cancelled, whether or not the quality jobs passed', () => {
    expect(blockingJobs(needs(false, { acceptance: 'failure' }))).toEqual(['acceptance: failure'])
    expect(blockingJobs(needs(false, { acceptance: 'cancelled' }))).toEqual(['acceptance: cancelled'])
    expect(blockingJobs(needs(false, { lint: 'failure', acceptance: 'failure' }))).toEqual(['lint: failure', 'acceptance: failure'])
  })

  it('is red when one shard of vitest fails and the preset matrix passes', () => {
    expect(blockingJobs(needs(false, { vitest: 'failure' }))).toEqual(['vitest: failure'])
  })

  it('is red when a quality job fails on the fast path', () => {
    expect(blockingJobs(needs(true, { ...SKIPPED, docs: 'failure' }))).toEqual(['docs: failure'])
    expect(blockingJobs(needs(true, { ...SKIPPED, 'contract-bump': 'cancelled' }))).toEqual(['contract-bump: cancelled'])
  })

  it('accepts no skip other than the preset matrix on the fast path', () => {
    expect(blockingJobs(needs(true, { ...SKIPPED, 'checks': 'skipped', 'contract-bump': 'skipped' }))).toEqual(['checks: skipped', 'contract-bump: skipped'])
  })

  it('reads a quality job skipped on the full path as red', () => {
    expect(blockingJobs(needs(false, { typecheck: 'skipped', vitest: 'skipped' }))).toEqual(['typecheck: skipped', 'vitest: skipped'])
  })

  it('is red when the package failed and left the preset matrix skipped', () => {
    expect(blockingJobs(needs(false, { package: 'failure', acceptance: 'skipped' }))).toEqual(['package: failure', 'acceptance: skipped'])
  })

  it('is red when the classification itself failed', () => {
    expect(blockingJobs({ ...needs(false, SKIPPED), [CLASSIFY_JOB]: { result: 'failure', outputs: {} } })).toEqual([`${CLASSIFY_JOB}: failure`, 'acceptance: skipped'])
  })

  it('is red when it was given no job results', () => {
    expect(blockingJobs({})).toHaveLength(1)
  })
})

const STEP = { name: 'Run', status: 'completed' }

function jobsThatRan(needed: Needs, without: readonly string[] = []): RunJob[] {
  const ran = Object.keys(needed).filter(job => !without.includes(job)).map(job => ({ name: job === 'vitest' ? 'vitest 1/4' : job, runner_name: 'GitHub Actions 7', steps: [STEP] }))
  return [...ran, { name: REQUIRED_JOB, runner_name: 'GitHub Actions 9', steps: [STEP] }]
}

describe('an abandoned need', () => {
  it('abandoned: a failed need GitHub gave no runner is named abandoned, and a red only from it is a rerun due', () => {
    const run = needs(false, { vitest: 'failure' })
    const blocking = blockingJobs(run, ranNeeds(run, jobsThatRan(run, ['vitest'])))

    expect(blocking).toEqual(['vitest: abandoned'])
    expect(rerunDue(blocking)).toBe(true)
    expect(requiredSummary(blocking)).toContain('a rerun is due')
    expect(requiredSummary(blocking)).not.toMatch(/^CI \/ required is red: /)
  })

  it('abandoned: a listed job with no runner and no step is abandoned too', () => {
    const run = needs(false, { acceptance: 'failure' })
    const jobs = [...jobsThatRan(run, ['acceptance']), { name: 'acceptance (node-backend, 22, 0)', runner_name: null, steps: [] }]

    expect(blockingJobs(run, ranNeeds(run, jobs))).toEqual(['acceptance: abandoned'])
  })

  it('abandoned: a need that ran and failed stays a failure, beside an abandoned one too, and no rerun is due', () => {
    const run = needs(false, { lint: 'failure', vitest: 'failure' })
    const blocking = blockingJobs(run, ranNeeds(run, jobsThatRan(run, ['vitest'])))

    expect(blocking).toEqual(['lint: failure', 'vitest: abandoned'])
    expect(rerunDue(blocking)).toBe(false)
    expect(requiredSummary(blocking)).toBe('CI / required is red: lint: failure, vitest: abandoned')
  })

  it('abandoned: with no reading of the run\'s jobs, or one that misses a green need, every failure stays a failure', () => {
    const run = needs(false, { vitest: 'failure' })
    const missingAGreenNeed = jobsThatRan(run, ['vitest', 'lint'])

    expect(blockingJobs(run, ranNeeds(run, null))).toEqual(['vitest: failure'])
    expect(blockingJobs(run, ranNeeds(run, missingAGreenNeed))).toEqual(['vitest: failure'])
    expect(blockingJobs(run, ranNeeds(run, jobsThatRan(run, ['vitest']).filter(job => job.name !== REQUIRED_JOB)))).toEqual(['vitest: failure'])
    expect(rerunDue(['vitest: failure'])).toBe(false)
  })

  it('abandoned: cancelled beside abandoned is a rerun due, cancelled alone is left to the bus reading the cancelled check', () => {
    expect(rerunDue(['vitest: abandoned', 'docs: cancelled'])).toBe(true)
    expect(rerunDue(['docs: cancelled'])).toBe(false)
    expect(rerunDue([])).toBe(false)
  })
})

describe('ci.yml wiring', () => {
  it('makes required wait on every other job but mutations, whatever their results', () => {
    const others = Object.keys(workflow.jobs).filter(job => job !== 'required' && job !== JOB_NO_MERGE_WAITS_FOR)
    expect(workflow.jobs).toHaveProperty(JOB_NO_MERGE_WAITS_FOR)
    expect(others.length).toBeGreaterThan(1)
    expect([workflow.jobs.required!.needs].flat().sort()).toEqual(others.sort())
    expect(workflow.jobs.required!.if).toBe('always()')
    expect(workflow.jobs.required!.steps.map(step => step.run ?? '').join('\n')).toContain('scripts/ci/verdict.ts')
  })

  it('gives only the required and changes jobs a token that reads the run\'s jobs and artifacts, the workflow statuses read, and the token only to the lane step, the verdict step and the version pr guard step', () => {
    const workflowWide = (YAML.parse(readFileSync(path.join(REPO_ROOT, '.github/workflows/ci.yml'), 'utf8')) as { permissions?: Record<string, string> }).permissions
    const required = workflow.jobs.required!
    const withToken = Object.entries(workflow.jobs).flatMap(([name, job]) => job.steps.filter(step => step.env?.GH_TOKEN !== undefined).map(step => `${name}: ${step.id === 'lane' ? 'lane' : step.run ?? ''}`))

    expect(workflowWide).toEqual({ contents: 'read', statuses: 'read' })
    expect(required.permissions).toEqual({ contents: 'read', actions: 'read' })
    expect(workflow.jobs[CLASSIFY_JOB]!.permissions).toEqual({ contents: 'read', actions: 'read' })
    expect(Object.entries(workflow.jobs).filter(([name, job]) => name !== 'required' && name !== CLASSIFY_JOB && job.permissions !== undefined)).toEqual([])
    expect(withToken).toEqual([`${CLASSIFY_JOB}: lane`, 'checks: pnpm exec tsx scripts/release/version-pr-guard.ts', 'required: pnpm exec tsx scripts/ci/verdict.ts'])
    expect(workflow.jobs.checks!.steps.find(step => step.run === 'pnpm exec tsx scripts/release/version-pr-guard.ts')?.env).toEqual({ GH_TOKEN: GITHUB_TOKEN_EXPRESSION })
    expect(required.steps.find(step => step.run === 'pnpm exec tsx scripts/ci/verdict.ts')?.env?.GH_TOKEN).toBe(GITHUB_TOKEN_EXPRESSION)
  })

  it('skips only the preset matrix on the fast path, gates every other job on the lane, and the docs job runs the docs build on the full and release lanes', () => {
    const fastPathOnly = Object.entries(workflow.jobs).filter(([, job]) => job.if?.includes('fast-path') === true).map(([name]) => name)
    expect(fastPathOnly.sort()).toEqual([...SKIPPED_ON_FAST_PATH].sort())
    for (const job of SKIPPED_ON_FAST_PATH)
      expect(workflow.jobs[job]!.if).toContain(`needs.${CLASSIFY_JOB}.outputs.fast-path != 'true'`)
    for (const [name, job] of Object.entries(workflow.jobs).filter(([name]) => name !== CLASSIFY_JOB && name !== 'required'))
      expect(job.if, name).toContain(`needs.${CLASSIFY_JOB}.outputs.lane == 'full'`)
    expect(workflow.jobs.docs!.if).toContain(`needs.${CLASSIFY_JOB}.outputs.lane == 'release'`)
    expect(workflow.jobs[CLASSIFY_JOB]!.outputs).toHaveProperty('fast-path')
    expect(workflow.jobs.docs!.steps.map(step => step.run ?? '')).toEqual(expect.arrayContaining(['pnpm docs:build', 'pnpm docs:pending']))
    expect(manifest.scripts['quality:steps']).toContain('pnpm docs:pending')
  })

  it('starts the preset matrix beside the quality jobs rather than after them', () => {
    const acceptanceNeeds = [workflow.jobs.acceptance!.needs].flat()
    expect([workflow.jobs.package!.needs].flat()).toEqual([CLASSIFY_JOB])
    for (const job of ['checks', 'lint', 'typecheck', 'docs']) {
      expect([workflow.jobs[job]!.needs].flat()).toEqual([CLASSIFY_JOB])
      expect(acceptanceNeeds).not.toContain(job)
    }
    expect([workflow.jobs.vitest!.needs].flat()).toEqual([CLASSIFY_JOB])
    expect(acceptanceNeeds).not.toContain('vitest')
  })

  it('names no job the fast path skips by a matrix expression, which a skipped job shows unexpanded', () => {
    const conditional = Object.values(workflow.jobs).filter(job => job.if?.includes('fast-path') === true)
    expect(conditional.length).toBeGreaterThan(0)
    for (const job of conditional)
      expect(job.name ?? '').not.toContain('matrix.')
  })

  it('selects tests only on a pull request that is not changeset-release/*, and narrows vitest only when the selection says so', () => {
    const select = workflow.jobs[CLASSIFY_JOB]!.steps.find(step => step.id === 'select')
    expect(select?.if).toContain('github.event_name == \'pull_request\'')
    expect(select?.if).toContain('!startsWith(github.head_ref, \'changeset-release/\')')
    expect(workflow.jobs[CLASSIFY_JOB]!.outputs?.full).toContain('|| \'true\'')
    const narrowing = workflow.jobs.vitest!.steps.find(step => step.env?.SELECTED_TESTS !== undefined)!
    expect(narrowing.env!.SELECTED_TESTS).toContain('needs.changes.outputs.full == \'false\'')
    expect(narrowing.env!.PASS_WITH_NO_TESTS).toContain('needs.changes.outputs.full == \'false\'')
  })

  it('classifies a renamed file by both of its paths', () => {
    expect(workflow.jobs[CLASSIFY_JOB]!.steps.map(step => step.run ?? '').join('\n')).toContain('--no-renames')
  })
})
