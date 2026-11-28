import type { Invoker } from './channel.js'
import { realpathSync } from 'node:fs'
import os from 'node:os'
import process from 'node:process'
import { fileURLToPath } from 'node:url'
import { defaultBusPath } from '../core/bus-path.js'
import { pnpmCommand } from '../core/owner-commands.js'
import { SESSION_VARIABLE } from '../ports/client/claude/adapter.js'
import { CARD_VARIABLE, windowModeOf } from '../ports/session.js'
import { ownerChannelOfBus, ownerIdentityRefusal, sayToOwnerChannel } from './channel.js'

export const PREFIX = '[owner:say] '
export const USAGE = `usage: ${pnpmCommand('owner:say', '"<the owner\'s words>"')}`
export const REFUSED_EXIT = 1

function named(value: string | null | undefined): string | null {
  const trimmed = value?.trim() ?? ''
  return trimmed === '' ? null : trimmed
}

export function invokerOf(env: NodeJS.ProcessEnv, session: string | null | undefined): Invoker {
  return { card: named(env[CARD_VARIABLE]), window: windowModeOf(env), session: named(session) }
}

export function refusedOutsideTheOwner(command: string, invoker: Invoker, err: (line: string) => void): boolean {
  const refusal = ownerIdentityRefusal(command, invoker)
  if (refusal !== null)
    err(refusal)
  return refusal !== null
}

export function runOwnerSay(args: readonly string[], channel: string, now: Date, out: (line: string) => void, invoker: Invoker): number {
  if (refusedOutsideTheOwner(`${PREFIX}owner:say`, invoker, out))
    return REFUSED_EXIT
  if (args.length !== 1 || args[0]!.trim() === '' || args[0]!.startsWith('--')) {
    out(`${PREFIX}${USAGE}`)
    return 2
  }
  out(`${PREFIX}${sayToOwnerChannel(channel, args[0]!, now)}`)
  return 0
}

if (process.argv[1] !== undefined && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url))
  process.exitCode = runOwnerSay(process.argv.slice(2), ownerChannelOfBus(os.homedir(), defaultBusPath()), new Date(), line => console.log(line), invokerOf(process.env, process.env[SESSION_VARIABLE]))
