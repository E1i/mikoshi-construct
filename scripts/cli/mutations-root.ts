import type { NightHost } from '../ci/mutants/night-run.js'
import type { MutatedProject } from '../ci/mutants/project.js'
import type { Git } from '../ci/select.js'
import { realpathSync } from 'node:fs'
import path from 'node:path'
import process from 'node:process'
import { parseArgs } from 'node:util'
import { MUTATION_MINUTES, runMutationsInCi, SECONDS_IN_A_MINUTE } from '../ci/mutants/ci-run.js'
import { rangeOf } from '../ci/mutants/night-backlog.js'
import { mutantChildWithoutTheToken, runTheNight } from '../ci/mutants/night-run.js'
import { projectAt } from '../ci/mutants/project.js'
import { NIGHT_FILE, SURVIVORS_FILE } from '../ci/mutants/survivors.js'
import { asksForHelp } from '../core/command-registry/consumer-commands.js'
import { messageOf } from '../core/layout/errors.js'
import { GhCiRuns } from '../ports/ci-reading.js'
import { gitTopLevel } from '../ports/diff.js'
import { processGit } from '../ports/git.js'

type Order
  = | { mode: 'pr', out: string, seconds: number }
    | { mode: 'night', out: string, range: NightHost['range'] }

const USAGE = `usage: construct-mutations pr --out <directory> [--minutes <n>]
       construct-mutations night --out <directory> [--range <first-last>]

pr     judges the mutations of the pull request whose merge commit is checked out, in ${MUTATION_MINUTES} minutes by default
night  finishes on the default branch what the pull requests left unchecked`
const PREFIX = '[construct-mutations]'
const WHOLE_FROM_ONE = /^[1-9]\d*$/
const LONGEST_TIMER_SECONDS = 2_147_483
const GIT_BUFFER = 256 * 1024 * 1024
const FAILED = 1
const REFUSED = 2

class Refused extends Error {}

function firstLineOf(error: unknown): string {
  return messageOf(error).split('\n')[0]!
}

function refusing<Value>(read: () => Value): Value {
  try {
    return read()
  }
  catch (error) {
    throw new Refused(firstLineOf(error))
  }
}

function secondsOf(minutes: string): number {
  if (!WHOLE_FROM_ONE.test(minutes))
    throw new Refused(`--minutes is a whole number from 1 up, not ${JSON.stringify(minutes)}`)
  return Math.min(Number(minutes) * SECONDS_IN_A_MINUTE, LONGEST_TIMER_SECONDS)
}

function orderOf(argv: readonly string[]): Order {
  const { values: { out, minutes, range }, positionals } = refusing(() => parseArgs({
    args: [...argv],
    allowPositionals: true,
    options: { out: { type: 'string' }, minutes: { type: 'string' }, range: { type: 'string' } },
  }))
  const [mode] = positionals
  if (positionals.length !== 1 || (mode !== 'pr' && mode !== 'night'))
    throw new Refused(`name one mode, pr or night, not ${JSON.stringify(positionals.join(' '))}`)
  if (out === undefined || out === '')
    throw new Refused('--out names the directory the artifact is written to, and it is missing')
  if (mode === 'pr') {
    if (range !== undefined)
      throw new Refused('--range belongs to night, not to pr')
    return { mode, out, seconds: secondsOf(minutes ?? String(MUTATION_MINUTES)) }
  }
  if (minutes !== undefined)
    throw new Refused('--minutes belongs to pr, not to night')
  return { mode, out, range: refusing(() => rangeOf(range ?? '')) }
}

function repositoryAround(directory: string): string {
  const root = gitTopLevel(directory)
  if (root === null)
    throw new Refused(`${directory} is in no git repository, and the project is the repository the command is started in`)
  return root
}

async function requireTools(project: MutatedProject): Promise<void> {
  const missing: string[] = []
  for (const load of [project.requireVitest, project.typescript]) {
    try {
      await load()
    }
    catch (error) {
      missing.push(firstLineOf(error))
    }
  }
  if (missing.length > 0)
    throw new Refused(missing.join('; '))
}

function ciOfTheDefaultBranch(): GhCiRuns {
  const branch = new GhCiRuns().defaultBranch()
  if (branch.kind === 'failed')
    throw new Error(`the default branch is not known: ${branch.reason}`)
  return new GhCiRuns(undefined, branch.value)
}

async function run(argv: readonly string[]): Promise<void> {
  const order = orderOf(argv)
  const root = repositoryAround(process.cwd())
  const read: Git = args => processGit.read(root, args, { maxBuffer: GIT_BUFFER })
  const project = projectAt(root)
  await requireTools(project)
  const host = { read, project, log: (line: string) => console.log(line), start: () => mutantChildWithoutTheToken(root) }
  if (order.mode === 'pr')
    await runMutationsInCi({ ...host, seconds: order.seconds, out: path.resolve(order.out, SURVIVORS_FILE) })
  else
    await runTheNight({ ...host, ci: ciOfTheDefaultBranch(), range: order.range, out: path.resolve(order.out, NIGHT_FILE) })
}

async function mutationsMain(argv: readonly string[]): Promise<void> {
  if (asksForHelp(argv)) {
    console.log(USAGE)
    return
  }
  try {
    await run(argv)
  }
  catch (error) {
    console.error(`${PREFIX} ${messageOf(error)}`)
    if (error instanceof Refused)
      process.exitCode = REFUSED
    else
      process.exitCode = FAILED
  }
}

if (process.argv[1] !== undefined && realpathSync(process.argv[1]) === import.meta.filename)
  await mutationsMain(process.argv.slice(2))
