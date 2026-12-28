import type { Witness } from '../../src/card/witness-fields.js'
import type { BaseWitness, BaseWitnessPort } from '../../src/commands/intake/index.js'
import type { BoundedRun, StopGroup } from '../ports/session.js'
import path from 'node:path'
import process from 'node:process'
import { fieldCommand, witnessText } from '../../src/card/witness-fields.js'
import { WINDOW_SHARD_VARIABLE } from '../../src/commands/intake/confirm.js'
import { pnpmCommand } from '../core/command-registry/owner-commands.js'
import { processGit } from '../ports/git.js'
import { boundedShell, witnessNodeEnv } from '../ports/session.js'
import { runOnTree, selectedNoTest, statedBaseRefusal, testOnBase } from '../ports/witnesses.js'
import { lastLine, withWorktree } from '../ports/worktree.js'

const BASE = 'origin/main'
const MINUTE_MS = 60_000
export const BASE_RUN_BUDGET_MS = 20 * MINUTE_MS
export const WINDOW_BASE_RUN = { budgetMs: 2 * MINUTE_MS, longerRun: `${pnpmCommand('intake', '--amend')} makes the same edit with a longer budget.` } as const
const NOTHING_ADMITTED = 'Nothing was admitted.'
const NO_WITNESS_FILES = '.no-ready-witness-files'

export type BoundedShell = (command: string, cwd: string, env: NodeJS.ProcessEnv, timeoutMs: number) => BoundedRun

export interface BaseWitnessParts {
  stopGroup: StopGroup
  env?: () => NodeJS.ProcessEnv
  shell?: BoundedShell
  budgetMs?: number
  longerRun?: string
  log?: (line: string) => void
}

interface Budget { ms: number, longerRun: string | undefined }

interface LastRun extends BoundedRun { command: string }

class NotRedOnTheBase extends Error {}

export function baseWitnessEnv(base: NodeJS.ProcessEnv = process.env): NodeJS.ProcessEnv {
  const { [WINDOW_SHARD_VARIABLE]: _shard, ...unmarked } = witnessNodeEnv(base)
  return unmarked
}

function noVerdict(why: string): string {
  return `${why}; that is no verdict on the base, neither red nor green: fix what stopped it and admit again. ${NOTHING_ADMITTED}`
}

function named({ card, field }: BaseWitness): string {
  return `#${card} ${field.id} (${fieldCommand(field)})`
}

function onceEach(witnesses: readonly BaseWitness[]): BaseWitness[] {
  const keyOf = ({ field }: BaseWitness): string => `${field.base} ${fieldCommand(field)}`
  return [...new Map([...witnesses].reverse().map(witness => [keyOf(witness), witness])).values()].reverse()
}

function statedWitness({ field }: BaseWitness): Witness & Required<Pick<Witness, 'onBase'>> {
  const command = fieldCommand(field)
  return { criterion: witnessText(field), command, onBase: { command, stated: field.base } }
}

function refusalOf(problem: string, last: LastRun | null, witnesses: readonly BaseWitness[], base: string, budget: Budget): string {
  if (last?.timedOut === true)
    return `${noVerdict(`the base run did not finish within ${Math.ceil(budget.ms / MINUTE_MS)} min: ${last.command} was stopped on the base ${base}`)}${budget.longerRun === undefined ? '' : ` ${budget.longerRun}`}`
  const witness = witnesses.find(({ field }) => fieldCommand(field) === last?.command)
  if (witness === undefined)
    return noVerdict(last === null ? problem : `${problem} (${lastLine(last.output)})`)
  const { field } = witness
  if (last?.status === 0)
    return `${named(witness)} is declared base ${field.base} and exits 0 on the base ${base}: it is green before any change, so it proves nothing of the card; declare it base pass, or name another test that is red on the base. ${NOTHING_ADMITTED}`
  if (problem.endsWith(`states base ${field.base}`))
    return `${named(witness)} exits ${last?.status} on the base ${base} and is declared base ${field.base}; declare the exit it has, or name another test. ${NOTHING_ADMITTED}`
  return noVerdict(`#${witness.card} ${problem}`)
}

export function baseWitnessesOn(parts: BaseWitnessParts): BaseWitnessPort {
  const { stopGroup, env = baseWitnessEnv, budgetMs = BASE_RUN_BUDGET_MS, longerRun, log = () => {} } = parts
  const shell: BoundedShell = parts.shell ?? ((command, cwd, runEnv, timeoutMs) => boundedShell(command, cwd, runEnv, timeoutMs, stopGroup))
  return (declared, repository) => {
    const base = processGit.readOrNull(repository, ['rev-parse', '--verify', '--quiet', `${BASE}^{commit}`])?.trim() ?? ''
    if (base === '')
      return noVerdict(`the witnesses declared red on the base could not run: ${repository} holds no ${BASE}`)
    const readBase = (file: string): string | null => processGit.readOrNull(repository, ['show', `${base}:${file}`])
    const standing = onceEach(declared).map(witness => ({ witness, test: testOnBase({ command: fieldCommand(witness.field) }, readBase) }))
    const witnesses = standing.filter(({ test }) => test !== 'absent').map(({ witness }) => witness)
    const computed = standing.filter(({ test }) => test === 'computed').map(({ witness }) => witness)
    if (witnesses.length === 0)
      return null
    const baseShort = base.slice(0, 7)
    let last: LastRun | null = null
    const deadline = performance.now() + budgetMs
    log(`Running on the base ${baseShort} before admission: ${witnesses.map(named).join(', ')}`)
    try {
      withWorktree(repository, base, (tree) => {
        const refuse = (problem: string | null): void => {
          if (problem !== null)
            throw new NotRedOnTheBase(problem)
        }
        const run = (command: string): LastRun => {
          last = { command, ...shell(command, tree, env(), deadline - performance.now()) }
          return last
        }
        runOnTree({
          tree,
          base,
          log,
          time: (_name, run) => run(),
          refuse: (_step, problem) => refuse(problem),
          shell: run,
        }, {
          acceptance: witnesses.filter(witness => !computed.includes(witness)).map(statedWitness),
          invariants: [],
          harnessCommand: null,
          sketchSha: null,
          changed: null,
          witnessesDir: path.join(tree, NO_WITNESS_FILES),
          creates: [],
        })
        for (const witness of computed) {
          const stated = statedWitness(witness)
          const result = run(stated.command)
          if (result.timedOut || !selectedNoTest(stated.command, result.output))
            refuse(statedBaseRefusal(stated, stated.onBase, result, baseShort))
          else
            log(`${named(witness)}: red on the base ${baseShort} by absence: its filter selects no test there`)
        }
      })
      return null
    }
    catch (error) {
      if (error instanceof NotRedOnTheBase)
        return refusalOf(error.message, last, witnesses, baseShort, { ms: budgetMs, longerRun })
      return noVerdict(`the witnesses declared red on the base could not run on ${baseShort}: ${error instanceof Error ? error.message.trim() : String(error)}`)
    }
  }
}

export function windowBaseWitnessesOn(stopGroup: StopGroup): BaseWitnessPort {
  return baseWitnessesOn({ ...WINDOW_BASE_RUN, stopGroup })
}
