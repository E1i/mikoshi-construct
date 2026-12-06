import { realpathSync } from 'node:fs'
import process from 'node:process'
import { fileURLToPath } from 'node:url'
import { runInboxOn } from '../core/inbox.js'
import { cardBusOfTheBus, INBOX_PR_READINGS, openComposedBus } from '../supervisor/composition.js'

if (process.argv[1] !== undefined && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const db = openComposedBus()
  try {
    process.exitCode = runInboxOn(cardBusOfTheBus(db), cardId => INBOX_PR_READINGS.mergedAt(db, cardId), line => console.log(line))
  }
  finally {
    db.close()
  }
}
