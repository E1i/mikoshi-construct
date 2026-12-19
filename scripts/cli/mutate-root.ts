import type { MutationJudgedPort } from '../../src/commands/mutate/journal.js'
import { realpathSync } from 'node:fs'
import process from 'node:process'
import { runMain } from 'citty'
import { createMain } from '../../src/command-tree.js'
import { BUS_CONTRACT, LAUNCH_BUS_PARTS } from '../core/bus-adapter.js'
import { defaultBusPath } from '../core/bus-path.js'
import { busIntakePorts } from '../intake/intake-ports.js'
import { launchWaitsOf } from '../nodes/launch/lane-assign.js'
import { BOARD_BUS } from './board-page/board-bus.js'
import * as mutate from './mutate.js'

const MUTATE_SUBCOMMAND = 'mutate'

export function busMutationJudged(busPath: string): MutationJudgedPort {
  return mutate.busMutationJudged(BUS_CONTRACT, busPath)
}

async function main(): Promise<void> {
  const db = BUS_CONTRACT.open(defaultBusPath())
  try {
    await runMain(createMain(() => BOARD_BUS, { ...busIntakePorts(db), cardWaits: launchWaitsOf(LAUNCH_BUS_PARTS, db), mutationJudged: busMutationJudged(defaultBusPath()) }), { rawArgs: [MUTATE_SUBCOMMAND, ...process.argv.slice(2)] })
  }
  finally {
    db.close()
  }
}

if (process.argv[1] !== undefined && realpathSync(process.argv[1]) === import.meta.filename)
  await main()
