import { existsSync, readFileSync, realpathSync } from 'node:fs'
import process from 'node:process'
import { defaultDecisionsFile, runDecisionsRead, sessionCardOf } from '../policy/decisions/read.js'

if (process.argv[1] !== undefined && realpathSync(process.argv[1]) === import.meta.filename) {
  process.exitCode = runDecisionsRead(process.argv.slice(2), {
    decisions: defaultDecisionsFile(),
    exists: existsSync,
    read: file => readFileSync(file, 'utf8'),
    out: line => console.log(line),
    err: line => console.error(line),
    finding: line => console.error(line),
    card: sessionCardOf(process.env),
  })
}
