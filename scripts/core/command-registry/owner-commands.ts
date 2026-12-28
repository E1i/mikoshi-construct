import { answerBinCommand, cardTargetOf, commandFor, commandLine, MIKO_START, OWNER_ANSWER_START, OWNER_WORDS_PLACEHOLDER, quotedWords } from './consumer-commands.js'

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

export const CARD_ACTIONS = ['launch', 'takeover', 'stop', 'drop'] as const satisfies readonly OwnerMove[]

export type CardAction = typeof CARD_ACTIONS[number]

export const OWNER_MOVE_REQUESTS = ['owner.stop', 'owner.launch', 'owner.takeover', 'owner.requeue', 'owner.drop'] as const satisfies readonly `owner.${OwnerMove}`[]

export type OwnerMoveRequest = typeof OWNER_MOVE_REQUESTS[number]

const REQUEST_SCRIPT = 'bus:request'
const CARD_FLAG = '--card'
const TASK_FLAG = '--task'
export const REASON_FLAG = '--reason'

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

export const DECISIONS_DROP_REQUEST = 'decisions:drop'
export const YES_FLAG = '--yes'
export const USAGE_EXIT = 2
const DECISION_REFERENCE = /^D-([1-9]\d*)$/

export interface DecisionsDropAsk {
  decisions: readonly number[]
  reason: string | null
  yes: boolean
}

export function decisionsDropArguments({ decisions, reason, yes }: DecisionsDropAsk): string[] {
  return [...decisions.map(decisionId => `D-${decisionId}`), ...(reason === null ? [] : [REASON_FLAG, reason]), ...(yes ? [YES_FLAG] : [])]
}

export function decisionsDropCommand(ask: DecisionsDropAsk): string {
  return pnpmCommand(DECISIONS_DROP_REQUEST, ...decisionsDropArguments({ ...ask, reason: ask.reason === null ? null : quotedWords(ask.reason) }))
}

export function decisionsDropAskOf(argv: readonly string[]): DecisionsDropAsk | null {
  const at = argv.indexOf(REASON_FLAG)
  const reason = at === -1 ? null : (flagValueOf(argv, REASON_FLAG) ?? '').replace(/\s+/g, ' ').trim()
  const rest = argv.filter((word, index) => word !== YES_FLAG && (at === -1 || (index !== at && index !== at + 1)))
  const decisions = rest.map(word => Number(DECISION_REFERENCE.exec(word)?.[1]))
  if (reason === '' || decisions.length === 0 || !decisions.every(Number.isSafeInteger))
    return null
  return { decisions: [...new Set(decisions)], reason, yes: argv.includes(YES_FLAG) }
}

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

interface AskedOwnerMove {
  move: OwnerMove
  target: OwnerCommandArgument
  request: Record<string, unknown>
}

const MOVE_HEAD = `${BUS_REQUEST_COMMAND} `

function askedOwnerMoveOf(command: string | null): AskedOwnerMove | null {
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

export function cardActionOf(word: unknown): CardAction | null {
  return CARD_ACTIONS.find(action => action === word) ?? null
}

export function ownerMoveAnswerLine(action: CardAction, card: OwnerCommandArgument): string {
  const target = `${cardTargetOf(Number(card))} ${action}`
  return action === 'drop' ? answerBinCommand(target, OWNER_WORDS_PLACEHOLDER) : commandLine(OWNER_ANSWER_START, [target])
}

export function ownerMergeLine(pr: number): string {
  return `merge PR #${pr} (owner)`
}

export function ownerAnswerCommand(wait: OwnerWaitFacts): string {
  return wait.need === 'merge' && wait.pr !== null ? ownerMergeLine(wait.pr) : ownerOptionForm(wait.id)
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
  const answer = ownerAnswerCommand(wait)
  const thenAnswered = ` && ${answer}`
  if (asked?.endsWith(thenAnswered) === true)
    return asked
  const move = askedOwnerMoveOf(asked)
  if (move === null)
    return standingCommandOf(asked) ?? answer
  const action = cardActionOf(move.move)
  return action === null ? answer : `${ownerMoveAnswerLine(action, move.target)}${thenAnswered}`
}
