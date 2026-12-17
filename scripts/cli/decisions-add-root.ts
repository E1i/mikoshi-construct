import type { DatabaseSync } from 'node:sqlite'
import type { Invoker } from '../owner/channel.js'
import { realpathSync } from 'node:fs'
import os from 'node:os'
import process from 'node:process'
import { BUS_CONTRACT } from '../core/bus-adapter.js'
import { defaultBusPath } from '../core/bus-path.js'
import { REQUEST_DONE, REQUEST_REFUSED } from '../core/events.js'
import { asksForHelp, ownerChannelOfBus, sayToOwnerChannel } from '../owner/channel.js'
import { invokerOf, REFUSED_EXIT, refusedOutsideTheOwner } from '../owner/say.js'
import { roundLimitHeadRefusal } from '../policy/decisions/add.js'
import { OWNER_SOURCE, PREFIX } from '../policy/decisions/decisions.js'
import { ADD_COMMAND, CARD_FLAG, CARD_REFERENCE, FILE_FLAG, parseArgs, SETTLED_FLAG, sourceRefusal, SUPERSEDES_FLAG, UNTIL_FLAG } from '../policy/decisions/writer.js'
import { observedHeadsOnTheBus, runRequest, SESSION_VARIABLE } from '../window/window-door.js'

export const OWNER_SHELL_USAGE = `usage: ${ADD_COMMAND} [${SUPERSEDES_FLAG} D-M]... [${CARD_FLAG} #N]... [--creates <path>]... [${UNTIL_FLAG} <YYYY-MM-DDTHH:MMZ>] "[owner] <decision>"`
const FLAGS_THE_BUS_KEEPS = [FILE_FLAG, SETTLED_FLAG]

const OWNER_SHELL_SESSION = 'owner-shell'
const CREATES_FLAG = '--creates'

export type WindowRequestRun = (argv: readonly string[], db: DatabaseSync, now: Date, session: string, out: (line: string) => void) => number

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

function headRefusalIn(args: readonly string[], db: DatabaseSync): string | null {
  return args.filter(arg => !arg.startsWith('--')).map(arg => roundLimitHeadRefusal(arg.trim(), pr => observedHeadsOnTheBus(db, pr))).find(refusal => refusal !== null) ?? null
}

function requestWidening(db: DatabaseSync, cards: readonly number[], creates: readonly string[], now: Date, session: string, out: (line: string) => void, run: WindowRequestRun): boolean {
  const change = creates.map(file => `+${file}`).join(',')
  return cards.every(card => run(['amend', '--card', String(card), '--touches', change, '--auto-confirm'], db, now, session, out) === 0)
}

export function requestDecision(args: readonly string[], db: DatabaseSync, now: Date, session: string, out: (line: string) => void, run: WindowRequestRun): number {
  const { creates, rest } = splitCreates(args)
  const headRefusal = headRefusalIn(rest, db)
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
    if (!requestWidening(db, cards, creates, now, session, out, run))
      return 1
  }
  const lines: string[] = []
  const code = run(['decisions:add', ...rest], db, now, session, line => lines.push(line))
  for (const line of lines)
    out(line)
  if (code === 0)
    out(`${PREFIX}not written yet: ${lines[0]?.match(/window\.request \d+/)?.[0] ?? 'the request'} waits for bus:run, which records it in the bus, rebuilds owner-decisions.md from the bus and answers ${REQUEST_DONE} or ${REQUEST_REFUSED}; while bus:run is down nothing is written`)
  return code
}

function ownerShellDecisionOf(args: readonly string[]): ReturnType<typeof parseArgs> {
  const { rest } = splitCreates(args)
  return FLAGS_THE_BUS_KEEPS.some(flag => rest.includes(flag)) ? null : parseArgs(rest)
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

export function requestFromOwnerShell(args: string[], channel: string, db: DatabaseSync, now: Date, out: (line: string) => void, err: (line: string) => void, run: WindowRequestRun): number {
  const parsed = ownerShellDecisionOf(args)
  if (parsed === null) {
    err(`${PREFIX}${OWNER_SHELL_USAGE}`)
    return 2
  }
  const source = sourceRefusal(parsed.text)
  if (source !== null) {
    err(source)
    return 1
  }
  const headRefusal = headRefusalIn([parsed.text], db)
  if (headRefusal !== null) {
    err(headRefusal)
    return 1
  }
  sayToOwnerChannel(channel, parsed.text.slice(OWNER_SOURCE.length), now)
  return requestDecision(['--from', 'answer', ...args], db, now, OWNER_SHELL_SESSION, out, run)
}

export function withOwnerShellBus(run: (db: DatabaseSync, channel: string) => number): number {
  const busPath = defaultBusPath()
  const db = BUS_CONTRACT.open(busPath)
  try {
    return run(db, ownerChannelOfBus(os.homedir(), busPath))
  }
  finally {
    db.close()
  }
}

if (process.argv[1] !== undefined && realpathSync(process.argv[1]) === import.meta.filename) {
  process.exitCode = decisionBeforeTheBus(process.argv.slice(2), invokerOf(process.env, process.env[SESSION_VARIABLE]), line => console.log(line), line => console.error(line))
    ?? withOwnerShellBus((db, channel) => requestFromOwnerShell(process.argv.slice(2), channel, db, new Date(), line => console.log(line), line => console.error(line), runRequest))
}
