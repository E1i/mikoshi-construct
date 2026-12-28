import type { Programs } from '../ports/child-process.js'
import type { GhPort } from '../ports/gh.js'
import { randomUUID } from 'node:crypto'
import { existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import process from 'node:process'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'
import { busDirOf, defaultBusPath } from '../core/layout/bus-path.js'
import { processPrograms } from '../ports/child-process.js'
import { claudeAdapterWith, clientConfigFile } from '../ports/client/claude/adapter.js'
import { codexAdapter } from '../ports/client/codex/adapter.js'
import { PROCESS_GH_PORT } from '../ports/gh.js'
import { settingsFlag, shiftSettings } from '../ports/shift-settings.js'
import { killedAgainLine, lifecycleEnd, repairedStep, shellWord } from '../ports/tree-publish.js'
import { AdapterRoleSession, secondClientStep, SESSION_TIMEOUT_MS, spawnedEnd, TRANSCRIPT_BUFFER } from './smoke-client.js'
import { failureReasonOf, firstLine, gitRefusalOf, isObject, NEVER_RAN, READING_DEFECT } from './smoke-transcript.js'
import { SMOKE_STATUS_CONTEXT } from './version-pr-guard.js'

export const SMOKE_ROLES = ['launch', 'answer', 'review', 'window'] as const

export type SmokeRole = typeof SMOKE_ROLES[number]

export const CLAIMED_CAPABILITIES = ['browser-lab', 'codex-exec', 'gh-read', 'git-commit'] as const

export const CARD_SESSION_CAPABILITIES = ['git-push', 'pull-request'] as const

export type SmokeCapability = typeof CLAIMED_CAPABILITIES[number] | typeof CARD_SESSION_CAPABILITIES[number]

export const OPTIONAL_CAPABILITIES: readonly SmokeCapability[] = ['codex-exec']

export const CARD_SESSION_ROLE: SmokeRole = 'launch'

export const STATUS_DESCRIPTION_LIMIT = 140

const SHORT_HEAD = 12

const RUN_ID_LENGTH = 8

const DEFAULT_BRANCH = 'main'

const SHOT_DIRECTORY = 'smoke-shots'

const MISSING_TOOL_EXIT = 127

const NO_REQUIRED_STEP = 'no required step ran'

const SECOND_CLIENT_HOSTS = ['api.openai.com', 'auth.openai.com', 'chatgpt.com', 'ab.chatgpt.com']

const SCP_REMOTE = /^[^@/]+@([^:/]+):/

export interface SmokeSetting {
  head: string
  run: string
  browserLab: string
  url: string
  remote: string
  ghRepo: string
  secondClient: (role: SmokeRole) => string
}

export interface SmokeStep {
  role: SmokeRole
  capability: SmokeCapability
  command: string
  hosts: readonly string[]
  refused?: string
}

export interface StepRecord extends SmokeStep {
  exit: number | null
  output: string
}

export interface SmokeVerdict {
  passed: boolean
  lines: string[]
}

export interface SmokeRun {
  head: string
  records: StepRecord[]
  verdict: SmokeVerdict
}

export interface SmokeStatus {
  state: 'success' | 'failure' | 'error'
  context: string
  description: string
}

export interface RoleSession {
  run: (role: SmokeRole, steps: SmokeStep[]) => StepRecord[]
}

function shortHead(head: string): string {
  return head.slice(0, SHORT_HEAD)
}

export function smokeRunId(): string {
  return randomUUID().slice(0, RUN_ID_LENGTH)
}

export function cardBranchOf(head: string, run: string, role: SmokeRole): string {
  return `smoke/${shortHead(head)}/${run}/${role}`
}

export function baseBranchOf(head: string, run: string): string {
  return `smoke/${shortHead(head)}/${run}/base`
}

function remoteHostOf(remote: string): string {
  const scp = SCP_REMOTE.exec(remote)?.[1]
  if (scp !== undefined)
    return scp
  try {
    return new URL(remote).hostname
  }
  catch {
    return ''
  }
}

function apiHostsOf(remote: string): string[] {
  const host = remoteHostOf(remote)
  return host.length === 0 ? [] : [`api.${host}`]
}

const FIRST_STEP: Record<SmokeCapability, (role: SmokeRole, setting: SmokeSetting) => string> = {
  'browser-lab': (role, setting) => `node ${setting.browserLab} page ${setting.url} --shot ${SHOT_DIRECTORY}/${role}.png`,
  'codex-exec': (role, setting) => setting.secondClient(role),
  'gh-read': (_, setting) => `gh repo view ${setting.ghRepo} --json name`,
  'git-commit': role => `git commit --allow-empty -m 'consumer smoke: ${role}'`,
  'git-push': (role, setting) => `git push origin ${cardBranchOf(setting.head, setting.run, role)}`,
  'pull-request': (role, setting) => `gh pr create --repo ${setting.ghRepo} --base ${baseBranchOf(setting.head, setting.run)} --head ${cardBranchOf(setting.head, setting.run, role)} --title 'consumer smoke ${shortHead(setting.head)} ${setting.run}' --body 'consumer smoke: the card session commits and opens a pull request'`,
}

const CAPABILITY_HOSTS: Record<SmokeCapability, (setting: SmokeSetting) => readonly string[]> = {
  'browser-lab': setting => [new URL(setting.url).hostname],
  'codex-exec': () => SECOND_CLIENT_HOSTS,
  'gh-read': setting => apiHostsOf(setting.remote),
  'git-commit': () => [],
  'git-push': setting => [remoteHostOf(setting.remote)].filter(host => host.length > 0),
  'pull-request': setting => apiHostsOf(setting.remote),
}

function capabilitiesOf(role: SmokeRole): SmokeCapability[] {
  return role === CARD_SESSION_ROLE ? [...CLAIMED_CAPABILITIES, ...CARD_SESSION_CAPABILITIES] : [...CLAIMED_CAPABILITIES]
}

function isOptional(step: SmokeStep): boolean {
  return OPTIONAL_CAPABILITIES.includes(step.capability)
}

function plannedStep(role: SmokeRole, capability: SmokeCapability, setting: SmokeSetting): SmokeStep {
  const step: SmokeStep = { role, capability, command: 'no command', hosts: CAPABILITY_HOSTS[capability](setting) }
  try {
    return { ...step, command: FIRST_STEP[capability](role, setting) }
  }
  catch (error) {
    if (!isOptional(step))
      throw error
    return { ...step, refused: error instanceof Error ? error.message : String(error) }
  }
}

export function smokePlan(setting: SmokeSetting): SmokeStep[] {
  if (!path.isAbsolute(setting.browserLab))
    throw new Error(`browser-lab must be the installed absolute path, not ${setting.browserLab}`)
  return SMOKE_ROLES.flatMap(role => capabilitiesOf(role).map(capability => plannedStep(role, capability, setting)))
}

function outcomeOf(record: StepRecord): string {
  if (record.exit !== null)
    return `exited ${record.exit}`
  if (record.output.startsWith(READING_DEFECT))
    return 'was not read'
  return gitRefusalOf(record.output) === null ? 'did not run' : 'was refused by git'
}

function environmentCauseOf(record: StepRecord): string | null {
  if (record.exit === MISSING_TOOL_EXIT)
    return `tool missing (exit ${MISSING_TOOL_EXIT})`
  if (record.exit !== null)
    return null
  if (record.output.startsWith(NEVER_RAN))
    return 'never ran'
  return record.output.startsWith(READING_DEFECT) ? 'record not read' : null
}

function environmentRedOf(failed: readonly StepRecord[]): string | null {
  const capabilitiesByCause = new Map<string, Set<SmokeCapability>>()
  for (const record of failed) {
    const cause = environmentCauseOf(record)
    if (cause === null)
      return null
    capabilitiesByCause.set(cause, (capabilitiesByCause.get(cause) ?? new Set()).add(record.capability))
  }
  if (capabilitiesByCause.size === 0)
    return null
  return `environment: ${[...capabilitiesByCause].map(([cause, capabilities]) => `${[...capabilities].join(', ')} ${cause}`).join('; ')}`
}

interface JudgedRecords {
  green: boolean
  passed: number
  required: number
  failed: StepRecord[]
  unchecked: StepRecord[]
}

function judged(records: readonly StepRecord[]): JudgedRecords {
  const required = records.filter(record => !isOptional(record))
  const failed = required.filter(record => record.exit !== 0)
  const unchecked = records.filter(record => isOptional(record) && record.exit !== 0)
  return { green: required.length > 0 && failed.length === 0, passed: records.length - failed.length - unchecked.length, required: required.length, failed, unchecked }
}

function failureLine(record: StepRecord, reason: string): string {
  return `  ${record.role}: ${record.capability} ${outcomeOf(record)} — ${reason} (${record.command})`
}

export function smokeVerdict(records: StepRecord[]): SmokeVerdict {
  const { green, passed, required, failed, unchecked } = judged(records)
  const notes = unchecked.map(record => `${failureLine(record, failureReasonOf(record.output))}: optional, not checked`)
  if (green)
    return { passed: true, lines: [`consumer smoke green: ${passed} steps across ${SMOKE_ROLES.join(', ')} exited 0.`, ...notes] }
  const head = required === 0
    ? `consumer smoke red: ${NO_REQUIRED_STEP}.`
    : `consumer smoke red: ${failed.length} of ${required} required steps failed; each line names the role and the capability to fix.`
  return { passed: false, lines: [head, ...failed.map(record => failureLine(record, gitRefusalOf(record.output) ?? firstLine(record.output))), ...notes] }
}

function recordOf(step: SmokeStep, records: StepRecord[]): StepRecord {
  if (step.refused !== undefined)
    return { ...step, exit: null, output: step.refused }
  return records.find(record => record.role === step.role && record.capability === step.capability) ?? { ...step, exit: null, output: 'the session returned no record of this step' }
}

export function runSmoke(head: string, plan: SmokeStep[], session: RoleSession): SmokeRun {
  const records = SMOKE_ROLES.flatMap((role) => {
    const steps = plan.filter(step => step.role === role)
    if (steps.length === 0)
      return []
    const returned = session.run(role, steps.filter(step => step.refused === undefined))
    return steps.map(step => recordOf(step, returned))
  })
  return { head, records, verdict: smokeVerdict(records) }
}

function statusOf(state: SmokeStatus['state'], description: string): SmokeStatus {
  return { state, context: SMOKE_STATUS_CONTEXT, description: description.slice(0, STATUS_DESCRIPTION_LIMIT) }
}

function uncheckedNote(unchecked: readonly StepRecord[]): string {
  if (unchecked.length === 0)
    return ''
  const distinct = (names: string[]): string => [...new Set(names)].join(', ')
  return `; ${distinct(unchecked.map(record => record.capability))} not checked in ${distinct(unchecked.map(record => record.role))}`
}

export function smokeStatus(run: SmokeRun): SmokeStatus {
  const { green, passed, failed, unchecked } = judged(run.records)
  if (green)
    return statusOf('success', `${passed} steps green in ${SMOKE_ROLES.join(', ')}${uncheckedNote(unchecked)}`)
  const environmentRed = environmentRedOf(failed)
  if (environmentRed !== null)
    return statusOf('error', environmentRed)
  return statusOf('failure', `red: ${failed.map(record => `${record.role} ${record.capability}`).join(', ') || NO_REQUIRED_STEP}`)
}

const EXPLICIT_REPOSITORY = /^[\w.-]+\/[\w.-]+$/

interface PostFailure { reason: string, answer: string }

function postOnce(repo: string, head: string, status: SmokeStatus, port: GhPort): PostFailure | null {
  const posted = port.call(['api', '--method', 'POST', `repos/${repo}/statuses/${head}`, '-f', `state=${status.state}`, '-f', `context=${status.context}`, '-f', `description=${status.description.slice(0, STATUS_DESCRIPTION_LIMIT)}`])
  return posted.kind === 'failed' ? { reason: posted.reason, answer: posted.stderr.trim() || posted.reason } : null
}

export function postSmokeStatus(repo: string, head: string, status: SmokeStatus, port: GhPort = PROCESS_GH_PORT): void {
  if (!EXPLICIT_REPOSITORY.test(repo))
    throw new Error(`the consumer smoke posts only to an explicit owner/name repository, not ${repo}`)
  const failure = postOnce(repo, head, status, port)
  if (failure === null)
    return
  if (status.state !== 'failure')
    postOnce(repo, head, { state: 'failure', context: status.context, description: `the ${status.state} status was not posted: ${failure.answer}` }, port)
  throw new Error(`the consumer smoke status was not posted on ${head}: ${failure.reason}`)
}

export type ConsumerShell = (command: string, args: string[], cwd: string) => string

export function spawnShell(command: string, args: string[], cwd: string, programs: Programs = processPrograms): string {
  const { end: ran, killedAgain } = repairedStep([command, ...args].map(shellWord).join(' '), cwd, () => lifecycleEnd(spawnedEnd(programs.run(command, args, { cwd, outputLimit: TRANSCRIPT_BUFFER, timeoutMs: SESSION_TIMEOUT_MS }))))
  if (ran.status !== 0)
    throw new Error(`${command} ${args.join(' ')} failed in ${cwd} (exit ${ran.status ?? ran.signal}): ${ran.stderr || ran.stdout || String(ran.error)}${killedAgainLine(killedAgain)}`)
  return ran.stdout
}

export interface ConsumerOptions {
  root: string
  remote: string
  construct: string
  preset: string
}

function basePushes(head: string, run: string, remoteHeads: string): string[] {
  const base = `HEAD:refs/heads/${baseBranchOf(head, run)}`
  return remoteHeads.trim().length === 0 ? [`HEAD:refs/heads/${DEFAULT_BRANCH}`, base] : [base]
}

function consumerOf(root: string): string {
  return path.join(root, 'consumer')
}

function roleTreeOf(root: string, role: SmokeRole): string {
  return path.join(root, 'trees', role)
}

export function prepareConsumer(head: string, run: string, options: ConsumerOptions, shell: ConsumerShell = spawnShell): (role: SmokeRole) => string {
  const repo = consumerOf(options.root)
  shell(process.execPath, [options.construct, 'init', '--yes', '--preset', options.preset, '--dir', repo], options.root)
  if (!existsSync(path.join(repo, '.git')))
    shell('git', ['init', '-b', DEFAULT_BRANCH], repo)
  shell('git', ['add', '-A'], repo)
  shell('git', ['commit', '-m', `consumer smoke base for ${shortHead(head)} ${run}`], repo)
  shell('git', ['remote', 'add', 'origin', options.remote], repo)
  for (const ref of basePushes(head, run, shell('git', ['ls-remote', '--heads', 'origin'], repo)))
    shell('git', ['push', 'origin', ref], repo)
  const treeOf = (role: SmokeRole): string => roleTreeOf(options.root, role)
  for (const role of SMOKE_ROLES) {
    shell('git', ['worktree', 'add', '-b', cardBranchOf(head, run, role), treeOf(role), 'HEAD'], repo)
    mkdirSync(path.join(treeOf(role), SHOT_DIRECTORY), { recursive: true })
  }
  return treeOf
}

export interface ConsumerSmokeOptions {
  head: string
  scratchRepo: string
  remote: string
  browserLab: string
  url: string
  checkout: string
  preset: string
  out: string | null
}

const PREFIX_DIRECTORY = 'prefix'

const PACK_DIRECTORY = 'pack'

const TARBALL = /\.tgz$/

export const NATIVE_INSTALL_SCRIPTS = '--allow-scripts=node-pty'

export const PACKAGE_BIN = 'construct'

export function constructBinOf(prefix: string): string {
  return path.join(prefix, 'bin', PACKAGE_BIN)
}

export function packedTarballOf(packs: string): string {
  const tarballs = readdirSync(packs).filter(name => TARBALL.test(name))
  if (tarballs.length !== 1)
    throw new Error(`the pack of the checkout left ${tarballs.length} tarballs in ${packs}, not one: ${tarballs.join(', ') || 'none'}`)
  return path.join(packs, tarballs[0]!)
}

export function installFromTarball(checkout: string, root: string, shell: ConsumerShell = spawnShell): string {
  const packs = path.join(root, PACK_DIRECTORY)
  const prefix = path.join(root, PREFIX_DIRECTORY)
  mkdirSync(packs, { recursive: true })
  mkdirSync(prefix, { recursive: true })
  shell('pnpm', ['pack', '--pack-destination', packs], checkout)
  shell('npm', ['i', '-g', '--prefix', prefix, packedTarballOf(packs), NATIVE_INSTALL_SCRIPTS], root)
  const bin = constructBinOf(prefix)
  if (!existsSync(bin))
    throw new Error(`the package installed from the tarball of ${checkout} into ${prefix} holds no ${PACKAGE_BIN} bin at ${bin}`)
  return bin
}

export interface ConsumerSmokeParts {
  install: (checkout: string, root: string) => string
  prepare: (head: string, run: string, options: ConsumerOptions) => (role: SmokeRole) => string
  sessionOf: (treeOf: (role: SmokeRole) => string) => RoleSession
  secondClientOf: (treeOf: (role: SmokeRole) => string) => (role: SmokeRole) => string
  root: () => string
}

export const SMOKE_ROOTS_DIRECTORY = 'smoke'

export const SMOKE_ROOT_DIRECTORY = 'consumer-smoke'

export function smokeRootsOf(busPath: string): string {
  return path.join(busDirOf(busPath), SMOKE_ROOTS_DIRECTORY)
}

export function smokeRootBeside(busPath: string): string {
  const root = path.join(smokeRootsOf(busPath), SMOKE_ROOT_DIRECTORY)
  rmSync(root, { recursive: true, force: true })
  mkdirSync(root, { recursive: true })
  return root
}

export function smokeSessionPaths(root: string): string[] {
  return [consumerOf(root), ...SMOKE_ROLES.map(role => roleTreeOf(root, role))]
}

const TRUST_KEY = 'hasTrustDialogAccepted'

function untrusted(projects: Record<string, unknown>, paths: readonly string[]): string[] {
  return paths.filter((place) => {
    const project = projects[place]
    return !isObject(project) || project[TRUST_KEY] !== true
  })
}

export function recordSmokeTrust(paths: readonly string[], configFile: string): string[] {
  const config: unknown = existsSync(configFile) ? JSON.parse(readFileSync(configFile, 'utf8')) : {}
  if (!isObject(config))
    throw new Error(`${configFile} is not a JSON object; the smoke records no trust in it`)
  const projects = isObject(config.projects) ? config.projects : {}
  const missing = untrusted(projects, paths)
  if (missing.length === 0)
    return []
  const trusted = Object.fromEntries(missing.map(place => [place, { ...(isObject(projects[place]) ? projects[place] : {}), [TRUST_KEY]: true }]))
  const staged = `${configFile}.${smokeRunId()}.tmp`
  writeFileSync(staged, `${JSON.stringify({ ...config, projects: { ...projects, ...trusted } }, null, 2)}\n`)
  renameSync(staged, configFile)
  return missing
}

function trustedSmokeRoot(busPath: string, env: NodeJS.ProcessEnv): string {
  const root = smokeRootBeside(busPath)
  recordSmokeTrust(smokeSessionPaths(root), clientConfigFile(env))
  return root
}

export const MACHINE_SMOKE_PARTS: ConsumerSmokeParts = {
  install: (checkout, root) => installFromTarball(checkout, root),
  prepare: (head, run, options) => prepareConsumer(head, run, options),
  sessionOf: (treeOf) => {
    const claude = claudeAdapterWith({ shiftSettings, settingsFlag })
    return new AdapterRoleSession(treeOf, { invocationOf: spec => claude.invocation(spec) })
  },
  secondClientOf: treeOf => secondClientStep(codexAdapter, treeOf),
  root: () => trustedSmokeRoot(defaultBusPath(), process.env),
}

export interface ConsumerSmokeResult {
  smoke: SmokeRun
  out: string
}

export function defaultSmokeRecord(root: string): string {
  return path.join(tmpdir(), `${path.basename(root)}.json`)
}

function smokeInRoot(options: ConsumerSmokeOptions, parts: ConsumerSmokeParts, root: string): ConsumerSmokeResult {
  const { head, remote } = options
  const run = smokeRunId()
  const construct = parts.install(options.checkout, root)
  const treeOf = parts.prepare(head, run, { root, remote, construct, preset: options.preset })
  const plan = smokePlan({ head, run, browserLab: options.browserLab, url: options.url, remote, ghRepo: options.scratchRepo, secondClient: parts.secondClientOf(treeOf) })
  const smoke = runSmoke(head, plan, parts.sessionOf(treeOf))
  const out = options.out ?? defaultSmokeRecord(root)
  writeFileSync(out, `${JSON.stringify(smoke, null, 2)}\n`)
  return { smoke, out }
}

export function consumerSmoke(options: ConsumerSmokeOptions, parts: ConsumerSmokeParts = MACHINE_SMOKE_PARTS): ConsumerSmokeResult {
  const root = parts.root()
  try {
    return smokeInRoot(options, parts, root)
  }
  finally {
    rmSync(root, { recursive: true, force: true })
  }
}

export function smokeErrorStatus(error: unknown): SmokeStatus {
  const why = error instanceof Error ? error.message : String(error)
  return statusOf('error', `the smoke did not finish: ${why}`)
}

export function smokeAndPost(options: ConsumerSmokeOptions, repo: string | null, parts: ConsumerSmokeParts = MACHINE_SMOKE_PARTS, port: GhPort = PROCESS_GH_PORT): ConsumerSmokeResult {
  let result: ConsumerSmokeResult
  try {
    result = consumerSmoke(options, parts)
  }
  catch (error) {
    if (repo !== null)
      postSmokeStatus(repo, options.head, smokeErrorStatus(error), port)
    throw error
  }
  if (repo !== null)
    postSmokeStatus(repo, options.head, smokeStatus(result.smoke), port)
  return result
}

const PACKAGE_MANIFEST = 'package.json'

const SCRIPT_CHECKOUT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..')

export function packedCheckoutOf(checkout: string | undefined, here: string = SCRIPT_CHECKOUT): string {
  const root = path.resolve(here, checkout ?? '.')
  if (!existsSync(path.join(root, PACKAGE_MANIFEST)))
    throw new Error(`the consumer smoke certifies the package packed from a checkout, and ${root} holds no ${PACKAGE_MANIFEST} to pack`)
  return root
}

export interface ConsumerSmokeArgs {
  options: ConsumerSmokeOptions
  repo: string | null
}

export function consumerSmokeArgsOf(args: string[], checkout: string = SCRIPT_CHECKOUT): ConsumerSmokeArgs {
  const { values } = parseArgs({
    args,
    options: {
      'head': { type: 'string' },
      'repo': { type: 'string' },
      'scratch-repo': { type: 'string' },
      'remote': { type: 'string' },
      'browser-lab': { type: 'string' },
      'url': { type: 'string', default: 'https://example.com' },
      'checkout': { type: 'string' },
      'preset': { type: 'string', default: 'node-backend' },
      'out': { type: 'string' },
      'no-status': { type: 'boolean', default: false },
    },
  })
  const { head, repo, remote } = values
  const scratchRepo = values['scratch-repo']
  const browserLab = values['browser-lab']
  if (head === undefined || repo === undefined || scratchRepo === undefined || remote === undefined || browserLab === undefined)
    throw new Error('usage: consumer-smoke --head <version PR head sha> --repo <owner/name> --scratch-repo <owner/name> --remote <scratch git url> --browser-lab <installed absolute path> [--url <page>] [--checkout <the checkout whose packed tarball is installed>] [--out <file>] [--no-status]')
  const options: ConsumerSmokeOptions = { head, scratchRepo, remote, browserLab, url: values.url, checkout: packedCheckoutOf(values.checkout, checkout), preset: values.preset, out: values.out ?? null }
  return { options, repo: values['no-status'] ? null : repo }
}

function main(): void {
  const { options, repo } = consumerSmokeArgsOf(process.argv.slice(2))
  const { smoke, out } = smokeAndPost(options, repo)
  const write = smoke.verdict.passed ? console.log : console.error
  write([...smoke.verdict.lines, `record: ${out}`].join('\n'))
  process.exitCode = smoke.verdict.passed ? 0 : 1
}

if (process.argv[1] !== undefined && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url))
  main()
