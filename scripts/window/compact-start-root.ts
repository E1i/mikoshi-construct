import { existsSync, readFileSync, realpathSync } from 'node:fs'
import process from 'node:process'
import { fileURLToPath } from 'node:url'
import { busWorktreeHome, defaultBusPath } from '../core/layout/bus-path.js'
import { windowClientOfTheBus } from '../supervisor/composition.js'
import { sourceOf, startContextOf } from './compact-start.js'
import { windowTreeHomes } from './exit.js'
import { PREFIX } from './loop.js'

if (process.argv[1] !== undefined && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const client = windowClientOfTheBus()
  if ('kind' in client) {
    console.error(`${PREFIX}compact-start: ${client.reason}`)
  }
  else {
    const treeHomes = windowTreeHomes(process.env, defaultBusPath(), busWorktreeHome)
    const context = startContextOf(client, sourceOf(readFileSync(0, 'utf8')), process.env, existsSync, process.cwd(), treeHomes)
    if (context !== null)
      process.stdout.write(context)
  }
}
