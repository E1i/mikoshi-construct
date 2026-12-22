import { realpathSync } from 'node:fs'
import process from 'node:process'
import { fileURLToPath } from 'node:url'
import { cardBusOfTheBus, INBOX_PR_READINGS, openComposedBus } from '../supervisor/composition.js'
import { runOwnerInbox } from './inbox.js'

if (process.argv[1] !== undefined && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url))
  process.exitCode = runOwnerInbox({ open: () => openComposedBus(), cardBusOf: cardBusOfTheBus, prs: INBOX_PR_READINGS }, line => console.log(line))
