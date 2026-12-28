import type { SpawnSyncReturns } from 'node:child_process'
import type { Invocation, Refusal, SessionSpec } from '../../ports/client/contract.js'
import type { ConsumerSmokeOptions, ConsumerSmokeParts, RoleSession, SmokeRole, SmokeRun, SmokeSetting, SmokeStep, StepRecord } from '../../release/consumer-smoke.js'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import process from 'node:process'
import { describe, expect, it, vi } from 'vitest'
import { CAPABILITY_SANDBOX_RULES } from '../../../src/client-record.js'
import { readShiftGate } from '../../../src/manifest.js'
import { BUS_DB_VARIABLE, busDirOf } from '../../core/layout/bus-path.js'
import { policyOf, ROLE_CONTRACTS } from '../../policy/role-contract.js'
import { claudeAdapterWith } from '../../ports/client/claude/adapter.js'
import { CONFIG_DIR_VARIABLE, transcriptFile } from '../../ports/client/claude/transcript.js'
import { InMemoryGh } from '../../ports/gh.js'
import { settingsFlag, shiftSettings } from '../../ports/shift-settings.js'
import {
  baseBranchOf,
  CARD_SESSION_ROLE,
  cardBranchOf,
  CLAIMED_CAPABILITIES,
  consumerSmoke,
  consumerSmokeArgsOf,
  defaultSmokeRecord,
  MACHINE_SMOKE_PARTS,
  OPTIONAL_CAPABILITIES,
  packedCheckoutOf,
  postSmokeStatus,
  prepareConsumer,
  recordSmokeTrust,
  runSmoke,
  SMOKE_ROLES,
  smokeAndPost,
  smokePlan,
  smokeRootBeside,
  smokeRootsOf,
  smokeSessionPaths,
  smokeStatus,
  smokeVerdict,
  STATUS_DESCRIPTION_LIMIT,
} from '../../release/consumer-smoke.js'
import {
  AdapterRoleSession,
  answerOwnerQuestionOf,
  headlessArgs,
  NO_DOMAINS_LINE,
  OUTSIDE_SANDBOX,
  sandboxHostsOf,
  sessionPrompt,
  sessionPromptHead,
  sessionTranscript,
  withSandboxHosts,
} from '../../release/smoke-client.js'
import { failureReasonOf, READING_DEFECT, recordsOfTranscript } from '../../release/smoke-transcript.js'
import { SMOKE_STATUS_CONTEXT } from '../../release/version-pr-guard.js'

const HEAD = '0123456789abcdef0123456789abcdef01234567'

const RUN = 'run00001'

const SETTING: SmokeSetting = { head: HEAD, run: RUN, browserLab: '/opt/construct/bin/browser-lab', url: 'https://example.com', remote: 'https://github.com/o/scratch.git', ghRepo: 'o/scratch', secondClient: role => `second-client exec -C /scratch/trees/${role} ok` }

const SMOKE_OPTIONS: ConsumerSmokeOptions = { head: HEAD, scratchRepo: 'o/scratch', remote: SETTING.remote, browserLab: SETTING.browserLab, url: SETTING.url, checkout: '/factory/checkout', preset: 'node-backend', out: null }

const REPOSITORY_ROOT = path.resolve(import.meta.dirname, '../../..')

type Outcome = Pick<StepRecord, 'exit' | 'output'>

class StubSession implements RoleSession {
  readonly asked: { role: SmokeRole, steps: SmokeStep[] }[] = []

  constructor(private readonly outcome: (step: SmokeStep) => Outcome | null = () => ({ exit: 0, output: 'ok' })) {}

  run(role: SmokeRole, steps: SmokeStep[]): StepRecord[] {
    this.asked.push({ role, steps })
    return steps.flatMap((step) => {
      const outcome = this.outcome(step)
      return outcome === null ? [] : [{ ...step, ...outcome }]
    })
  }
}

function recordIn(run: SmokeRun, role: SmokeRole, capability: string): StepRecord | undefined {
  return run.records.find(entry => entry.role === role && entry.capability === capability)
}

describe('the consumer smoke runs the first step of every claimed capability in each role', () => {
  it('the consumer smoke records the exit and output of the first step of every claimed capability in each role', () => {
    const session = new StubSession(step => ({ exit: 0, output: `${step.role} ${step.capability} said ok` }))

    const run = runSmoke(HEAD, smokePlan(SETTING), session)

    expect(session.asked.map(asked => asked.role)).toEqual([...SMOKE_ROLES])
    for (const role of SMOKE_ROLES) {
      for (const capability of CLAIMED_CAPABILITIES)
        expect(recordIn(run, role, capability), `${role} ${capability}`).toMatchObject({ exit: 0, output: `${role} ${capability} said ok` })
      expect(recordIn(run, role, 'browser-lab')?.command).toBe(`node /opt/construct/bin/browser-lab page https://example.com --shot smoke-shots/${role}.png`)
      expect(recordIn(run, role, 'codex-exec')?.command).toBe(`second-client exec -C /scratch/trees/${role} ok`)
      expect(recordIn(run, role, 'gh-read')?.command).toBe('gh repo view o/scratch --json name')
      expect(recordIn(run, role, 'git-commit')?.command).toMatch(/^git commit /)
    }
    expect(run.verdict.passed).toBe(true)
    expect(smokeStatus(run)).toMatchObject({ state: 'success', context: SMOKE_STATUS_CONTEXT })
  })

  it('refuses a browser-lab that is not the installed absolute path', () => {
    expect(() => smokePlan({ ...SETTING, browserLab: 'browser-lab' })).toThrow(/installed absolute path/)
  })

  it('records a step the session never returned as not run, and the run is red', () => {
    const run = runSmoke(HEAD, smokePlan(SETTING), new StubSession(step => step.role === 'review' && step.capability === 'gh-read' ? null : { exit: 0, output: 'ok' }))

    expect(recordIn(run, 'review', 'gh-read')).toMatchObject({ exit: null })
    expect(run.verdict.passed).toBe(false)
    expect(run.verdict.lines.join('\n')).toContain('review: gh-read did not run')
  })
})

describe('a red smoke names what to fix', () => {
  it('a capability whose first step failed in a role is named with that role in the red verdict', () => {
    const session = new StubSession((step) => {
      if (step.role === 'window' && step.capability === 'browser-lab')
        return { exit: 1, output: 'error: the browser is not installed\nmore' }
      if (step.role === 'answer' && step.capability === 'git-commit')
        return { exit: null, output: 'Permission to use Bash has been denied' }
      return { exit: 0, output: 'ok' }
    })

    const run = runSmoke(HEAD, smokePlan(SETTING), session)

    expect(run.verdict.passed).toBe(false)
    const text = run.verdict.lines.join('\n')
    expect(text).toContain('window: browser-lab exited 1 — error: the browser is not installed')
    expect(text).toContain('answer: git-commit did not run — Permission to use Bash has been denied')
    expect(text).not.toContain('launch:')
    expect(smokeStatus(run)).toEqual({ state: 'failure', context: SMOKE_STATUS_CONTEXT, description: 'red: answer git-commit, window browser-lab' })
  })
})

describe('codex is optional in the smoke', () => {
  const LIMIT = 'You\'ve hit your usage limit. Try again at Jan 9th, 2027.'
  const limited = `Exit code 1\n{"type":"thread.started","thread_id":"t"}\n{"type":"error","message":"Reconnecting... 1/5"}\n{"type":"turn.failed","error":{"message":"${LIMIT}"}}`
  const runWith = (codexOutcome: Outcome | null, others: (step: SmokeStep) => Outcome = () => ({ exit: 0, output: 'ok' })): SmokeRun =>
    runSmoke(HEAD, smokePlan(SETTING), new StubSession(step => step.capability === 'codex-exec' ? codexOutcome : others(step)))
  const NOTED = { state: 'success', context: SMOKE_STATUS_CONTEXT, description: '14 steps green in launch, answer, review, window; codex-exec not checked in launch, answer, review, window' }

  it('the one optional capability is codex-exec, and it is still asked of every role', () => {
    expect(OPTIONAL_CAPABILITIES).toEqual(['codex-exec'])
    expect(smokePlan(SETTING).filter(step => step.capability === 'codex-exec').map(step => step.role)).toEqual([...SMOKE_ROLES])
  })

  it('codex-exec refused by its usage limit in every role leaves the smoke green and shows the reason', () => {
    const run = runWith({ exit: 1, output: limited })

    expect(smokeStatus(run)).toEqual(NOTED)
    expect(smokeStatus(run).description.length).toBeLessThanOrEqual(STATUS_DESCRIPTION_LIMIT)
    expect(run.verdict.passed).toBe(true)
    expect(run.verdict.lines).toHaveLength(1 + SMOKE_ROLES.length)
    for (const [index, role] of SMOKE_ROLES.entries())
      expect(run.verdict.lines[index + 1]).toContain(`${role}: codex-exec exited 1 — ${LIMIT} (`)
  })

  it.each([
    ['the last event that reports a failure', limited, LIMIT],
    ['an error line under a banner', `Exit code 1\nOpenAI Codex\nERROR: ${LIMIT}`, `ERROR: ${LIMIT}`],
    ['plain text with no error mark', `Exit code 1\nOpenAI Codex\n${LIMIT}`, `OpenAI Codex ${LIMIT}`],
    ['a failed turn with no text', 'Exit code 1\n{"type":"turn.failed"}', '{"type":"turn.failed"}'],
    ['an exit code alone', 'Exit code 1', 'Exit code 1'],
    ['nothing', '', 'no output'],
  ])('the reason of a failure is read from %s', (_, output, reason) => {
    expect(failureReasonOf(output)).toBe(reason)
  })

  it('a required step that failed beside codex-exec decides the status and is named first', () => {
    const run = runWith({ exit: 1, output: limited }, step => step.role === 'answer' && step.capability === 'git-commit' ? { exit: 1, output: 'refused' } : { exit: 0, output: 'ok' })

    expect(smokeStatus(run)).toMatchObject({ state: 'failure', description: 'red: answer git-commit' })
    expect(run.verdict.passed).toBe(false)
    expect(run.verdict.lines[0]).toContain('1 of 14 required steps failed')
    expect(run.verdict.lines[1]).toContain('answer: git-commit exited 1 — refused')
    expect(run.verdict.lines.slice(2).every(text => text.includes('codex-exec') && text.includes(LIMIT))).toBe(true)
  })

  it('codex-exec with no program on the machine is a noted success, not an error', () => {
    const run = runWith({ exit: 127, output: 'Exit code 127\nzsh: command not found: codex' })

    expect(smokeStatus(run)).toEqual(NOTED)
    expect(run.verdict.lines[1]).toContain('launch: codex-exec exited 127 — zsh: command not found: codex')
  })

  it.each<[string, Outcome | null]>([
    ['never started', { exit: null, output: 'the session never ran this command' }],
    ['was denied', { exit: null, output: 'Permission to use Bash has been denied' }],
    ['left no record', null],
    ['printed only its exit code', { exit: 1, output: 'Exit code 1' }],
  ])('codex-exec that %s is a noted success', (_, outcome) => {
    const run = runWith(outcome)

    expect(smokeStatus(run)).toEqual(NOTED)
    expect(run.verdict.passed).toBe(true)
    expect(run.verdict.lines[1]).toContain(outcome?.output ?? 'the session returned no record of this step')
  })

  it('a second client that refuses to build its command is a noted success, and the session is not asked for it', () => {
    const session = new StubSession()
    const secondClient = (): string => {
      throw new Error('the second client refused its first step: no review')
    }

    const run = runSmoke(HEAD, smokePlan({ ...SETTING, secondClient }), session)

    expect(smokeStatus(run)).toEqual(NOTED)
    expect(run.verdict.lines[1]).toContain('the second client refused its first step: no review')
    expect(session.asked.flatMap(asked => asked.steps).some(step => step.capability === 'codex-exec')).toBe(false)
  })
})

describe('a red of the environment or of the reader is told apart from a red of the candidate', () => {
  const statusWith = (outcome: (step: SmokeStep) => Outcome | null): ReturnType<typeof smokeStatus> => smokeStatus(runSmoke(HEAD, smokePlan(SETTING), new StubSession(step => outcome(step) ?? { exit: 0, output: 'ok' })))
  const missingTool: Outcome = { exit: 127, output: 'Exit code 127\nzsh: command not found: node' }

  it('a missing tool posts error and names the capability, not failure', () => {
    expect(statusWith(step => step.capability === 'browser-lab' ? missingTool : null)).toEqual({ state: 'error', context: SMOKE_STATUS_CONTEXT, description: 'environment: browser-lab tool missing (exit 127)' })
  })

  it('a step that never ran and a record that was not read post error, each capability beside its cause', () => {
    const status = statusWith((step) => {
      if (step.role === 'review' && step.capability !== 'codex-exec')
        return { exit: null, output: 'the session never ran this command — the session exited 1: no credit' }
      return step.role === 'window' && step.capability === 'gh-read' ? { exit: null, output: `${READING_DEFECT} — the session ended saying: ok` } : null
    })

    expect(status).toEqual({ state: 'error', context: SMOKE_STATUS_CONTEXT, description: 'environment: browser-lab, gh-read, git-commit never ran; gh-read record not read' })
  })

  it('one capability that ran and failed beside a missing tool still posts failure', () => {
    const missing = (step: SmokeStep): Outcome | null => step.capability === 'browser-lab' ? missingTool : null
    const status = statusWith(step => step.capability === 'git-push' ? { exit: 1, output: 'Exit code 1\nrejected' } : missing(step))

    expect(status.state).toBe('failure')
    expect(status.description).toContain('launch git-push')
    expect(statusWith(missing).state).toBe('error')
  })

  it('a step the client denied is a red of the candidate, not of the environment', () => {
    expect(statusWith(step => step.role === 'answer' && step.capability === 'git-commit' ? { exit: null, output: 'Permission to use Bash has been denied' } : null).state).toBe('failure')
  })

  it('a git push that printed a fatal line is failed even when the call reported no error', () => {
    for (const refusal of ['error: could not lock config file .git/config: Operation not permitted', 'fatal: unable to access the remote']) {
      const session: RoleSession = {
        run: (_, steps) => recordsOfTranscript(steps, steps.flatMap((step, index) => [bashUse(`t${index}`, step.command), bashResult(`t${index}`, step.capability === 'git-push' ? `To github.com:o/scratch.git\n${refusal}\ndone` : 'no fatal: or error: at the start of this line')]).join('\n')),
      }

      const run = runSmoke(HEAD, smokePlan(SETTING), session)

      expect(recordIn(run, CARD_SESSION_ROLE, 'git-push')).toMatchObject({ exit: null })
      expect(run.records.filter(record => record.exit !== 0)).toHaveLength(1)
      expect(run.verdict.lines[1]).toContain(`launch: git-push was refused by git — ${refusal} (git push`)
      expect(smokeStatus(run)).toEqual({ state: 'failure', context: SMOKE_STATUS_CONTEXT, description: 'red: launch git-push' })
    }
  })
})

describe('the card session commits and opens a pull request', () => {
  it('the consumer smoke card session makes a commit and opens a pull request in its card branch', () => {
    const session = new StubSession(step => ({ exit: 0, output: step.capability === 'pull-request' ? 'https://github.com/o/scratch/pull/7' : 'ok' }))

    const run = runSmoke(HEAD, smokePlan(SETTING), session)

    const card = run.records.filter(entry => entry.role === CARD_SESSION_ROLE).map(entry => entry.capability)
    expect(card.indexOf('git-commit')).toBeLessThan(card.indexOf('git-push'))
    expect(card.indexOf('git-push')).toBeLessThan(card.indexOf('pull-request'))
    const branch = cardBranchOf(HEAD, RUN, CARD_SESSION_ROLE)
    expect(recordIn(run, CARD_SESSION_ROLE, 'git-push')).toMatchObject({ exit: 0, command: `git push origin ${branch}` })
    expect(recordIn(run, CARD_SESSION_ROLE, 'pull-request')).toMatchObject({ exit: 0, output: 'https://github.com/o/scratch/pull/7' })
    expect(recordIn(run, CARD_SESSION_ROLE, 'pull-request')?.command).toContain(`--base ${baseBranchOf(HEAD, RUN)} --head ${branch}`)
    expect(run.records.filter(entry => entry.role !== CARD_SESSION_ROLE && entry.capability === 'pull-request')).toEqual([])
  })

  it('the git-push command of the smoke plan carries no -u', () => {
    const pushes = smokePlan(SETTING).filter(step => step.capability === 'git-push').map(step => step.command)

    expect(pushes).toEqual([`git push origin ${cardBranchOf(HEAD, RUN, CARD_SESSION_ROLE)}`])
  })

  it('a card session whose commit is refused leaves the pull request red, naming the card role', () => {
    const gitSteps = new Set(['git-commit', 'git-push', 'pull-request'])
    const run = runSmoke(HEAD, smokePlan(SETTING), new StubSession(step => step.role === CARD_SESSION_ROLE && gitSteps.has(step.capability) ? { exit: 128, output: 'fatal: Unable to create index.lock: Operation not permitted' } : { exit: 0, output: 'ok' }))

    const text = run.verdict.lines.join('\n')
    expect(text).toContain('launch: git-commit exited 128')
    expect(text).toContain('launch: pull-request exited 128')
  })
})

function line(value: unknown): string {
  return JSON.stringify(value)
}

function bashUse(id: string, command: string): string {
  return line({ type: 'assistant', message: { content: [{ type: 'tool_use', id, name: 'Bash', input: { command } }] } })
}

function bashResult(id: string, content: unknown, isError = false): string {
  return line({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: id, content, is_error: isError }] } })
}

const spawned = (stdout: string): SpawnSyncReturns<string> => ({ pid: 1, output: [], stdout, stderr: '', status: 0, signal: null })

function specsOfRoles(treeOf: (role: SmokeRole) => string): Map<SmokeRole, SessionSpec> {
  const specs = new Map<SmokeRole, SessionSpec>()
  const session = new AdapterRoleSession(treeOf, {
    sessionId: () => 'session-1',
    invocationOf: (spec) => {
      specs.set(spec.role as SmokeRole, spec)
      return { command: 'client-bin', args: ['-p'], env: {}, stdin: spec.prompt }
    },
    spawn: () => spawned(''),
    transcriptOf: () => '',
  })
  for (const role of SMOKE_ROLES)
    session.run(role, smokePlan(SETTING).filter(step => step.role === role))
  return specs
}

describe('the smoke starts each card role with the policy the product builds', () => {
  it('the smoke starts every role with the policy of its contract', () => {
    const tree = REPOSITORY_ROOT
    const place = { gateCommands: readShiftGate(tree).prepush, files: { 'question-file': answerOwnerQuestionOf(tree) } }

    const specs = specsOfRoles(() => tree)

    for (const role of SMOKE_ROLES) {
      const { policy } = specs.get(role)!
      const { profile, mcpOff } = ROLE_CONTRACTS[role].rights
      expect(policy, role).toEqual(policyOf(role, place))
      expect({ profile: policy.profile, mcpOff: policy.mcpOff }, role).toEqual({ profile, mcpOff })
      expect(policy.writePaths, role).toEqual(role === 'answer' ? [answerOwnerQuestionOf(tree)] : [])
    }
  })

  it('the smoke starts the launch and answer sessions with the sandboxed policy the product launch paths build', () => {
    const tree = REPOSITORY_ROOT
    const gate = readShiftGate(tree)

    const specs = specsOfRoles(() => tree)

    expect(gate.prepush.length).toBeGreaterThan(0)
    for (const role of ['launch', 'answer'] as const) {
      expect(specs.get(role)!.policy.profile, role).toBe('sandboxed')
      expect(specs.get(role)!.policy.gateCommands, role).toEqual(gate.prepush)
      expect(specs.get(role)!.policy.mcpOff, role).toBe(true)
    }
  })
})

describe('the smoke posts its verdict as a commit status', () => {
  const posted = (status: ReturnType<typeof smokeStatus>): string[] => {
    const gh = new InMemoryGh(() => '{}')
    postSmokeStatus('o/r', HEAD, status, gh.port())
    return gh.calls[0]!.args
  }

  it('postSmokeStatus posts failure for a red smoke with a description of at most 140 characters', () => {
    const run = runSmoke(HEAD, smokePlan(SETTING), new StubSession(() => ({ exit: 1, output: 'refused' })))

    const args = posted(smokeStatus(run))

    expect(args.slice(0, 4)).toEqual(['api', '--method', 'POST', `repos/o/r/statuses/${HEAD}`])
    expect(args).toContain('state=failure')
    expect(args).not.toContain('state=success')
    expect(args).toContain(`context=${SMOKE_STATUS_CONTEXT}`)
    const description = args.find(arg => arg.startsWith('description='))!.slice('description='.length)
    expect(STATUS_DESCRIPTION_LIMIT).toBe(140)
    expect(description.length).toBeLessThanOrEqual(140)
    expect(description.length).toBeGreaterThan(100)
    expect(description.startsWith('red: launch browser-lab')).toBe(true)
    expect(smokeStatus(run).description.length).toBeLessThanOrEqual(140)
    expect(posted({ state: 'failure', context: SMOKE_STATUS_CONTEXT, description: 'x'.repeat(300) })).toContain(`description=${'x'.repeat(140)}`)
  })

  it('postSmokeStatus posts success only for a green smoke', () => {
    const run = runSmoke(HEAD, smokePlan(SETTING), new StubSession())

    expect(posted(smokeStatus(run))).toContain('state=success')
  })

  it('a smoke with no step recorded is not green', () => {
    expect(smokeStatus({ head: HEAD, records: [], verdict: { passed: true, lines: [] } }).state).toBe('failure')
    for (const exit of [0, 1]) {
      const records = smokePlan(SETTING).filter(step => step.capability === 'codex-exec').map(step => ({ ...step, exit, output: 'ok' }))
      const verdict = smokeVerdict(records)
      expect(verdict.passed).toBe(false)
      expect(verdict.lines[0]).toBe('consumer smoke red: no required step ran.')
      expect(smokeStatus({ head: HEAD, records, verdict })).toMatchObject({ state: 'failure', description: 'red: no required step ran' })
    }
  })

  it('smokeAndPost runs the smoke as a function and posts its verdict on the head it was given', () => {
    const root = mkdtempSync(path.join(tmpdir(), 'consumer-smoke-function-'))
    const prepared: string[] = []
    const prepare = (head: string): (role: SmokeRole) => string => {
      prepared.push(head)
      return role => path.join(root, role)
    }
    const parts: ConsumerSmokeParts = { root: () => root, install: (_, at) => path.join(at, 'prefix', 'bin', 'construct'), prepare, sessionOf: () => new StubSession(), secondClientOf: () => role => `second ${role}` }
    const gh = new InMemoryGh(() => '{}')

    const { smoke, out } = smokeAndPost(SMOKE_OPTIONS, 'o/r', parts, gh.port())

    expect(prepared).toEqual([HEAD])
    expect(smoke.verdict.passed).toBe(true)
    expect(out).toBe(defaultSmokeRecord(root))
    expect(existsSync(out)).toBe(true)
    expect(gh.calls.map(call => call.args[3])).toEqual([`repos/o/r/statuses/${HEAD}`])
    expect(gh.calls[0]!.args).toContain('state=success')
  })

  it('keeps the consumer and role trees at fixed paths under the smoke directory', () => {
    const busPath = path.join(mkdtempSync(path.join(tmpdir(), 'consumer-smoke-bus-')), 'bus.db')
    const configDir = mkdtempSync(path.join(tmpdir(), 'consumer-smoke-client-'))
    vi.stubEnv(BUS_DB_VARIABLE, busPath)
    vi.stubEnv(CONFIG_DIR_VARIABLE, configDir)
    try {
      const first = MACHINE_SMOKE_PARTS.root()
      writeFileSync(path.join(first, 'left-by-the-last-run'), '')
      const second = MACHINE_SMOKE_PARTS.root()

      expect(first).toBe(path.join(busDirOf(busPath), 'smoke', 'consumer-smoke'))
      expect(path.dirname(first)).toBe(smokeRootsOf(busPath))
      expect(second).toBe(first)
      expect(readdirSync(second)).toEqual([])
      expect(smokeSessionPaths(first)).toEqual([path.join(first, 'consumer'), ...SMOKE_ROLES.map(role => path.join(first, 'trees', role))])
      expect(smokeRootBeside(busPath)).toBe(first)
    }
    finally {
      vi.unstubAllEnvs()
    }
  })

  it('records the trust dialog only for missing fixed smoke paths and touches no other key', () => {
    const configFile = path.join(mkdtempSync(path.join(tmpdir(), 'consumer-smoke-trust-')), '.claude.json')
    const [trusted, kept, fresh] = smokeSessionPaths('/smoke/consumer-smoke')
    const before = { numStartups: 7, projects: { [trusted!]: { hasTrustDialogAccepted: true, allowedTools: ['x'] }, [kept!]: { allowedTools: ['y'] }, '/elsewhere': { hasTrustDialogAccepted: false } } }
    writeFileSync(configFile, JSON.stringify(before))

    const written = recordSmokeTrust([trusted!, kept!, fresh!], configFile)

    expect(written).toEqual([kept, fresh])
    const after = JSON.parse(readFileSync(configFile, 'utf8')) as typeof before & { projects: Record<string, unknown> }
    expect(after.numStartups).toBe(7)
    expect(after.projects[trusted!]).toEqual(before.projects[trusted!])
    expect(after.projects[kept!]).toEqual({ allowedTools: ['y'], hasTrustDialogAccepted: true })
    expect(after.projects[fresh!]).toEqual({ hasTrustDialogAccepted: true })
    expect(after.projects['/elsewhere']).toEqual({ hasTrustDialogAccepted: false })
    expect(readdirSync(path.dirname(configFile))).toEqual(['.claude.json'])
    const unchanged = readFileSync(configFile, 'utf8')
    expect(recordSmokeTrust([trusted!, kept!, fresh!], configFile)).toEqual([])
    expect(readFileSync(configFile, 'utf8')).toBe(unchanged)
  })

  it('never passes allowed domains to a command outside the sandbox', () => {
    const plan = smokePlan(SETTING)
    const outside = plan.filter(step => OUTSIDE_SANDBOX.has(step.capability))
    const settingsOf = (invocation: Invocation): { sandbox: { network: { allowedDomains: string[] } } } => JSON.parse(invocation.args[invocation.args.indexOf('--settings') + 1]!) as { sandbox: { network: { allowedDomains: string[] } } }

    const domains = settingsOf(withSandboxHosts({ command: 'client-bin', args: [], env: {}, stdin: null }, sandboxHostsOf(plan))).sandbox.network.allowedDomains
    const outsideHosts = [...new Set(outside.flatMap(step => step.hosts))]

    expect([...new Set(outside.map(step => step.capability))]).toEqual(['browser-lab', 'codex-exec'])
    expect(outsideHosts).toEqual(expect.arrayContaining(['example.com', 'api.openai.com']))
    expect(domains.filter(host => outsideHosts.includes(host))).toEqual([])
    expect(domains).toEqual(['api.github.com', 'github.com'])
    expect(sessionPrompt(outside)).toContain(NO_DOMAINS_LINE)
    expect(NO_DOMAINS_LINE).toContain('allowed_domains')
  })

  it('drops an allowed domain the product passed that is not a host name, and keeps the hosts that are', () => {
    const passed = { sandbox: { network: { allowedDomains: ['kept.example', 42, null] } } }
    const reached = withSandboxHosts({ command: 'client-bin', args: ['--settings', JSON.stringify(passed)], env: {}, stdin: null }, ['api.github.com'])
    const settings = JSON.parse(reached.args[reached.args.indexOf('--settings') + 1]!) as { sandbox: { network: { allowedDomains: unknown[] } } }
    expect(settings.sandbox.network.allowedDomains).toEqual(['kept.example', 'api.github.com'])
  })

  it('posts the status to the repository of the checkout and marks a failed post failure', () => {
    const refused = new InMemoryGh(args => args.includes('state=success') ? { status: 1, stdout: '', stderr: 'HTTP 422: Validation Failed' } : '{}')

    expect(() => postSmokeStatus('owner/product', HEAD, { state: 'success', context: SMOKE_STATUS_CONTEXT, description: 'ok' }, refused.port({ attempts: 1 }))).toThrow(/HTTP 422/)
    expect(refused.calls.map(call => call.args[3])).toEqual([`repos/owner/product/statuses/${HEAD}`, `repos/owner/product/statuses/${HEAD}`])
    expect(refused.calls[1]!.args).toContain('state=failure')
    expect(refused.calls[1]!.args.find(arg => arg.startsWith('description='))).toContain('HTTP 422')

    const placeholder = new InMemoryGh(() => '{}')
    expect(() => postSmokeStatus('{owner}/{repo}', HEAD, { state: 'success', context: SMOKE_STATUS_CONTEXT, description: 'ok' }, placeholder.port())).toThrow(/explicit owner\/name/)
    expect(placeholder.calls).toEqual([])
  })

  it('the consumer smoke removes its consumer folder after a run that throws', () => {
    const made: string[] = []
    const root = (): string => {
      const folder = mkdtempSync(path.join(tmpdir(), 'consumer-smoke-removed-'))
      made.push(folder)
      return folder
    }
    const throwing: RoleSession = {
      run: () => {
        throw new Error('the launch session threw')
      },
    }
    const throws: ConsumerSmokeParts = { root, install: (_, at) => path.join(at, 'prefix', 'bin', 'construct'), prepare: () => role => path.join(made.at(-1)!, role), sessionOf: () => throwing, secondClientOf: () => role => role }
    const fails: ConsumerSmokeParts = { ...throws, sessionOf: () => new StubSession(() => ({ exit: 1, output: 'refused' })) }
    const passes: ConsumerSmokeParts = { ...throws, sessionOf: () => new StubSession() }

    expect(() => consumerSmoke(SMOKE_OPTIONS, throws)).toThrow('the launch session threw')
    expect(consumerSmoke(SMOKE_OPTIONS, fails).smoke.verdict.passed).toBe(false)
    expect(consumerSmoke(SMOKE_OPTIONS, passes).smoke.verdict.passed).toBe(true)

    expect(made).toHaveLength(3)
    for (const folder of made)
      expect(existsSync(folder), folder).toBe(false)
  })

  it('smokeAndPost posts error when the smoke cannot finish, so the head does not stay pending', () => {
    const fails = (): never => {
      throw new Error('construct init failed')
    }
    const parts: ConsumerSmokeParts = { root: () => mkdtempSync(path.join(tmpdir(), 'consumer-smoke-error-')), install: (_, at) => path.join(at, 'prefix', 'bin', 'construct'), prepare: fails, sessionOf: () => new StubSession(), secondClientOf: () => role => role }
    const gh = new InMemoryGh(() => '{}')

    expect(() => smokeAndPost(SMOKE_OPTIONS, 'o/r', parts, gh.port())).toThrow('construct init failed')
    expect(gh.calls[0]!.args).toContain('state=error')
    expect(gh.calls[0]!.args).toContain('description=the smoke did not finish: construct init failed')
    expect(() => smokeAndPost(SMOKE_OPTIONS, null, parts, gh.port())).toThrow('construct init failed')
    expect(gh.calls).toHaveLength(1)
  })

  it('throws when the status could not be posted', () => {
    const gh = new InMemoryGh(() => ({ status: 1, stdout: '', stderr: 'HTTP 404' }))

    expect(() => postSmokeStatus('o/r', HEAD, { state: 'success', context: SMOKE_STATUS_CONTEXT, description: 'ok' }, gh.port({ attempts: 1 }))).toThrow(/was not posted/)
  })
})

describe('a live session transcript becomes the step records', () => {
  const steps: SmokeStep[] = smokePlan(SETTING).filter(step => step.role === 'review')

  it('reads the exit and output of each Bash call that ran a planned command', () => {
    const [shot, codex, gh] = steps
    const transcript = [
      line({ type: 'system', subtype: 'init' }),
      bashUse('a', shot!.command),
      bashResult('a', 'saved smoke-shots/review.png'),
      bashUse('b', codex!.command),
      bashResult('b', 'Exit code 2\nnot logged in', true),
      bashUse('c', gh!.command),
      bashResult('c', 'Permission to use Bash has been denied.', true),
      'not json',
    ].join('\n')

    const records = recordsOfTranscript(steps, transcript)

    expect(records.map(record => [record.capability, record.exit])).toEqual([['browser-lab', 0], ['codex-exec', 2], ['gh-read', null], ['git-commit', null]])
    expect(records[0]!.output).toBe('saved smoke-shots/review.png')
    expect(records[2]!.output).toContain('denied')
    expect(records[3]!.output).toBe('the session never ran this command')
  })

  it('starts the role session through the client adapter in the role tree and reads its transcript', () => {
    const specs: SessionSpec[] = []
    const runs: { invocation: Invocation, args: string[], cwd: string }[] = []
    const session = new AdapterRoleSession(role => `/scratch/trees/${role}`, {
      sessionId: () => 'session-1',
      invocationOf: (spec) => {
        specs.push(spec)
        return { command: 'client-bin', args: ['--card', '-p'], env: {}, stdin: spec.prompt }
      },
      spawn: (invocation, args, cwd) => {
        runs.push({ invocation, args, cwd })
        return spawned('')
      },
      transcriptOf: (cwd, id) => cwd === '/scratch/trees/review' && id === 'session-1' ? [bashUse('x', steps[0]!.command), bashResult('x', [{ type: 'text', text: 'shot' }])].join('\n') : '',
    })

    const records = session.run('review', steps)

    expect(specs[0]).toMatchObject({ kind: 'start', role: 'review', session: 'session-1', cwd: '/scratch/trees/review' })
    expect(specs[0]!.prompt).toContain(steps[0]!.command)
    expect(runs).toHaveLength(1)
    expect(runs[0]).toMatchObject({ invocation: { command: 'client-bin', env: {}, stdin: specs[0]!.prompt }, cwd: '/scratch/trees/review' })
    expect(runs[0]!.args.slice(2)).toEqual(['--card', '-p'])
    expect(records[0]).toMatchObject({ exit: 0, output: 'shot' })
    expect(records[1]).toMatchObject({ exit: null })
    expect(records[1]!.output.startsWith('the session never ran this command')).toBe(true)
  })

  it('runs an interactive invocation, as the window has, headless with its prompt', () => {
    expect(headlessArgs({ command: 'client-bin', args: ['--window', 'do it'], env: {}, stdin: null })).toEqual(['--window', 'do it', '-p'])
    expect(headlessArgs({ command: 'client-bin', args: ['-p', 'do it'], env: {}, stdin: null })).toEqual(['-p', 'do it'])
    expect(headlessArgs({ command: 'client-bin', args: ['--card'], env: {}, stdin: 'do it' })).toEqual(['--card'])
  })

  it('records every step of a role the client refuses as not run, with the refusal', () => {
    const refusal: Refusal = { kind: 'refused', reason: 'this client opens no window' }
    const session = new AdapterRoleSession(role => `/scratch/trees/${role}`, { invocationOf: () => refusal, spawn: () => spawned(''), transcriptOf: () => '' })

    const records = session.run('window', smokePlan(SETTING).filter(step => step.role === 'window'))

    expect(records.every(record => record.exit === null && record.output === 'the client refused the window session: this client opens no window')).toBe(true)
  })
})

interface SmokeSandbox {
  excludedCommands?: string[]
  network?: { allowMachLookup?: string[] }
}

function sandboxLayer(args: readonly string[]): SmokeSandbox {
  const at = args.indexOf('--settings')
  return at === -1 ? {} : (JSON.parse(args[at + 1]!) as { sandbox?: SmokeSandbox }).sandbox ?? {}
}

function projectLayer(): SmokeSandbox {
  return (JSON.parse(readFileSync(path.join(REPOSITORY_ROOT, 'templates/ai/claude/_claude/settings.json'), 'utf8')) as { sandbox?: SmokeSandbox }).sandbox ?? {}
}

function rulesHeld(layers: SmokeSandbox[]): string[] {
  const excluded = new Set(layers.flatMap(layer => layer.excludedCommands ?? []))
  const lookups = new Set(layers.flatMap(layer => layer.network?.allowMachLookup ?? []))
  return Object.entries(CAPABILITY_SANDBOX_RULES).filter(([, rule]) => rule.excludedCommands.every(command => excluded.has(command)) && rule.allowMachLookup.every(service => lookups.has(service))).map(([capability]) => capability)
}

describe('the window session runs codex-exec and gh-read under the same sandbox rules as launch', () => {
  it('the settings the window smoke session loads carry every row of the capability sandbox table the launch session carries', () => {
    const root = mkdtempSync(path.join(tmpdir(), 'consumer-smoke-window-rules-'))
    const treeOf = (role: SmokeRole): string => path.join(root, role)
    for (const role of SMOKE_ROLES)
      mkdirSync(treeOf(role))
    const claude = claudeAdapterWith({ shiftSettings, settingsFlag })
    const argsOf = new Map<SmokeRole, string[]>()
    const session = new AdapterRoleSession(treeOf, {
      sessionId: () => 'session-1',
      policyOf: role => policyOf(role, { gateCommands: ['pnpm run quality'] }),
      invocationOf: spec => claude.invocation(spec),
      spawn: (_, args, cwd) => {
        argsOf.set(path.basename(cwd) as SmokeRole, args)
        return spawned('')
      },
      transcriptOf: () => '',
    })
    for (const role of SMOKE_ROLES)
      session.run(role, smokePlan(SETTING).filter(step => step.role === role))

    const launch = rulesHeld([sandboxLayer(argsOf.get('launch')!)])
    expect(launch).toEqual(Object.keys(CAPABILITY_SANDBOX_RULES))
    expect(launch).toEqual(expect.arrayContaining(['codex-exec', 'gh-read']))
    const window = argsOf.get('window')!
    expect(rulesHeld([sandboxLayer(window), projectLayer()])).toEqual(launch)
  })
})

describe('the smoke reads the transcript of the session it started and never reports a worked session as never ran', () => {
  const windowSteps = (): SmokeStep[] => smokePlan(SETTING).filter(step => step.role === 'window')

  function transcriptOfSteps(prompt: string, steps: SmokeStep[]): string {
    return [
      line({ type: 'user', message: { role: 'user', content: prompt } }),
      ...steps.flatMap((step, index) => [bashUse(`t${index}`, step.command), bashResult(`t${index}`, `${step.capability} ok`)]),
    ].join('\n')
  }

  function clientHomeWith(): string {
    const home = mkdtempSync(path.join(tmpdir(), 'consumer-smoke-client-home-'))
    vi.stubEnv(CONFIG_DIR_VARIABLE, home)
    return home
  }

  function writeTranscript(home: string, cwd: string, session: string, text: string): void {
    const file = transcriptFile(home, cwd, session)!
    mkdirSync(path.dirname(file), { recursive: true })
    writeFileSync(file, text)
  }

  it('a session whose client wrote its transcript under the session id the smoke passed is read from that file', () => {
    const home = clientHomeWith()
    try {
      const steps = windowSteps()
      const cwd = '/smoke/consumer-smoke/trees/window'
      const session = new AdapterRoleSession(() => cwd, {
        sessionId: () => '11111111-2222-3333-4444-555555555555',
        invocationOf: spec => ({ command: 'client-bin', args: [spec.prompt], env: {}, stdin: null }),
        spawn: () => {
          writeTranscript(home, cwd, '11111111-2222-3333-4444-555555555555', transcriptOfSteps('a prompt that names no session', steps))
          return spawned('plain text the window printed')
        },
      })

      const records = session.run('window', steps)

      expect(records.map(record => [record.capability, record.exit])).toEqual(steps.map(step => [step.capability, 0]))
    }
    finally {
      vi.unstubAllEnvs()
    }
  })

  it('a session that wrote its transcript under an id of its own is found by the session line the smoke put first in its prompt, never by an older session in the same folder', () => {
    const home = clientHomeWith()
    try {
      const steps = windowSteps()
      const cwd = '/smoke/consumer-smoke/trees/window'
      writeTranscript(home, cwd, '00000000-0000-0000-0000-000000000000', transcriptOfSteps(sessionPrompt(steps, 'an-earlier-run'), []))
      const prompts: string[] = []
      const session = new AdapterRoleSession(() => cwd, {
        sessionId: () => 'the-id-the-smoke-passed',
        invocationOf: (spec) => {
          prompts.push(spec.prompt)
          return { command: 'client-bin', args: [spec.prompt], env: {}, stdin: null }
        },
        spawn: () => {
          writeTranscript(home, cwd, '95087ed8-0000-0000-0000-000000000000', transcriptOfSteps(prompts[0]!, steps))
          return spawned('plain text the window printed')
        },
      })

      const records = session.run('window', steps)

      expect(prompts[0]!.startsWith(sessionPromptHead('the-id-the-smoke-passed'))).toBe(true)
      expect(records.map(record => [record.capability, record.exit])).toEqual(steps.map(step => [step.capability, 0]))
      expect(sessionTranscript(cwd, 'an-unknown-session', { [CONFIG_DIR_VARIABLE]: home })).toBe('')
    }
    finally {
      vi.unstubAllEnvs()
    }
  })

  it('a session that worked and left no call the smoke could read is a reading defect, not a command that never ran', () => {
    clientHomeWith()
    try {
      const steps = windowSteps()
      const session = new AdapterRoleSession(() => '/smoke/consumer-smoke/trees/window', {
        invocationOf: spec => ({ command: 'client-bin', args: [spec.prompt], env: {}, stdin: null }),
        spawn: () => spawned('all four commands ran'),
      })

      const records = session.run('window', steps)
      const verdict = smokeVerdict(records).lines.join('\n')

      expect(records.every(record => record.exit === null && record.output.startsWith(READING_DEFECT))).toBe(true)
      expect(records.some(record => record.output.includes('never ran'))).toBe(false)
      expect(verdict).toContain('window: codex-exec was not read')
      expect(verdict).not.toContain('did not run')
    }
    finally {
      vi.unstubAllEnvs()
    }
  })

  it('a session that failed, or ran other commands but not this one, still reads as never ran', () => {
    const steps = windowSteps()
    const failed: SpawnSyncReturns<string> = { ...spawned(''), status: 1 }
    const session = new AdapterRoleSession(() => '/scratch/trees/window', { invocationOf: spec => ({ command: 'client-bin', args: [spec.prompt], env: {}, stdin: null }), spawn: () => failed, transcriptOf: () => '' })

    expect(session.run('window', steps).every(record => record.output.startsWith('the session never ran this command'))).toBe(true)
    const partial = recordsOfTranscript(steps, [bashUse('a', steps[0]!.command), bashResult('a', 'ok')].join('\n'), null, true)
    expect(partial.slice(1).every(record => record.output === 'the session never ran this command')).toBe(true)
  })

  it.each<Partial<SpawnSyncReturns<string>>>([{ error: new Error('spawnSync client-bin ENOBUFS') }, { signal: 'SIGTERM' }])('a session with a run error or a signal did not work, whatever its exit code', (broken) => {
    const steps = windowSteps()
    const neverRan = (ran: SpawnSyncReturns<string>): boolean => new AdapterRoleSession(() => '/scratch/trees/window', { invocationOf: spec => ({ command: 'client-bin', args: [spec.prompt], env: {}, stdin: null }), spawn: () => ran, transcriptOf: () => '' })
      .run('window', steps)
      .every(record => record.output.startsWith('the session never ran this command'))

    expect(neverRan(spawned(''))).toBe(false)
    expect(neverRan({ ...spawned(''), ...broken })).toBe(true)
  })
})

describe('the consumer is materialized by the package the smoke certifies', () => {
  it('init runs the given construct bin under this node, never a construct on PATH', () => {
    const calls: { command: string, args: string[] }[] = []
    const cli = '/smoke/prefix/bin/construct'

    prepareConsumer(HEAD, RUN, { root: mkdtempSync(path.join(tmpdir(), 'consumer-smoke-init-')), remote: SETTING.remote, construct: cli, preset: 'node-backend' }, (command, args) => {
      calls.push({ command, args })
      return ''
    })

    const init = calls.find(call => call.args.includes('init'))!
    expect(init.command).toBe(process.execPath)
    expect(init.args.slice(0, 4)).toEqual([cli, 'init', '--yes', '--preset'])
    expect(calls.map(call => call.command)).not.toContain('construct')
  })

  it('the smoke command line packs its own checkout by default or the one --checkout names, and refuses one with no package.json', () => {
    const checkout = mkdtempSync(path.join(tmpdir(), 'consumer-smoke-args-'))
    const args = ['--head', HEAD, '--repo', 'owner/product', '--scratch-repo', 'scratch/consumer', '--remote', SETTING.remote, '--browser-lab', '/opt/browser-lab/cli.js']

    expect(() => consumerSmokeArgsOf(args, checkout)).toThrow(`${checkout} holds no package.json to pack`)
    writeFileSync(path.join(checkout, 'package.json'), '{}')

    expect(consumerSmokeArgsOf(args, checkout).options.checkout).toBe(checkout)
    expect(consumerSmokeArgsOf([...args, '--checkout', checkout], '/elsewhere').options.checkout).toBe(checkout)
    expect(packedCheckoutOf(undefined, checkout)).toBe(checkout)
  })

  it('the smoke posts its status to the repository it is given, and to none with --no-status', () => {
    const checkout = mkdtempSync(path.join(tmpdir(), 'consumer-smoke-status-'))
    writeFileSync(path.join(checkout, 'package.json'), '{}')
    const args = ['--head', HEAD, '--repo', 'owner/product', '--scratch-repo', 'scratch/consumer', '--remote', SETTING.remote, '--browser-lab', '/opt/browser-lab/cli.js']

    expect(consumerSmokeArgsOf(args, checkout).repo).toBe('owner/product')
    expect(consumerSmokeArgsOf([...args, '--no-status'], checkout).repo).toBeNull()
  })
})
