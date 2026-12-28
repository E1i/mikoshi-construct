import type { Invoker } from './channel.js'
import { realpathSync } from 'node:fs'
import os from 'node:os'
import process from 'node:process'
import { fileURLToPath } from 'node:url'
import { pnpmCommand } from '../core/command-registry/owner-commands.js'
import { defaultBusPath } from '../core/layout/bus-path.js'
import { SESSION_VARIABLE } from '../ports/client/claude/adapter.js'
import { asksForHelp, invokerOf, ownerChannelOfBus, ownerIdentityRefusal, sayToOwnerChannel } from './channel.js'

export { invokerOf } from './channel.js'

export const PREFIX = '[owner:say] '
export const USAGE = `usage: ${pnpmCommand('owner:say', '"<the owner\'s words>"')}`
export const REFUSED_EXIT = 1

export function refusedOutsideTheOwner(command: string, invoker: Invoker, err: (line: string) => void): boolean {
  const refusal = ownerIdentityRefusal(command, invoker)
  if (refusal !== null)
    err(refusal)
  return refusal !== null
}

export function runOwnerSay(args: readonly string[], channel: string, now: Date, out: (line: string) => void, invoker: Invoker): number {
  if (asksForHelp(args)) {
    out(`${PREFIX}${USAGE}`)
    return 0
  }
  if (args.length !== 1 || args[0]!.trim() === '' || args[0]!.startsWith('--')) {
    out(`${PREFIX}${USAGE}`)
    return 2
  }
  if (refusedOutsideTheOwner(`${PREFIX}owner:say`, invoker, out))
    return REFUSED_EXIT
  out(`${PREFIX}${sayToOwnerChannel(channel, args[0]!, now)}`)
  return 0
}

if (process.argv[1] !== undefined && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url))
  process.exitCode = runOwnerSay(process.argv.slice(2), ownerChannelOfBus(os.homedir(), defaultBusPath()), new Date(), line => console.log(line), invokerOf(process.env, process.env[SESSION_VARIABLE]))
