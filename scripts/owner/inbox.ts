import type { DatabaseSync } from 'node:sqlite'
import type { InboxPrReadings, OwnerInboxBus } from '../core/inbox.js'
import { runInboxOn } from '../core/inbox.js'

export interface OwnerInboxParts {
  open: () => DatabaseSync
  cardBusOf: (db: DatabaseSync) => OwnerInboxBus
  prs: InboxPrReadings
}

export function runOwnerInbox(parts: OwnerInboxParts, write: (line: string) => void): number {
  const db = parts.open()
  try {
    return runInboxOn(parts.cardBusOf(db), cardId => parts.prs.mergedAt(db, cardId), write)
  }
  finally {
    db.close()
  }
}
