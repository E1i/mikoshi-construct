import type { Invoker } from './channel.js'
import { DECISIONS_DROP_REQUEST, decisionsDropAskOf, pnpmCommand, USAGE_EXIT } from '../core/command-registry/owner-commands.js'
import { PREFIX } from '../policy/decisions/decisions.js'
import { asksForHelp } from './channel.js'
import { REFUSED_EXIT, refusedOutsideTheOwner } from './say.js'

type Say = (line: string) => void

export function dropBeforeTheBus(args: readonly string[], usage: string, invoker: Invoker, out: Say, err: Say): number | null {
  if (asksForHelp(args)) {
    out(`${PREFIX}${usage}`)
    return 0
  }
  if (decisionsDropAskOf(args) === null) {
    err(`${PREFIX}${usage}`)
    return USAGE_EXIT
  }
  return refusedOutsideTheOwner(`${PREFIX}${pnpmCommand(DECISIONS_DROP_REQUEST)}`, invoker, err) ? REFUSED_EXIT : null
}
