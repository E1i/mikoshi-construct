import type { DatabaseSync } from 'node:sqlite'

export type BlocksOfLine = (line: unknown) => string | null

export function registerCardFunctions(db: DatabaseSync, blocks: string, blocksOfLine: BlocksOfLine): DatabaseSync {
  db.function(blocks, { deterministic: true }, blocksOfLine)
  return db
}
