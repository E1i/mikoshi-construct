import type { WindowRequestRepository } from '../core/repositories/window-request-repository.js'
import type { Invoker } from '../owner/channel.js'
import { realpathSync } from 'node:fs'
import process from 'node:process'
import { REQUEST_DONE, REQUEST_REFUSED } from '../core/events/events.js'
import { asksForHelp, sayToOwnerChannel } from '../owner/channel.js'
import { invokerOf, REFUSED_EXIT, refusedOutsideTheOwner } from '../owner/say.js'
import { withOwnerShellBus } from '../owner/shell-bus.js'
import { roundLimitHeadRefusal } from '../policy/decisions/add.js'
import { OWNER_SOURCE, PREFIX } from '../policy/decisions/decisions.js'
import { ADD_COMMAND, CARD_FLAG, CARD_REFERENCE, endlessRefusal, FILE_FLAG, parseArgs, RELEASE_FLAG, sourceRefusal, STANDING_FLAG, SUPERSEDES_FLAG, UNTIL_FLAG } from '../policy/decisions/writer.js'
import { OWNER_SHELL_PORTS, runRequest, sessionOfAnyClient } from '../window/window-door.js'

export const OWNER_SHELL_USAGE = `usage: ${ADD_COMMAND} [${SUPERSEDES_FLAG} D-M]... [${CARD_FLAG} #N]... [--creates <path>]... [${RELEASE_FLAG} <plan id>] [${UNTIL_FLAG} <YYYY-MM-DDTHH:MMZ>] [${STANDING_FLAG}] "[owner] <decision>"`

const OWNER_SHELL_SESSION = 'owner-shell'
const CREATES_FLAG = '--creates'

export type WindowRequestRun = (requests: WindowRequestRepository, argv: readonly string[], now: Date, session: string, out: (line: string) => void) => number

export function splitCreates(args: readonly string[]): { creates: string[], rest: string[] } {
  const creates: string[] = []
  const rest: string[] = []
  for (let index = 0; index < args.length; index += 1) {
    const value = args[index + 1]
    if (args[index] === CREATES_FLAG && value !== undefined && !value.startsWith('--')) {
      creates.push(value)
      index += 1
    }
    else {
      rest.push(args[index]!)
    }
  }
  return { creates, rest }
}

function cardsNamed(args: readonly string[]): number[] {
  return args.flatMap((arg, index) => {
    const value = args[index + 1]
    return arg === CARD_FLAG && value !== undefined && CARD_REFERENCE.test(value) ? [Number(CARD_REFERENCE.exec(value)![1])] : []
  })
}

function headRefusalIn(args: readonly string[], requests: WindowRequestRepository): string | null {
  return args.filter(arg => !arg.startsWith('--')).map(arg => roundLimitHeadRefusal(arg.trim(), pr => requests.observedHeadsOf(pr))).find(refusal => refusal !== null) ?? null
}

function requestWidening(requests: WindowRequestRepository, cards: readonly number[], creates: readonly string[], now: Date, session: string, out: (line: string) => void, run: WindowRequestRun): boolean {
  const change = creates.map(file => `+${file}`).join(',')
  return cards.every(card => run(requests, ['amend', '--card', String(card), '--touches', change, '--auto-confirm'], now, session, out) === 0)
}

export function requestDecision(args: readonly string[], requests: WindowRequestRepository, now: Date, session: string, out: (line: string) => void, run: WindowRequestRun): number {
  const { creates, rest } = splitCreates(args)
  const headRefusal = headRefusalIn(rest, requests)
  if (headRefusal !== null) {
    out(headRefusal)
    return 1
  }
  if (creates.length > 0) {
    const cards = cardsNamed(rest)
    if (cards.length === 0) {
      out(`${PREFIX}${CREATES_FLAG} names a file a card's decision requires and needs --card; nothing requested`)
      return 2
    }
    if (!requestWidening(requests, cards, creates, now, session, out, run))
      return 1
  }
  const lines: string[] = []
  const code = run(requests, ['decisions:add', ...rest], now, session, line => lines.push(line))
  for (const line of lines)
    out(line)
  if (code === 0)
    out(`${PREFIX}not written yet: ${lines[0]?.match(/window\.request \d+/)?.[0] ?? 'the request'} waits for bus:run, which records it in the bus, rebuilds owner-decisions.md from the bus and answers ${REQUEST_DONE} or ${REQUEST_REFUSED}; while bus:run is down nothing is written`)
  return code
}

function ownerShellDecisionOf(args: readonly string[]): ReturnType<typeof parseArgs> {
  const { rest } = splitCreates(args)
  return rest.includes(FILE_FLAG) ? null : parseArgs(rest)
}

function decisionBeforeTheBus(args: readonly string[], invoker: Invoker, out: (line: string) => void, err: (line: string) => void): number | null {
  if (asksForHelp(args)) {
    out(`${PREFIX}${OWNER_SHELL_USAGE}`)
    return 0
  }
  if (ownerShellDecisionOf(args) === null) {
    err(`${PREFIX}${OWNER_SHELL_USAGE}`)
    return 2
  }
  return refusedOutsideTheOwner(`${PREFIX}${ADD_COMMAND}`, invoker, err) ? REFUSED_EXIT : null
}

export function requestFromOwnerShell(args: string[], channel: string, requests: WindowRequestRepository, now: Date, out: (line: string) => void, err: (line: string) => void, run: WindowRequestRun): number {
  const parsed = ownerShellDecisionOf(args)
  if (parsed === null) {
    err(`${PREFIX}${OWNER_SHELL_USAGE}`)
    return 2
  }
  const refusal = sourceRefusal(parsed.text) ?? endlessRefusal(args, parsed)
  if (refusal !== null) {
    err(refusal)
    return 1
  }
  const headRefusal = headRefusalIn([parsed.text], requests)
  if (headRefusal !== null) {
    err(headRefusal)
    return 1
  }
  sayToOwnerChannel(channel, parsed.text.slice(OWNER_SOURCE.length), now)
  return requestDecision(['--from', 'answer', ...args], requests, now, OWNER_SHELL_SESSION, out, run)
}

if (process.argv[1] !== undefined && realpathSync(process.argv[1]) === import.meta.filename) {
  process.exitCode = decisionBeforeTheBus(process.argv.slice(2), invokerOf(process.env, sessionOfAnyClient(process.env)), line => console.log(line), line => console.error(line))
    ?? withOwnerShellBus(OWNER_SHELL_PORTS, ({ requests }, channel) => requestFromOwnerShell(process.argv.slice(2), channel, requests, new Date(), line => console.log(line), line => console.error(line), runRequest))
}
