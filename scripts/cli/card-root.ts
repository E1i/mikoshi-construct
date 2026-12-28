import type { CardDeps, CardRequest } from './card.js'
import { realpathSync } from 'node:fs'
import process from 'node:process'
import { BUS_CONTRACT } from '../core/bus-adapter.js'
import { busCardReads } from '../core/bus-readings.js'
import { cardReadsOf } from '../core/card/card-reads.js'
import { pnpmCommand } from '../core/command-registry/owner-commands.js'
import { defaultBusPath } from '../core/layout/bus-path.js'
import { cardReadingsAt } from '../core/repositories/card-readings-repository.js'
import { CONTRACTS, isContract } from '../intake/card-contract.js'
import * as card from './card.js'

export const USAGE = `usage: ${pnpmCommand('card', '<N>', `(--contract <${CONTRACTS.join('|')}> | --md | --chain)`)}`

const CARD_NUMBER = /^#?([1-9]\d*)$/

export function cardRequestOf(args: readonly string[]): CardRequest | string {
  const [number, flag, contract, ...rest] = args
  const named = CARD_NUMBER.exec(number ?? '')?.[1]
  if (named === undefined || rest.length > 0)
    return USAGE
  if (flag === '--md' && contract === undefined)
    return { kind: 'md', card: Number(named) }
  if (flag === '--chain' && contract === undefined)
    return { kind: 'chain', card: Number(named) }
  if (flag !== '--contract' || contract === undefined)
    return USAGE
  return isContract(contract) ? { kind: 'contract', card: Number(named), contract } : `no contract ${contract}; ${USAGE}`
}

export function runCard(args: readonly string[], deps: Omit<CardDeps, 'readings'>): number {
  return card.runCard(cardRequestOf(args), { ...deps, readings: cardReadingsAt({ openReadOnly: BUS_CONTRACT.openReadOnly, chain: BUS_CONTRACT, cardReads: db => cardReadsOf(db, busCardReads(db)) }) })
}

if (process.argv[1] !== undefined && realpathSync(process.argv[1]) === import.meta.filename) {
  process.exitCode = runCard(process.argv.slice(2), {
    bus: defaultBusPath(),
    out: text => process.stdout.write(text),
    err: line => console.error(line),
  })
}
