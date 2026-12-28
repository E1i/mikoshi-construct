import { realpathSync } from 'node:fs'
import process from 'node:process'
import { fileURLToPath } from 'node:url'
import { openComposedBus, ownerAnswersOfTheBus } from '../supervisor/composition.js'
import { runOwnerInbox } from './inbox.js'

if (process.argv[1] !== undefined && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const db = openComposedBus()
  try {
    process.exitCode = runOwnerInbox(ownerAnswersOfTheBus(db), line => console.log(line))
  }
  finally {
    db.close()
  }
}
