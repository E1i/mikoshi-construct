import type { OpenedSlots } from '../cli/slot.js'
import { randomUUID } from 'node:crypto'
import { realpathSync } from 'node:fs'
import process from 'node:process'
import { setTimeout as sleep } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'
import { CARD_FLAG, runSlot, spawnInherited } from '../cli/slot.js'
import { pnpmCommand } from '../core/command-registry/owner-commands.js'
import { defaultBusPath } from '../core/layout/bus-path.js'
import { heavyRunSlotsOf } from '../core/repositories/bus-run-repository.js'
import { cardTransitions, LEASE_HOLDER_BUS, SESSION_BUS } from './composition.js'

const { HEAVY_RUNS, openBus } = SESSION_BUS

function openSlots(busPath: string): OpenedSlots {
  const db = openBus(busPath)
  return { records: heavyRunSlotsOf(db, { ...LEASE_HOLDER_BUS, cardTransitions }), close: () => db.close() }
}

if (process.argv[1] !== undefined && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exitCode = await runSlot(process.argv.slice(2), {
    form: { heavyRuns: HEAVY_RUNS, usage: pnpmCommand('bus:slot', `<${HEAVY_RUNS.join(' | ')}>`, CARD_FLAG, '<card>', '--', '<command>') },
    openSlots,
    busPath: defaultBusPath(),
    session: randomUUID(),
    env: process.env,
    clock: () => new Date(),
    pause: sleep,
    spawn: spawnInherited,
  })
}
