import { spawnSync } from 'node:child_process'
import { chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import process from 'node:process'
import { fileURLToPath } from 'node:url'
import { checkAdapter, locateAdapter, UsageError } from './daemon.mjs'

const EXIT_DONE = 0
const EXIT_REFUSED = 1
const EXIT_USAGE = 2
const EVIDENCE_FILE = 'evidence.json'
const PREPARED_FILE = 'prepared.json'
const CONSOLE_FILE = 'console.json'
const NETWORK_FILE = 'network.json'
const COST_FILE = 'cost.json'
const COST_COMMAND = ['construct', 'cost', '--json'].join(' ')
const OUTPUT_LIMIT = 256 * 1024 * 1024
const NOT_COUNTED = ['objects', 'report']
const SUM_PRECISION = 1e6
const LAB_OUTPUT = /^lab-.+\.json$/
const SCREENSHOT = /\.png$/
const SAFE_ID = /^[\w.-]+$/
const RUN_ID = /^\d{8}T\d{9}Z-\d+$/
const DAEMON_HOME = path.join('.construct', 'daemon')
const OWNER_ONLY = 0o700
const FRESH = { preparation: 'fresh' }
const PROFILE_RUNTIME_FILES = new Set(['SingletonLock', 'SingletonSocket', 'SingletonCookie', 'DevToolsActivePort'])
const HANDS_RECORDS = ['hands.console-before.json', 'hands.journal.jsonl']

export const VERDICTS = { 0: 'holds', 1: 'false', 3: 'triage' }
export const UNOBSERVED = 'unobserved'

const USAGE = [
  'usage: daemon-run.mjs <command> <.construct/daemon/<name> | its adapter.json> …',
  '  objects <adapter> [--run <id>]                 build the extension, list the objects; prints {run, objects, mechanic, extension}, and models when the adapter has them',
  '  prepare <adapter> <run> <object>               copy the extension, run the adapter\'s prepare on the copy; prints {prepared, labCopy, evidence}',
  '    --keep [--profile-from <dir>]                also make a profile that outlives the run, a copy of the base profile when one is given, and name it in prepared.json; prints {profile} too',
  '    --from <run>                                 also print the {profile} that run kept for the object, or {preparation: "fresh"} when there is none whose agent returned',
  '  verdict <adapter> <run> <object> --agent <id> [--lab <path>]  run the adapter\'s success on the evidence directory, write evidence.json, remove the lab copy',
  '    the adapter\'s success exits 0 holds, 1 false, 3 triage: seen, and a person decides; any other end is unobserved',
  '  unobserved <adapter> <run> <object> --line <text> [--agent <id>] [--lab <path>]  write evidence.json as unobserved, remove the lab copy',
  '  verdict and unobserved also take --profile <path>, a kept profile to remove, and --fresh, which writes preparation: fresh into evidence.json',
  '  verdict marks the profile this run kept as ready for --from, and unobserved removes it when no verdict did',
  '  report <run>                                   ask construct for the cost, write the rows of the run to its cost.json; prints the seconds, tokens and dollars of each verdict',
  '    a sum with an unknown part is null: uncounted names the objects with a step that ran and was not read, unpriced the models with no price; notCounted names the steps left out',
  '  exit: 0 done, 1 the adapter or a step refused, 2 a usage error',
].join('\n')

export class Refused extends Error {}

function quoted(argument) {
  return `'${String(argument).replace(/'/g, `'\\''`)}'`
}

function shell(command, root, args = []) {
  const result = spawnSync([command, ...args.map(quoted)].join(' '), { cwd: root, shell: true, encoding: 'utf8', maxBuffer: OUTPUT_LIMIT })
  return { exitCode: result.status, signal: result.signal, stdout: result.stdout ?? '', stderr: result.stderr ?? '' }
}

function firstLine(...texts) {
  return texts.join('\n').split('\n').map(line => line.trim()).find(line => line !== '') ?? ''
}

function ended(result) {
  if (result.exitCode !== null)
    return `exited ${result.exitCode}`
  return result.signal === null ? 'ended without an exit code' : `ended without an exit code: ${result.signal}`
}

export function runId(now = new Date(), pid = process.pid) {
  return `${now.toISOString().replace(/[-:.]/g, '')}-${pid}`
}

function readAdapter(argument) {
  const { name, problems } = checkAdapter(argument)
  if (problems.length > 0)
    throw new Refused([`adapter ${name}: refused`, ...problems.map(problem => `  ${problem}`)].join('\n'))
  const location = locateAdapter(argument)
  return { location, adapter: JSON.parse(readFileSync(location.file, 'utf8')) }
}

function objectDirectory(root, run, object) {
  if (!RUN_ID.test(run))
    throw new UsageError(`${run} is not a run id`)
  if (!SAFE_ID.test(object))
    throw new UsageError(`${object} is not an object id`)
  return path.join(root, DAEMON_HOME, run, object)
}

export function parseObjects(stdout) {
  const lines = stdout.split('\n').filter(line => line.trim() !== '')
  const seen = new Set()
  return lines.map((line, index) => {
    let value
    try {
      value = JSON.parse(line)
    }
    catch {
      throw new Refused(`objects line ${index + 1} is not JSON: ${line}`)
    }
    if (typeof value !== 'object' || value === null || typeof value.id !== 'string' || !SAFE_ID.test(value.id))
      throw new Refused(`objects line ${index + 1} has no id of letters, digits, '.', '_' or '-': ${line}`)
    if (seen.has(value.id))
      throw new Refused(`objects line ${index + 1} repeats the id ${value.id}: ${line}`)
    seen.add(value.id)
    return value
  })
}

export function listObjects(argument, run = runId()) {
  if (!RUN_ID.test(run))
    throw new UsageError(`${run} is not a run id`)
  const { location, adapter } = readAdapter(argument)
  if (adapter.extension.build !== undefined) {
    const build = shell(adapter.extension.build, location.root)
    if (build.exitCode !== 0)
      throw new Refused(`extension.build ${ended(build)}: ${firstLine(build.stderr, build.stdout)}`)
  }
  const listed = shell(adapter.objects, location.root)
  if (listed.exitCode !== 0)
    throw new Refused(`objects ${ended(listed)}: ${firstLine(listed.stderr, listed.stdout)}`)
  return {
    run,
    adapter: location.name,
    mechanic: adapter.mechanic,
    extension: adapter.extension.directory,
    objects: parseObjects(listed.stdout).map(object => object.id),
    ...(adapter.models === undefined ? {} : { models: adapter.models }),
  }
}

function writeEvidence(directory, evidence) {
  mkdirSync(directory, { recursive: true })
  writeFileSync(path.join(directory, EVIDENCE_FILE), `${JSON.stringify(evidence, null, 2)}\n`)
  return evidence
}

function relative(root, file) {
  return path.relative(root, file).split(path.sep).join('/')
}

export function unobservedEvidence(object, line, agent = null) {
  return { object, verdict: UNOBSERVED, line, lab: [], screenshot: null, console: null, agent }
}

function ownTemporary(directory, prefix) {
  if (directory === undefined || !existsSync(directory))
    return undefined
  const resolved = realpathSync(directory)
  const inTemporaryDirectory = path.dirname(resolved) === realpathSync(os.tmpdir())
  return inTemporaryDirectory && path.basename(resolved).startsWith(prefix) ? resolved : undefined
}

function removeOwnTemporary(directory, prefix) {
  const own = ownTemporary(directory, prefix)
  if (own === undefined)
    return false
  rmSync(own, { recursive: true, force: true })
  return true
}

export function removeLabCopy(object, labCopy) {
  return removeOwnTemporary(labCopy, `daemon-${object}-`)
}

function profilePrefix(object) {
  return `daemon-profile-${object}-`
}

export function removeProfile(object, profile) {
  return removeOwnTemporary(profile, profilePrefix(object))
}

function keptProfile(directory, object) {
  const file = path.join(directory, PREPARED_FILE)
  if (!existsSync(file))
    return {}
  try {
    const { profile, ready } = JSON.parse(readFileSync(file, 'utf8'))
    return { profile: ownTemporary(profile, profilePrefix(object)), ready: ready === true }
  }
  catch {
    return {}
  }
}

function writePrepared(directory, prepared) {
  writeFileSync(path.join(directory, PREPARED_FILE), `${JSON.stringify(prepared, null, 2)}\n`)
}

function markReady(directory, object) {
  const { profile } = keptProfile(directory, object)
  if (profile !== undefined)
    writePrepared(directory, { profile, ready: true })
}

function removeUnready(directory, object) {
  const { profile, ready } = keptProfile(directory, object)
  if (!ready)
    removeProfile(object, profile)
}

function belongsInCopy(source) {
  const name = path.basename(source)
  return !PROFILE_RUNTIME_FILES.has(name) && !HANDS_RECORDS.includes(name)
}

function makeProfile(object, base) {
  if (base !== undefined && !existsSync(base))
    throw new Refused(`the base profile ${base} does not exist`)
  const profile = realpathSync(mkdtempSync(path.join(os.tmpdir(), profilePrefix(object))))
  if (base === undefined)
    return profile
  try {
    cpSync(base, profile, { recursive: true, filter: belongsInCopy })
    chmodSync(profile, OWNER_ONLY)
    return profile
  }
  catch (error) {
    removeProfile(object, profile)
    throw new Refused(`the base profile ${base} was not copied: ${error.message}`)
  }
}

export function prepareObject(argument, run, object, preparation = {}) {
  const { location, adapter } = readAdapter(argument)
  const directory = objectDirectory(location.root, run, object)
  mkdirSync(directory, { recursive: true })
  const labCopy = realpathSync(mkdtempSync(path.join(os.tmpdir(), `daemon-${object}-`)))
  cpSync(path.resolve(location.root, adapter.extension.directory), labCopy, { recursive: true })
  const prepared = shell(adapter.prepare, location.root, [labCopy, object])
  const evidence = relative(location.root, directory)
  if (prepared.exitCode === 0)
    return { prepared: true, labCopy, evidence, line: firstLine(prepared.stdout, prepared.stderr), ...preparation }
  const line = `prepare ${ended(prepared)}: ${firstLine(prepared.stderr, prepared.stdout)}`
  writeEvidence(directory, { ...unobservedEvidence(object, line), ...preparation })
  removeLabCopy(object, labCopy)
  return { prepared: false, labCopy: null, evidence, line }
}

export function prepareKeeping(argument, run, object, base) {
  const { root } = locateAdapter(argument)
  const directory = objectDirectory(root, run, object)
  const profile = makeProfile(object, base === undefined ? undefined : path.resolve(root, base))
  let kept = false
  try {
    const prepared = prepareObject(argument, run, object)
    if (!prepared.prepared)
      return prepared
    removeProfile(object, keptProfile(directory, object).profile)
    writePrepared(directory, { profile })
    kept = true
    return { ...prepared, profile }
  }
  finally {
    if (!kept)
      removeProfile(object, profile)
  }
}

export function prepareFrom(argument, run, object, earlierRun) {
  const { root } = locateAdapter(argument)
  const { profile, ready } = keptProfile(objectDirectory(root, earlierRun, object), object)
  if (profile === undefined || !ready)
    return prepareObject(argument, run, object, FRESH)
  const prepared = prepareObject(argument, run, object)
  if (!prepared.prepared)
    return prepared
  HANDS_RECORDS.forEach(name => rmSync(path.join(profile, name), { force: true }))
  return { ...prepared, profile }
}

function removeTraces(object, { lab, profile }) {
  removeLabCopy(object, lab)
  removeProfile(object, profile)
}

export function recordUnobserved(argument, run, object, line, agent = null, closing = {}) {
  const { root } = locateAdapter(argument)
  const directory = objectDirectory(root, run, object)
  const evidence = writeEvidence(directory, { ...unobservedEvidence(object, line, agent), ...closing.preparation })
  removeTraces(object, closing)
  removeUnready(directory, object)
  return evidence
}

export function labOutputs(root, directory) {
  const names = existsSync(directory) ? readdirSync(directory).sort() : []
  const file = name => relative(root, path.join(directory, name))
  return {
    lab: names.filter(name => LAB_OUTPUT.test(name)).map(file),
    screenshot: names.filter(name => SCREENSHOT.test(name)).map(file)[0] ?? null,
    console: names.includes(CONSOLE_FILE) ? file(CONSOLE_FILE) : null,
    ...(names.includes(NETWORK_FILE) ? { network: file(NETWORK_FILE) } : {}),
  }
}

export function judgeObject(argument, run, object, agent, closing = {}) {
  const { location, adapter } = readAdapter(argument)
  const directory = objectDirectory(location.root, run, object)
  markReady(directory, object)
  const judged = shell(adapter.success, location.root, [relative(location.root, directory)])
  const verdict = VERDICTS[judged.exitCode] ?? UNOBSERVED
  const line = judged.exitCode === null ? `success ${ended(judged)}` : firstLine(judged.stdout, judged.stderr)
  const evidence = writeEvidence(directory, { object, verdict, line, ...labOutputs(location.root, directory), agent, ...closing.preparation })
  removeTraces(object, closing)
  return evidence
}

function readCostRows(root, run) {
  const result = shell(COST_COMMAND, root)
  if (result.exitCode !== 0)
    throw new Refused(`${COST_COMMAND} ${ended(result)}: ${firstLine(result.stderr, result.stdout)}`)
  let report
  try {
    report = JSON.parse(result.stdout)
  }
  catch {
    throw new Refused(`${COST_COMMAND} printed no JSON: ${firstLine(result.stdout)}`)
  }
  const rows = (Array.isArray(report?.daemon) ? report.daemon : []).filter(({ run: rowRun }) => rowRun === run)
  if (rows.length === 0)
    throw new Refused(`${COST_COMMAND} names no object of the run ${run}, status ${report?.status}`)
  if (!rows.every(row => Array.isArray(row.steps)))
    throw new Refused(`${COST_COMMAND} gives no steps: construct ${report.version} is older than this script`)
  return rows
}

function sumOfKnown(values) {
  if (values.includes(null))
    return null
  return Math.round(values.reduce((sum, value) => sum + value, 0) * SUM_PRECISION) / SUM_PRECISION
}

function missesStep({ agent, verdict, steps }) {
  const has = name => steps.some(({ step }) => step === name)
  const observed = agent == null || (has('observe') && (has('verdict') || has('unobserved')))
  const triaged = verdict !== 'triage' || has('triage')
  return !(has('prepare') && observed && triaged)
}

function costOfRows(rows) {
  const steps = rows.flatMap(row => row.steps)
  const uncounted = rows.filter(missesStep).map(row => row.object)
  const sum = key => uncounted.length > 0 ? null : sumOfKnown(steps.map(step => step[key]))
  return {
    objects: rows.length,
    seconds: sum('seconds'),
    tokens: sum('tokens'),
    dollars: sum('dollars'),
    unpriced: [...new Set(steps.flatMap(step => step.unpriced))],
    uncounted,
  }
}

export function reportCost(run, root = process.cwd()) {
  if (!RUN_ID.test(run))
    throw new UsageError(`${run} is not a run id`)
  const directory = path.join(root, DAEMON_HOME, run)
  if (!existsSync(directory))
    throw new Refused(`the run ${run} has no directory in ${DAEMON_HOME}`)
  const objects = readCostRows(root, run)
  const names = [...new Set(objects.map(row => row.verdict))]
  const verdicts = Object.fromEntries(names.map(verdict => [verdict, costOfRows(objects.filter(row => row.verdict === verdict))]))
  const file = path.join(directory, COST_FILE)
  writeFileSync(file, `${JSON.stringify({ run, verdicts, notCounted: NOT_COUNTED, objects }, null, 2)}\n`)
  return { status: 'read', run, file: relative(root, file), verdicts, notCounted: NOT_COUNTED }
}

function optionValue(rest, flag) {
  const index = rest.indexOf(flag)
  if (index === -1)
    return { value: undefined, positionals: rest }
  if (rest[index + 1] === undefined)
    throw new UsageError(`${flag} needs a value`)
  return { value: rest[index + 1], positionals: [...rest.slice(0, index), ...rest.slice(index + 2)] }
}

function flagGiven(rest, flag) {
  return { given: rest.includes(flag), positionals: rest.filter(argument => argument !== flag) }
}

function closingOptions(rest) {
  const { value: lab, positionals: withoutLab } = optionValue(rest, '--lab')
  const { value: profile, positionals: withoutProfile } = optionValue(withoutLab, '--profile')
  const { given: fresh, positionals } = flagGiven(withoutProfile, '--fresh')
  return { closing: { lab, profile, preparation: fresh ? FRESH : {} }, positionals }
}

function runPrepare(rest) {
  const { value: earlierRun, positionals: withoutFrom } = optionValue(rest, '--from')
  const { value: base, positionals: withoutBase } = optionValue(withoutFrom, '--profile-from')
  const { given: keep, positionals } = flagGiven(withoutBase, '--keep')
  if (positionals.length !== 3)
    throw new UsageError('prepare takes an adapter, a run and an object')
  if (keep && earlierRun !== undefined)
    throw new UsageError('--keep and --from exclude each other')
  if (!keep && base !== undefined)
    throw new UsageError('--profile-from needs --keep')
  const [adapter, run, object] = positionals
  if (keep)
    return prepareKeeping(adapter, run, object, base)
  return earlierRun === undefined ? prepareObject(adapter, run, object) : prepareFrom(adapter, run, object, earlierRun)
}

export function runCommand(argv) {
  const [command, ...rest] = argv
  if (command === 'objects') {
    const { value: run, positionals } = optionValue(rest, '--run')
    if (positionals.length !== 1)
      throw new UsageError('objects takes one adapter')
    return listObjects(positionals[0], run)
  }
  if (command === 'prepare')
    return runPrepare(rest)
  if (command === 'verdict') {
    const { value: agent, positionals: withoutAgent } = optionValue(rest, '--agent')
    const { closing, positionals } = closingOptions(withoutAgent)
    if (positionals.length !== 3 || agent === undefined)
      throw new UsageError('verdict takes an adapter, a run, an object and --agent')
    return judgeObject(positionals[0], positionals[1], positionals[2], agent, closing)
  }
  if (command === 'unobserved') {
    const { value: line, positionals: withoutLine } = optionValue(rest, '--line')
    const { value: agent, positionals: withoutAgent } = optionValue(withoutLine, '--agent')
    const { closing, positionals } = closingOptions(withoutAgent)
    if (positionals.length !== 3 || line === undefined)
      throw new UsageError('unobserved takes an adapter, a run, an object and --line')
    return recordUnobserved(positionals[0], positionals[1], positionals[2], line, agent ?? null, closing)
  }
  if (command === 'report') {
    if (rest.length !== 1)
      throw new UsageError('report takes a run')
    return reportCost(rest[0])
  }
  throw new UsageError(command === undefined ? 'no command' : `unknown command: ${command}`)
}

function isEntry() {
  return process.argv[1] != null && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)
}

function main() {
  try {
    process.stdout.write(`${JSON.stringify(runCommand(process.argv.slice(2)))}\n`)
    process.exit(EXIT_DONE)
  }
  catch (error) {
    if (error instanceof Refused) {
      process.stderr.write(`${error.message}\n`)
      process.exit(EXIT_REFUSED)
    }
    if (!(error instanceof UsageError))
      throw error
    process.stderr.write(`usage error: ${error.message}\n${USAGE}\n`)
    process.exit(EXIT_USAGE)
  }
}

if (isEntry())
  main()
