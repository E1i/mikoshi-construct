import type { MergedAt, OwnerInboxBus } from '../core/decisions/inbox.js'
import { runInboxOn } from '../core/decisions/inbox.js'

export interface OwnerInboxReads {
  inbox: () => OwnerInboxBus
  mergedAt: MergedAt
}

export function runOwnerInbox(answers: OwnerInboxReads, write: (line: string) => void): number {
  return runInboxOn(answers.inbox(), answers.mergedAt, write)
}
