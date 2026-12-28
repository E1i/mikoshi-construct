import type { DatabaseSync } from 'node:sqlite'
import type { EitherJournal } from '../card/card-reads.js'
import type { ChainLog, ChainObservation, ChainRow } from '../session/chain.js'
import { CHAIN_OBSERVED, CHAIN_RESTARTED } from '../events/events.js'
import { chainOfCard, chainOfDir, observeChain } from '../session/chain.js'

export interface ChainJournal extends ChainLog {
  events: (db: DatabaseSync, query: { types: readonly string[], legacy: EitherJournal }) => { data: Record<string, unknown> | null }[]
}

export interface ChainRepository {
  ofCard: (cardId: number) => ChainRow | undefined
  ofDir: (dir: string) => ChainRow | undefined
  dirsOnTheBus: () => string[]
  observe: (ts: string, actor: string, chain: ChainObservation) => boolean
}

function byDir(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0
}

function chainDirsOnTheBus(db: DatabaseSync, log: ChainJournal): string[] {
  const dirs = log.events(db, { types: [CHAIN_OBSERVED, CHAIN_RESTARTED], legacy: 'either' }).map(event => event.data?.dir)
  return [...new Set(dirs.filter((dir): dir is string => typeof dir === 'string'))].sort(byDir)
}

export function chainRepositoryOf(db: DatabaseSync, log: ChainJournal): ChainRepository {
  return {
    ofCard: cardId => chainOfCard(db, cardId),
    ofDir: dir => chainOfDir(db, dir),
    dirsOnTheBus: () => chainDirsOnTheBus(db, log),
    observe: (ts, actor, chain) => observeChain(db, ts, actor, chain, log),
  }
}
