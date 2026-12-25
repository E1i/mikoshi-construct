import { answerBinCommand, commandFor, commandLine, MIKO_START, OWNER_ANSWER_START, OWNER_WORDS_PLACEHOLDER } from './consumer-commands.js'

export type OwnerCommandArgument = string | number

const MOVING_REF = /\borigin\/main\b/

export interface NamedCommand { criterion: string, command: string }

export function movingRefRefusal(witnesses: readonly NamedCommand[]): string | null {
  const named = witnesses.find(witness => MOVING_REF.test(witness.command))
  return named === undefined ? null : `witness "${named.criterion}" names origin/main, which moves while the run goes; compare with HEAD, which the launcher pins at the base`
}

export function pnpmCommand(script: string, ...args: readonly OwnerCommandArgument[]): string {
  return commandLine('pnpm', [script, ...args])
}

export const ADMIT_COMMAND = pnpmCommand('intake', '--admit')

export function constructCommand(command: string, ...args: readonly OwnerCommandArgument[]): string {
  return commandLine('construct', [command, ...args])
}

export function npxConstructCommand(command: string, ...args: readonly OwnerCommandArgument[]): string {
  return commandLine('npx', ['mikoshi-construct', command, ...args])
}

export const QUALITY_COMMAND = pnpmCommand('run', 'quality')

export const INTAKE_COMMAND = pnpmCommand('intake')

export const HANDOFF_WRITE_COMMAND = pnpmCommand('handoff:write')

export const MIKO_COMMAND = pnpmCommand('miko')

export const MIKO_WATCH_COMMAND = pnpmCommand('miko:watch')

export const MIKO_EXIT_COMMAND = pnpmCommand('miko:exit')

export const OWNER_SAY_COMMAND = pnpmCommand('owner:say')

export const OWNER_ANSWER_COMMAND = pnpmCommand('owner:answer')
export const ownerOptionForm = (wait: string): string => `${OWNER_ANSWER_START} ${wait} <option> [comment]`
export const OWNER_COMMAND_COMMAND = pnpmCommand('owner:command')
export const TSX_COMMAND = pnpmCommand('exec', 'tsx')

export const PNPM_FORM_LABEL = 'pnpm form'

export const OWNER_MOVES = ['stop', 'launch', 'takeover', 'requeue', 'drop'] as const

export type OwnerMove = typeof OWNER_MOVES[number]

export const OWNER_MOVE_REQUESTS = ['owner.stop', 'owner.launch', 'owner.takeover', 'owner.requeue', 'owner.drop'] as const satisfies readonly `owner.${OwnerMove}`[]

export type OwnerMoveRequest = typeof OWNER_MOVE_REQUESTS[number]

const REQUEST_SCRIPT = 'bus:request'
const CARD_FLAG = '--card'
const TASK_FLAG = '--task'
const REASON_FLAG = '--reason'

export const BUS_REQUEST_COMMAND = pnpmCommand(REQUEST_SCRIPT)

export function isOwnerMoveRequest(kind: unknown): kind is OwnerMoveRequest {
  return typeof kind === 'string' && (OWNER_MOVE_REQUESTS as readonly string[]).includes(kind)
}

export function ownerMoveOf(request: OwnerMoveRequest): OwnerMove {
  return OWNER_MOVES[OWNER_MOVE_REQUESTS.indexOf(request)]!
}

export function ownerMoveFlag(move: OwnerMove): string {
  return move === 'requeue' ? TASK_FLAG : CARD_FLAG
}

export function ownerMoveCommand(move: OwnerMove, target: OwnerCommandArgument): string {
  return pnpmCommand(REQUEST_SCRIPT, OWNER_MOVE_REQUESTS[OWNER_MOVES.indexOf(move)]!, ownerMoveFlag(move), target)
}

export function ownerMoveUsage(): string {
  return OWNER_MOVES.map(move => `${OWNER_MOVE_REQUESTS[OWNER_MOVES.indexOf(move)]!} ${ownerMoveFlag(move)} <${move === 'requeue' ? 'task_key' : 'N'}>${move === 'drop' ? ` ${REASON_FLAG} <why the card is dropped>` : ''}`).join(' | ')
}

function flagValueOf(argv: readonly string[], flag: string): string | null {
  const at = argv.indexOf(flag)
  const value = at === -1 ? undefined : argv[at + 1]
  return value === undefined || value.startsWith('--') ? null : value
}

export function ownerMoveRequestOf(request: OwnerMoveRequest, argv: readonly string[]): Record<string, unknown> | null {
  const flag = ownerMoveFlag(ownerMoveOf(request))
  const target = flagValueOf(argv, flag)
  if (target === null)
    return null
  if (flag === TASK_FLAG)
    return { kind: request, task_key: target }
  const card = Number(target.replace(/^#/, ''))
  if (!Number.isInteger(card) || card <= 0)
    return null
  const reason = ownerMoveOf(request) === 'drop' ? flagValueOf(argv, REASON_FLAG) : null
  return { kind: request, card, ...(reason === null ? {} : { reason }) }
}

const ANSWERED_BY_ID = /^(?:Q\d+|W\d+(?:\.\d+)?)$/
const WINDOW_COMMANDS = [INTAKE_COMMAND, BUS_REQUEST_COMMAND].map(head => `${head} `)

export interface OwnerWaitFacts {
  id: string
  need: string
  card: number | null
  pr: number | null
}

export function windowCommandOf(command: string | null): string | null {
  return command !== null && WINDOW_COMMANDS.some(prefix => command.startsWith(prefix)) ? command : null
}

export interface AskedOwnerMove {
  move: OwnerMove
  target: OwnerCommandArgument
  request: Record<string, unknown>
}

const MOVE_HEAD = `${BUS_REQUEST_COMMAND} `

export function askedOwnerMoveOf(command: string | null): AskedOwnerMove | null {
  if (command === null || !command.startsWith(MOVE_HEAD))
    return null
  const [kind, ...argv] = command.slice(MOVE_HEAD.length).trim().split(/\s+/)
  if (!isOwnerMoveRequest(kind))
    return null
  const request = ownerMoveRequestOf(kind, argv)
  if (request === null)
    return null
  const target = request.task_key ?? request.card
  return typeof target === 'string' || typeof target === 'number' ? { move: ownerMoveOf(kind), target, request } : null
}

const MOVE_CONFIRMED = ':'

function moveConfirmation(move: OwnerMove): string {
  return `${move}${MOVE_CONFIRMED}`
}

export function ownerMoveAnswerLine(move: OwnerMove, card: number): string {
  return answerBinCommand(`#${card}`, `${moveConfirmation(move)} ${OWNER_WORDS_PLACEHOLDER}`)
}

export function ownerMoveReasonOf(move: OwnerMove, words: string): string | null {
  const confirmation = moveConfirmation(move)
  if (!words.toLowerCase().startsWith(confirmation))
    return null
  const reason = words.slice(confirmation.length).trim()
  return reason === '' ? words : reason
}

function answeredTargetOf(wait: OwnerWaitFacts): string {
  return ANSWERED_BY_ID.test(wait.id) || wait.card === null ? wait.id : `#${wait.card}`
}

export function ownerMergeLine(pr: number): string {
  return `merge PR #${pr} (owner)`
}

export function mergeWaitRefusal(waitId: string, pr: number): string {
  return `${waitId} closes when PR #${pr} merges, not on an answer; the owner runs: ${ownerMergeLine(pr)}; nothing moves`
}

export function ownerAnswerCommand(wait: OwnerWaitFacts): string {
  if (wait.need === 'merge' && wait.pr !== null)
    return ownerMergeLine(wait.pr)
  return answerBinCommand(answeredTargetOf(wait), OWNER_WORDS_PLACEHOLDER)
}

function ownerMoveAnswerCommand(wait: OwnerWaitFacts, move: OwnerMove): string {
  return answerBinCommand(answeredTargetOf(wait), `${moveConfirmation(move)} ${OWNER_WORDS_PLACEHOLDER}`)
}

export const START_BIN = commandFor('factory', 'installed')

export const MODE_FLAG = '--mode'

export const SAY_COMMAND = commandFor('say', 'installed')

const OWNER_SAYS = `${SAY_COMMAND} `

export function sayCommand(words: string): string {
  return `${SAY_COMMAND} "${words}"`
}

export function ghostProtocolWord(hours: number): string {
  return `ghost-protocol ${hours}h`
}

export function shardRenewalCommand(hours: number, mode: string): string {
  return `${sayCommand(ghostProtocolWord(hours))} && ${START_BIN} ${MODE_FLAG} ${mode}`
}

function standingCommandOf(asked: string | null): string | null {
  if (asked === MIKO_COMMAND)
    return MIKO_START
  return asked === MIKO_START || asked?.startsWith(OWNER_SAYS) === true ? asked : windowCommandOf(asked)
}

export function ownerWaitCommand(wait: OwnerWaitFacts, asked: string | null): string {
  const move = askedOwnerMoveOf(asked)
  if (move !== null)
    return ownerMoveAnswerCommand(wait, move.move)
  return standingCommandOf(asked) ?? ownerAnswerCommand(wait)
}
