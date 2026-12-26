import { readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { parse } from 'yaml'

const REPO_ROOT = path.resolve(import.meta.dirname, '..', '..', '..')
const PNPM_SETUP = 'pnpm/action-setup@v6'
const NODE_SETUP = 'actions/setup-node@v7'
const PNPM_FAILED = 'steps.pnpm.outcome != \'success\''
const NODE_FAILED = 'steps.node.outcome != \'success\''
const FIRST_ATTEMPT_MINUTES = 1
const LATER_ATTEMPT_MINUTES = 2
const ATTEMPT_MINUTES = [FIRST_ATTEMPT_MINUTES, LATER_ATTEMPT_MINUTES, LATER_ATTEMPT_MINUTES, LATER_ATTEMPT_MINUTES, LATER_ATTEMPT_MINUTES]
const WORST_CASE_CHAIN_MINUTES = ATTEMPT_MINUTES.reduce((sum, minutes) => sum + minutes, 0)
const JOBS_THE_WORST_CASE_CHAIN_OUTLASTS = ['acceptance', 'changes', 'contract-bump', 'docs', 'lint', 'package', 'required', 'sandbox-list', 'typecheck', 'vitest']

interface Step { 'id'?: string, 'if'?: string, 'uses'?: string, 'timeout-minutes'?: number, 'continue-on-error'?: boolean, 'with'?: Record<string, unknown> }
interface Job { 'timeout-minutes': number, 'steps': Step[] }

const texts = ['ci.yml', 'mutations-night.yml'].map(name => readFileSync(path.join(REPO_ROOT, '.github/workflows', name), 'utf8'))
const text = texts.join('\n')
const jobs = Object.assign({}, ...texts.map(each => (parse(each) as { jobs: Record<string, Job> }).jobs)) as Record<string, Job>
const settingUp = Object.entries(jobs).filter(([, job]) => job.steps.some(step => step.uses === PNPM_SETUP))

function setupBlock(job: Job): Step[] {
  const first = job.steps.findIndex(step => step.uses === PNPM_SETUP)
  return job.steps.slice(first, first + 5)
}

describe('a slow or failed pnpm self-install on the runner retries instead of turning the gate red', () => {
  it('every pnpm/action-setup in ci.yml and mutations-night.yml belongs to a job read here', () => {
    const written = text.split('\n').filter(line => line.includes(`uses: ${PNPM_SETUP}`)).length
    const parsed = settingUp.reduce((sum, [, job]) => sum + job.steps.filter(step => step.uses === PNPM_SETUP).length, 0)
    expect(settingUp.length).toBeGreaterThan(10)
    expect(parsed).toBe(written)
  })

  it.each(settingUp)('%s bounds the first pnpm install and lets it fail, well inside the job timeout', (_, job) => {
    const [first] = setupBlock(job)
    expect(first).toMatchObject({ 'id': 'pnpm', 'uses': PNPM_SETUP, 'timeout-minutes': FIRST_ATTEMPT_MINUTES, 'continue-on-error': true })
    expect(first!.if).toBeUndefined()
    expect(first!['timeout-minutes']).toBeLessThan(job['timeout-minutes'])
  })

  it.each(settingUp)('%s installs pnpm again, bounded and able to fail the job, only when the first install failed', (_, job) => {
    const [, retry] = setupBlock(job)
    expect(retry).toMatchObject({ uses: PNPM_SETUP, if: PNPM_FAILED })
    expect(retry!['timeout-minutes']).toBeGreaterThan(0)
    expect(retry!['continue-on-error']).toBeUndefined()
  })

  it.each(settingUp)('%s lets setup-node with cache: pnpm fail once, then reinstalls pnpm and sets Node up again with the same inputs', (_, job) => {
    const [, , node, pnpmAgain, nodeAgain] = setupBlock(job)
    expect(node).toMatchObject({ 'id': 'node', 'uses': NODE_SETUP, 'continue-on-error': true, 'with': { cache: 'pnpm' } })
    expect(node!.if).toBeUndefined()
    expect(node!['timeout-minutes']).toBeGreaterThan(0)
    expect(pnpmAgain).toMatchObject({ uses: PNPM_SETUP, if: NODE_FAILED })
    expect(pnpmAgain!['timeout-minutes']).toBeGreaterThan(0)
    expect(pnpmAgain!['continue-on-error']).toBeUndefined()
    expect(nodeAgain).toMatchObject({ uses: NODE_SETUP, if: NODE_FAILED, with: node!.with })
    expect(nodeAgain!['timeout-minutes']).toBeGreaterThan(0)
    expect(nodeAgain!['continue-on-error']).toBeUndefined()
  })

  it.each(settingUp)('%s bounds every setup attempt at its pinned minutes, each well inside the job timeout', (_, job) => {
    const minutes = setupBlock(job).map(step => step['timeout-minutes'])
    expect(minutes).toEqual(ATTEMPT_MINUTES)
    for (const attempt of minutes)
      expect(attempt).toBeLessThan(job['timeout-minutes'])
  })

  it('the worst-case setup chain fits inside every job timeout except the jobs named as outlasted', () => {
    const chainSum = (job: Job): number => setupBlock(job).reduce((sum, step) => sum + (step['timeout-minutes'] ?? 0), 0)
    const outlasted = settingUp.filter(([, job]) => chainSum(job) >= job['timeout-minutes']).map(([name]) => name).sort()
    expect(settingUp.map(([, job]) => chainSum(job))).toEqual(settingUp.map(() => WORST_CASE_CHAIN_MINUTES))
    expect(outlasted).toEqual(JOBS_THE_WORST_CASE_CHAIN_OUTLASTS)
  })

  it.each(settingUp)('%s has no pnpm or Node setup outside that one guarded block', (_, job) => {
    const block = new Set(setupBlock(job))
    const stray = job.steps.filter(step => !block.has(step) && (step.uses === PNPM_SETUP || step.uses === NODE_SETUP))
    expect(stray).toEqual([])
  })
})
