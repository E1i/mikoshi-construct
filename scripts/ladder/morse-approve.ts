import type { CardBus } from './hash.js'
import process from 'node:process'
import { pnpmCommand } from '../core/command-registry/owner-commands.js'
import { cardNumberOf } from './approval.js'
import { handoffJournalPath, morseApprove } from './hash.js'

const USAGE = `usage: morse-approve.ts <brief> <card>; it writes only an approval by morse, an owner approval is ${pnpmCommand('approve')}`

interface MorseApproveArgs {
  briefPath: string
  card: number
}

export function morseApproveArgs(argv: string[]): MorseApproveArgs | string {
  const positional = argv
  if (positional.length !== 2 || positional.some(arg => arg.startsWith('-')))
    return USAGE
  const card = cardNumberOf(positional[1]!)
  if (card === undefined)
    return `card: expected a card number, got '${positional[1]}'\n${USAGE}`
  return { briefPath: positional[0]!, card }
}

export async function runMorseApprove(argv: string[], bus: CardBus): Promise<void> {
  const args = morseApproveArgs(argv)
  if (typeof args === 'string') {
    console.error(args)
    process.exitCode = 1
    return
  }
  try {
    const approval = await morseApprove(args.briefPath, { ...bus, card: args.card, journalPath: handoffJournalPath(), now: new Date() })
    console.log(approval.line)
    if (approval.suggestion !== undefined)
      console.log(approval.suggestion)
  }
  catch (error) {
    console.error(error instanceof Error ? error.message : String(error))
    process.exitCode = 1
  }
}
