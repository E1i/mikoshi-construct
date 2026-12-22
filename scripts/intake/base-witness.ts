import type { BaseWitness, BaseWitnessPort } from '../../src/commands/intake/index.js'
import type { BoundedRun, StopGroup } from '../ports/session.js'
import path from 'node:path'
import process from 'node:process'
import { fieldCommand, witnessText } from '../../src/card/witness-fields.js'
import { WINDOW_SHARD_VARIABLE } from '../../src/commands/intake/confirm.js'
import { processGit } from '../ports/git.js'
import { boundedShell, witnessNodeEnv } from '../ports/session.js'
import { absentFromBase, runOnTree } from '../ports/witnesses.js'
import { lastLine, withWorktree } from '../ports/worktree.js'

const BASE = 'origin/main'
const MINUTE_MS = 60_000
export const BASE_RUN_BUDGET_MS = 20 * MINUTE_MS
const NOTHING_ADMITTED = 'Nothing was admitted.'
const NO_WITNESS_FILES = '.no-ready-witness-files'

export type BoundedShell = (command: string, cwd: string, env: NodeJS.ProcessEnv, timeoutMs: number) => BoundedRun

export interface BaseWitnessParts {
  repository: string
  stopGroup: StopGroup
  env?: () => NodeJS.ProcessEnv
  shell?: BoundedShell
  budgetMs?: number
  log?: (line: string) => void
}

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

function refusalOf(problem: string, last: LastRun | null, witnesses: readonly BaseWitness[], base: string, budgetMs: number): string {
  if (last?.timedOut === true)
    return noVerdict(`the base run did not finish within ${Math.ceil(budgetMs / MINUTE_MS)} min: ${last.command} was stopped on the base ${base}`)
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
  const { repository, stopGroup, env = baseWitnessEnv, budgetMs = BASE_RUN_BUDGET_MS, log = () => {} } = parts
  const shell: BoundedShell = parts.shell ?? ((command, cwd, runEnv, timeoutMs) => boundedShell(command, cwd, runEnv, timeoutMs, stopGroup))
  return (declared) => {
    const base = processGit.readOrNull(repository, ['rev-parse', '--verify', '--quiet', `${BASE}^{commit}`])?.trim() ?? ''
    if (base === '')
      return noVerdict(`the witnesses declared red on the base could not run: ${repository} holds no ${BASE}`)
    const readBase = (file: string): string | null => processGit.readOrNull(repository, ['show', `${base}:${file}`])
    const witnesses = onceEach(declared).filter(({ field }) => !absentFromBase({ command: fieldCommand(field) }, readBase))
    if (witnesses.length === 0)
      return null
    const baseShort = base.slice(0, 7)
    let last: LastRun | null = null
    const deadline = performance.now() + budgetMs
    log(`Running on the base ${baseShort} before admission: ${witnesses.map(named).join(', ')}`)
    try {
      withWorktree(repository, base, tree => runOnTree({
        tree,
        base,
        log,
        time: (_name, run) => run(),
        refuse: (_step, problem) => {
          if (problem !== null)
            throw new NotRedOnTheBase(problem)
        },
        shell: (command, cwd) => {
          last = { command, ...shell(command, cwd, env(), deadline - performance.now()) }
          return last
        },
      }, {
        acceptance: witnesses.map(({ field }) => ({ criterion: witnessText(field), command: fieldCommand(field), onBase: { command: fieldCommand(field), stated: field.base } })),
        invariants: [],
        harnessCommand: null,
        sketchSha: null,
        changed: null,
        witnessesDir: path.join(tree, NO_WITNESS_FILES),
        creates: [],
      }))
      return null
    }
    catch (error) {
      if (error instanceof NotRedOnTheBase)
        return refusalOf(error.message, last, witnesses, baseShort, budgetMs)
      return noVerdict(`the witnesses declared red on the base could not run on ${baseShort}: ${error instanceof Error ? error.message.trim() : String(error)}`)
    }
  }
}
