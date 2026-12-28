import { realpathSync } from 'node:fs'
import process from 'node:process'
import { fileURLToPath } from 'node:url'
import { stampLogOutput } from './stamp.js'
import { runBgCommand } from './supervisor.js'

if (process.argv[1] !== undefined && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  stampLogOutput(process.env, () => new Date())
  await runBgCommand(process.argv.slice(2), process.env)
}
