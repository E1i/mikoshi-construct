import { realpathSync } from 'node:fs'
import process from 'node:process'
import { fileURLToPath } from 'node:url'
import { LEASE_HOLDERS } from '../core/bus-adapter.js'
import { roundReadsAt } from '../core/repositories/round-repository.js'
import { ownerSessionMain } from '../supervisor/session-view.js'

const COVERAGE_FLAG = '--coverage'

if (process.argv[1] !== undefined && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url))
  process.exitCode = ownerSessionMain({ file: LEASE_HOLDERS.defaultBusPath(), open: roundReadsAt(LEASE_HOLDERS) }, { args: process.argv.slice(2), coverageFlag: COVERAGE_FLAG }, line => console.log(line), () => new Date())
