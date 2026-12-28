import { readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { parse } from 'yaml'

const REPO_ROOT = path.resolve(import.meta.dirname, '..', '..', '..')
const INSTALL = 'pnpm install --frozen-lockfile'
const INSTALL_FAILED = 'steps.install.outcome != \'success\''
const ATTEMPT_MINUTES = 2
const JOBS_THAT_INSTALL = ['browser', 'changes', 'checks', 'contract-bump', 'docs', 'lint', 'mutations', 'night', 'package', 'required', 'sandbox-list', 'typecheck', 'vitest']

interface Step { 'id'?: string, 'if'?: string, 'uses'?: string, 'run'?: string, 'timeout-minutes'?: number, 'continue-on-error'?: boolean }
interface Job { 'timeout-minutes': number, 'steps': Step[] }

const texts = ['ci.yml', 'mutations-night.yml'].map(name => readFileSync(path.join(REPO_ROOT, '.github/workflows', name), 'utf8'))
const text = texts.join('\n')
const jobs = Object.assign({}, ...texts.map(each => (parse(each) as { jobs: Record<string, Job> }).jobs)) as Record<string, Job>
const installing = Object.entries(jobs).filter(([, job]) => job.steps.some(step => step.run === INSTALL))

function installBlock(job: Job): Step[] {
  const first = job.steps.findIndex(step => step.run === INSTALL)
  return job.steps.slice(first, first + 2)
}

describe('a hung or failed pnpm install on the runner retries instead of turning the gate red', () => {
  it('every frozen-lockfile install in ci.yml and mutations-night.yml belongs to a job read here', () => {
    const written = text.split('\n').filter(line => line.includes(`run: ${INSTALL}`)).length
    const parsed = installing.reduce((sum, [, job]) => sum + job.steps.filter(step => step.run === INSTALL).length, 0)
    expect(installing.map(([name]) => name).sort()).toEqual(JOBS_THAT_INSTALL)
    expect(parsed).toBe(written)
  })

  it.each(installing)('%s bounds the first install and lets it fail, well inside the job timeout', (_, job) => {
    const [first] = installBlock(job)
    expect(first).toMatchObject({ 'id': 'install', 'run': INSTALL, 'timeout-minutes': ATTEMPT_MINUTES, 'continue-on-error': true })
    expect(first!.if).toBeUndefined()
    expect(first!['timeout-minutes']! * 2).toBeLessThan(job['timeout-minutes'])
  })

  it.each(installing)('%s installs again, bounded and able to fail the job, only when the first install failed or timed out', (_, job) => {
    const [, retry] = installBlock(job)
    expect(retry).toMatchObject({ 'run': INSTALL, 'if': INSTALL_FAILED, 'timeout-minutes': ATTEMPT_MINUTES })
    expect(retry!.id).toBeUndefined()
    expect(retry!['continue-on-error']).toBeUndefined()
  })

  it.each(installing)('%s runs the install exactly twice, the guarded pair and nowhere else', (_, job) => {
    const block = new Set(installBlock(job))
    const stray = job.steps.filter(step => !block.has(step) && step.run?.includes('pnpm install'))
    expect(stray).toEqual([])
  })

  it.each(installing)('%s installs only after pnpm and Node are set up', (_, job) => {
    const install = job.steps.findIndex(step => step.run === INSTALL)
    const setups = job.steps.flatMap((step, index) => step.uses === 'actions/setup-node@v7' ? [index] : [])
    expect(setups.length).toBeGreaterThan(0)
    expect(install).toBeGreaterThan(Math.max(...setups))
  })
})
