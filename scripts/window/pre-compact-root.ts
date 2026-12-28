import { realpathSync } from 'node:fs'
import process from 'node:process'
import { fileURLToPath } from 'node:url'
import { claudeAdapterWith } from '../ports/client/claude/adapter.js'
import { settingsFlag, shiftSettings } from '../ports/shift-settings.js'
import { realPreCompactDeps, runPreCompact } from './pre-compact.js'

if (process.argv[1] !== undefined && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url))
  process.exitCode = runPreCompact(realPreCompactDeps(claudeAdapterWith({ shiftSettings, settingsFlag }), process.env, Date.now))
