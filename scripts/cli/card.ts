import type { DatabaseSync } from 'node:sqlite'
import type { CardReads } from '../core/card-reads.js'
import type { CardChainPort } from '../core/repositories/pull-request-observation-repository.js'
import type { CardBody, Contract } from '../intake/card-contract.js'
import { existsSync } from 'node:fs'
import { parseParkingFile } from '../../src/card/parking.js'
import { admittedCardRow, CARD_BODIES } from '../core/card-bodies.js'
import { ADMIT_COMMAND, pnpmCommand } from '../core/owner-commands.js'
import { ofCard as prsOfCard } from '../core/pr-readings.js'
import { cardChainReadsOf } from '../core/repositories/pull-request-observation-repository.js'
import { cardFields, contractOf } from '../intake/card-contract.js'
import { cardChain } from './card-chain.js'

export const PREFIX = '[card] '

export interface CardBus {
  openReadOnly: (busPath: string) => DatabaseSync
  chain: CardChainPort
}

export interface CardDeps {
  bus: string
  port: CardBus
  cardReads: (db: DatabaseSync) => CardReads
  out: (text: string) => void
  err: (line: string) => void
}

export type CardRequest = { kind: 'contract', card: number, contract: Contract } | { kind: 'md', card: number } | { kind: 'chain', card: number }

function holdsBodies(db: DatabaseSync): boolean {
  return db.prepare('SELECT 1 FROM sqlite_master WHERE type = \'table\' AND name = ?').get(CARD_BODIES) !== undefined
}

function readBodies<T>({ bus, port }: CardDeps, read: (db: DatabaseSync) => T | null): T | null {
  if (!existsSync(bus))
    return null
  const db = port.openReadOnly(bus)
  try {
    return holdsBodies(db) ? read(db) : null
  }
  finally {
    db.close()
  }
}

function bodyOf(deps: CardDeps, card: number): CardBody | null {
  return readBodies(deps, (db) => {
    const row = admittedCardRow(db, card)
    return row === null ? null : { admissionEventId: row.admission_event_id, text: row.text, textSha: row.text_sha, lane: row.lane, state: row.state, lastHeartbeat: deps.cardReads(db).lastHeartbeat(card) }
  })
}

export function runCard(request: CardRequest | string, deps: CardDeps): number {
  if (typeof request === 'string') {
    deps.err(`${PREFIX}${request}`)
    return 2
  }
  const chain = request.kind === 'chain' ? readBodies(deps, db => cardChain(cardChainReadsOf(db, deps.port.chain), request.card, prsOfCard(db, request.card).map(row => row.pr))) : null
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
