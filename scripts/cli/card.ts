import type { CardReadingsAt } from '../core/repositories/card-readings-repository.js'
import type { CardBody, Contract } from '../intake/card-contract.js'
import { parseParkingFile } from '../../src/card/parking.js'
import { CARD_BODIES } from '../core/card/card-bodies.js'
import { ADMIT_COMMAND, pnpmCommand } from '../core/command-registry/owner-commands.js'
import { cardFields, contractOf } from '../intake/card-contract.js'
import { cardChain } from './card-chain.js'

export const PREFIX = '[card] '

export interface CardDeps {
  bus: string
  readings: CardReadingsAt
  out: (text: string) => void
  err: (line: string) => void
}

export type CardRequest = { kind: 'contract', card: number, contract: Contract } | { kind: 'md', card: number } | { kind: 'chain', card: number }

function bodyOf({ bus, readings }: CardDeps, card: number): CardBody | null {
  return readings<CardBody | null>(bus, null, (reads) => {
    const body = reads.currentBodyOf(card)
    return body === null ? null : { ...body, lastHeartbeat: reads.lastHeartbeat(card) }
  })
}

export function runCard(request: CardRequest | string, deps: CardDeps): number {
  if (typeof request === 'string') {
    deps.err(`${PREFIX}${request}`)
    return 2
  }
  const chain = request.kind === 'chain' ? deps.readings<ReturnType<typeof cardChain>>(deps.bus, null, reads => cardChain(reads.chain, request.card, reads.pullRequestsOf(request.card))) : null
  if (chain !== null) {
    deps.out(`${JSON.stringify(chain, null, 2)}\n`)
    return 0
  }
  const body = bodyOf(deps, request.card)
  if (body === null) {
    deps.err(`${PREFIX}card #${request.card} has no admitted text in ${CARD_BODIES} of ${deps.bus}; admit it through ${ADMIT_COMMAND}, then run ${pnpmCommand('bus:reduce')}`)
    return 1
  }
  if (request.kind !== 'contract') {
    deps.out(body.text)
    return 0
  }
  const parsed = parseParkingFile(`${request.card}.md`, body.text)
  if (parsed.kind === 'refused') {
    deps.err(`${PREFIX}card #${request.card}: the admitted text is refused by the card grammar: ${parsed.reason}`)
    return 1
  }
  deps.out(`${JSON.stringify(contractOf(cardFields(parsed.parked, body), request.contract), null, 2)}\n`)
  return 0
}
