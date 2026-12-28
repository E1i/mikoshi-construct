import { existsSync, readFileSync, realpathSync } from 'node:fs'
import process from 'node:process'
import { fileURLToPath } from 'node:url'
import { busWorktreeHome, defaultBusPath } from '../core/layout/bus-path.js'
import { claudeAdapterWith } from '../ports/client/claude/adapter.js'
import { settingsFlag, shiftSettings } from '../ports/shift-settings.js'
import { sourceOf, startContextOf } from './compact-start.js'
import { windowTreeHomes } from './exit.js'

if (process.argv[1] !== undefined && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const treeHomes = windowTreeHomes(process.env, defaultBusPath(), busWorktreeHome)
  const context = startContextOf(claudeAdapterWith({ shiftSettings, settingsFlag }), sourceOf(readFileSync(0, 'utf8')), process.env, existsSync, process.cwd(), treeHomes)
  if (context !== null)
    process.stdout.write(context)
}
