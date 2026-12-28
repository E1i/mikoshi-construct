import { existsSync, readFileSync, realpathSync } from 'node:fs'
import os from 'node:os'
import process from 'node:process'
import { fileURLToPath } from 'node:url'
import { defaultBusPath } from '../core/layout/bus-path.js'
import { handoffDirOf } from '../core/layout/handoff-dir.js'
import { cardBodiesOn } from '../core/repositories/card-body-repository.js'
import { parkedDependsOf } from '../intake/parking-reads.js'
import { busPortAt } from '../supervisor/composition.js'
import { runHandoffCheck } from './handoff-check.js'

if (process.argv[1] !== undefined && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))) {
  process.exitCode = runHandoffCheck(process.argv.slice(2), {
    exists: existsSync,
    read: file => readFileSync(file, 'utf8'),
    parked: () => parkedDependsOf(cardBodiesOn(busPortAt(defaultBusPath()))),
    home: os.homedir(),
    handoffDir: handoffDirOf(process.env, os.homedir(), process.cwd()),
    out: line => process.stdout.write(`${line}\n`),
    err: line => process.stderr.write(`${line}\n`),
  })
}
