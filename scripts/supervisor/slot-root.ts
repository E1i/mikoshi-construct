import { randomUUID } from 'node:crypto'
import { realpathSync } from 'node:fs'
import process from 'node:process'
import { setTimeout as sleep } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'
import { CARD_FLAG, runSlot, spawnInherited } from '../cli/slot.js'
import { defaultBusPath } from '../core/bus-path.js'
import { pnpmCommand } from '../core/owner-commands.js'
import { cardTransitions, LEASE_HOLDER_BUS, SESSION_BUS } from './composition.js'

const { HEAVY_RUNS, openBus } = SESSION_BUS

if (process.argv[1] !== undefined && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exitCode = await runSlot(process.argv.slice(2), {
    form: { heavyRuns: HEAVY_RUNS, usage: pnpmCommand('bus:slot', `<${HEAVY_RUNS.join(' | ')}>`, CARD_FLAG, '<card>', '--', '<command>') },
    bus: { ...LEASE_HOLDER_BUS, openBus },
    busPath: defaultBusPath(),
    session: randomUUID(),
    env: process.env,
    clock: () => new Date(),
    pause: sleep,
    spawn: spawnInherited,
    cards: cardTransitions(),
  })
}
