import { realpathSync } from 'node:fs'
import process from 'node:process'
import { fileURLToPath } from 'node:url'
import { defaultBusPath } from '../core/layout/bus-path.js'
import { shadowReport } from '../core/session/report.js'
import { busProjections, SESSION_BUS } from './composition.js'

function sinceOf(argv: string[]): string {
  const index = argv.indexOf('--since')
  return index === -1 ? '' : argv[index + 1] ?? ''
}

function main(): number {
  const db = SESSION_BUS.openBus(defaultBusPath())
  try {
    console.log(shadowReport(db, sinceOf(process.argv), busProjections()).join('\n'))
    return 0
  }
  finally {
    db.close()
  }
}

if (process.argv[1] !== undefined && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url))
  process.exitCode = main()
