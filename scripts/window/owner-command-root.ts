import type { OwnerCommandPorts } from './owner-command.js'
import { existsSync, realpathSync } from 'node:fs'
import os from 'node:os'
import process from 'node:process'
import { fileURLToPath } from 'node:url'
import { defaultBusPath } from '../core/layout/bus-path.js'
import { cardBodyReadsOf } from '../core/repositories/card-body-repository.js'
import { cardContract } from '../intake/card-contract.js'
import { processGit } from '../ports/git.js'
import { busContract, cardReadsOfTheBus } from '../supervisor/composition.js'
import { probesDirIn, runOwnerCommand } from './owner-command.js'

function busTouches(busPath: string): OwnerCommandPorts['touches'] {
  return (cardId) => {
    if (!existsSync(busPath))
      return null
    const db = busContract().openReadOnly(busPath)
    try {
      return cardContract(cardBodyReadsOf(db), cardReadsOfTheBus(db), cardId)?.touches ?? null
    }
    finally {
      db.close()
    }
  }
}

function realPorts(): OwnerCommandPorts {
  return {
    git: (cwd, args) => processGit.read(cwd, args, { maxBuffer: 256 * 1024 * 1024 }),
    touches: busTouches(defaultBusPath()),
    probesDir: probesDirIn(os.homedir()),
    out: line => process.stdout.write(`${line}\n`),
    err: line => process.stderr.write(`${line}\n`),
  }
}

if (process.argv[1] !== undefined && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url))
  process.exitCode = runOwnerCommand(process.argv.slice(2), realPorts())
