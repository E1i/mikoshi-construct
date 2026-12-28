import type { BusOwnerAsk, BusWaitLift } from '../core/ports/bus-contract.js'
import { execFileSync } from 'node:child_process'
import { existsSync, lstatSync, readFileSync, realpathSync, rmSync } from 'node:fs'
import path from 'node:path'
import process from 'node:process'
import { pnpmCommand } from '../core/command-registry/owner-commands.js'
import { messageOf } from '../core/layout/errors.js'
import { witnessNotCheckedQuestion } from '../core/ports/bus-questions.js'
import { killedByTheHost } from './host-fault.js'

export const TECHNOLOGY_WORDS = ['exec', 'pnpm', 'shell'] as const

const PREFIX = '[bin-launcher] '
const LAUNCHER_DIR = path.join('node_modules', '.bin')
const KILLED = 137
const KILL_SIGNAL = 'SIGKILL'
const RECREATE = [
  `const { chmodSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } = require('node:fs')`,
  `const file = process.argv[1]`,
  `const fresh = [file, process.pid, 'fresh'].join('.')`,
  `try {`,
  `  writeFileSync(fresh, readFileSync(file), { flag: 'wx' })`,
  `  chmodSync(fresh, statSync(file).mode & 0o7777)`,
  `  renameSync(fresh, file)`,
  `}`,
  `finally {`,
  `  rmSync(fresh, { force: true })`,
  `}`,
].join('\n')

export interface Launcher { tree: string, name: string, file: string }
export interface KilledLauncher extends Launcher { recreated: boolean }
export interface StepEnd { status: number | null, signal: string | null }
export interface KilledAgain { launcher: KilledLauncher, text: string, command: string }
export interface RepairedStep<T extends StepEnd> { end: T, killedAgain: KilledAgain | null }
export type TreeLife = 'lasting' | 'passing'
export type LauncherAsk = BusOwnerAsk & { lift: BusWaitLift }
export type LauncherWaits = (ask: LauncherAsk) => void

export function shellWord(text: string): string {
  return `'${text.replaceAll('\'', `'\\''`)}'`
}

export function launchLine(argv: readonly string[]): string {
  const [program = '', ...args] = argv
  const inTheTree = program === 'pnpm' || program.includes('/') ? [program] : ['pnpm', 'exec', program]
  return [...inTheTree, ...args].map(shellWord).join(' ')
}

const SHELL_WORD = /(?:\\.|'[^']*'|"[^"]*"|[^\s'"\\])+/g
const SHELL_PIECE = /\\(.)|'([^']*)'|"([^"]*)"/g
const JOINED_COMMANDS = /[;&|\n`]|\$\(/
const ASSIGNMENT = /^\w+=/

function wordsOfOneCommand(command: string): string[] | null {
  if (JOINED_COMMANDS.test(command.replaceAll(SHELL_PIECE, '')))
    return null
  const words = (command.match(SHELL_WORD) ?? []).map(word => word.replaceAll(SHELL_PIECE, (_piece, escaped, single, double) => escaped ?? single ?? double ?? ''))
  return words.slice(words.findIndex(word => !ASSIGNMENT.test(word)))
}

function launcherAt(tree: string, name: string): Launcher | null {
  const file = path.join(tree, LAUNCHER_DIR, name)
  if (name === '' || name !== path.basename(name) || !existsSync(file) || !lstatSync(file).isFile())
    return null
  return realpathSync(path.dirname(file)) === path.join(realpathSync(tree), LAUNCHER_DIR) ? { tree, name, file } : null
}

function scriptOf(tree: string, name: string): string | null {
  try {
    const { scripts } = JSON.parse(readFileSync(path.join(tree, 'package.json'), 'utf8')) as { scripts?: Record<string, unknown> }
    const script = scripts?.[name]
    return typeof script === 'string' ? script : null
  }
  catch {
    return null
  }
}

const PACK_VERB = 'pack'
const PACK_SCRIPT = 'prepack'

function launcherOfScript(tree: string, name: string, followed: readonly string[]): Launcher | null {
  const step = JSON.stringify([tree, name])
  const script = scriptOf(tree, name)
  if (script === null || followed.includes(step))
    return null
  const program = wordsOfOneCommand(script)?.[0] ?? ''
  return program === 'pnpm' ? launcherFollowed(script, tree, [...followed, step]) : launcherAt(tree, program)
}

const TREE_FLAGS: readonly string[] = ['--dir', '-C']

export function launcherOf(command: string, cwd: string): Launcher | null {
  return launcherFollowed(command, cwd, [])
}

function launcherFollowed(command: string, cwd: string, followed: readonly string[]): Launcher | null {
  const [program, ...words] = wordsOfOneCommand(command) ?? []
  if (program !== 'pnpm') {
    const file = path.resolve(cwd, program ?? '')
    return path.dirname(file) === path.join(path.resolve(cwd), LAUNCHER_DIR) ? launcherAt(cwd, path.basename(file)) : null
  }
  let tree = path.resolve(cwd)
  while (words[0]?.startsWith('-') === true) {
    const flag = words.shift()!
    if (TREE_FLAGS.includes(flag))
      tree = path.resolve(cwd, words.shift() ?? '')
  }
  const [verb = '', named = ''] = words
  if (verb === 'exec')
    return launcherAt(tree, named)
  if (verb === PACK_VERB)
    return launcherOfScript(tree, PACK_SCRIPT, followed)
  const name = verb === 'run' ? named : verb
  return scriptOf(tree, name) === null ? launcherAt(tree, name) : launcherOfScript(tree, name, followed)
}

function recreated(launcher: Launcher): boolean {
  try {
    execFileSync(process.execPath, ['-e', RECREATE, launcher.file], { stdio: ['ignore', 'ignore', 'pipe'] })
    return true
  }
  catch (error) {
    console.error(`${PREFIX}${launcher.file} was not recreated: ${messageOf(error)}`)
    return false
  }
}

export function repairedLauncher(command: string, cwd: string, status: number | null): KilledLauncher | null {
  const launcher = status === KILLED ? launcherOf(command, cwd) : null
  return launcher === null ? null : { ...launcher, recreated: recreated(launcher) }
}

function launcherCheck({ tree, name }: Launcher, life: TreeLife): string {
  return life === 'passing' ? pnpmCommand('exec', name, '--version') : pnpmCommand('--dir', shellWord(tree), 'exec', name, '--version')
}

function killedAgainOf(launcher: KilledLauncher, status: number | null, life: TreeLife): KilledAgain | null {
  if (status !== KILLED)
    return null
  return { launcher, text: `the host killed the launcher ${launcher.file} (exit ${KILLED}); ${launcher.recreated ? 'the bus recreated it with the same content' : 'the bus could not recreate it'}, and the repeated step ended with ${KILLED} again`, command: launcherCheck(launcher, life) }
}

export function killedAgainLine(killed: KilledAgain | null): string {
  return killed === null ? '' : `\n${killed.text}; check it with: ${killed.command}`
}

function askOf({ text, command }: KilledAgain, card: number): LauncherAsk {
  return { need: 'command', question: witnessNotCheckedQuestion(card, text), command, card, lift: { on: ['owner-answer'] } }
}

export function launcherWait(launcher: KilledLauncher, status: number | null, card: number, life: TreeLife = 'lasting'): LauncherAsk | null {
  const killed = killedAgainOf(launcher, status, life)
  return killed === null ? null : askOf(killed, card)
}

const KILLED_LIFECYCLE = /ERR_PNPM_EXECUTOR_LIFECYCLE_SCRIPT_FAILED[\s\S]*\sexited\s+with\s+(?:exit\s+status:\s+137|signal:\s+9)\b/

export function lifecycleEnd<T extends StepEnd & { stdout: string | null, stderr: string | null }>(end: T): T {
  const killed = end.status !== 0 && [end.stderr, end.stdout].some(said => KILLED_LIFECYCLE.test(said ?? ''))
  return killed ? { ...end, status: KILLED } : end
}

function hostKilledEnd<T extends StepEnd>(end: T): T {
  return end.status === null && end.signal === KILL_SIGNAL ? { ...end, status: KILLED, signal: null } : end
}

function repeatedStep<T extends StepEnd>(launcher: KilledLauncher | null, end: T): RepairedStep<T> {
  return { end, killedAgain: launcher === null ? null : killedAgainOf(launcher, end.status, 'lasting') }
}

export function repairedStep<T extends StepEnd>(command: string, cwd: string, step: () => T): RepairedStep<T> {
  const first = hostKilledEnd(step())
  if (!killedByTheHost(first.status, first.signal))
    return { end: first, killedAgain: null }
  const launcher = repairedLauncher(command, cwd, first.status)
  return repeatedStep(launcher, hostKilledEnd(step()))
}

export async function repairedRun<T extends StepEnd>(command: string, cwd: string, step: () => Promise<T>, aborted: () => boolean = () => false): Promise<RepairedStep<T>> {
  const ended = await step()
  if (aborted())
    return { end: ended, killedAgain: null }
  const first = hostKilledEnd(ended)
  if (!killedByTheHost(first.status, first.signal))
    return { end: first, killedAgain: null }
  const launcher = repairedLauncher(command, cwd, first.status)
  return launcher === null ? { end: first, killedAgain: null } : repeatedStep(launcher, hostKilledEnd(await step()))
}

export function repeatedAfterAKill<T extends StepEnd>(command: string, cwd: string, card: number, step: () => T, waits: LauncherWaits): T {
  const { end, killedAgain } = repairedStep(command, cwd, step)
  if (killedAgain !== null)
    waits(askOf(killedAgain, card))
  return end
}

export function killedLauncherPath(launchDir: string, cardId: number): string {
  return path.join(launchDir, `killed-launcher-${cardId}.txt`)
}

export function shellRepeatedAfterAKill(command: string, cwd: string, step: string, fact: string): string {
  const launcher = launcherOf(command, cwd)
  const repair = launcher === null ? '' : `${shellWord(process.execPath)} -e ${shellWord(RECREATE)} ${shellWord(launcher.file)}; fresh=$?; `
  const noted = launcher === null ? '' : `[ "$code" -ne ${KILLED} ] || printf '%s\\n' ${shellWord(launcher.file)} "$fresh" > ${shellWord(fact)}; `
  return `${step}; code=$?; [ "$code" -eq ${KILLED} ] || exit "$code"; ${repair}${step}; code=$?; ${noted}exit "$code"`
}

export function openNotedLauncherWait(launchDir: string, card: number, waits: LauncherWaits): void {
  const fact = killedLauncherPath(launchDir, card)
  if (!existsSync(fact))
    return
  const [file = '', fresh] = readFileSync(fact, 'utf8').split('\n')
  const ask = launcherWait({ tree: path.resolve(path.dirname(file), '..', '..'), name: path.basename(file), file, recreated: fresh === '0' }, KILLED, card)
  if (ask !== null)
    waits(ask)
  rmSync(fact)
}
