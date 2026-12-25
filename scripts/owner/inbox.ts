import type { MergedAt, OwnerInboxBus } from '../core/inbox.js'
import { runInboxOn } from '../core/inbox.js'

export interface OwnerInboxReads {
  inbox: () => OwnerInboxBus
  mergedAt: MergedAt
}

export function runOwnerInbox(answers: OwnerInboxReads, write: (line: string) => void): number {
  return runInboxOn(answers.inbox(), answers.mergedAt, write)
}
