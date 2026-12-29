import { realpathSync } from 'node:fs'
import process from 'node:process'
import { fileURLToPath } from 'node:url'
import { windowClientOfTheBus } from '../supervisor/composition.js'
import { PREFIX } from './loop.js'
import { PRE_COMPACT, realPreCompactDeps, runPreCompact } from './pre-compact.js'

if (process.argv[1] !== undefined && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const client = windowClientOfTheBus()
  if ('kind' in client)
    console.error(`${PREFIX}${PRE_COMPACT} ${client.reason}`)
  else
    process.exitCode = runPreCompact(realPreCompactDeps(client, process.env, Date.now))
}
