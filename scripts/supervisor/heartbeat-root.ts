import type { OpenSessionBeats } from '../core/repositories/session-beat-repository.js'
import { realpathSync } from 'node:fs'
import process from 'node:process'
import { fileURLToPath } from 'node:url'
import { defaultBusPath } from '../core/layout/bus-path.js'
import { sessionBeatsAt } from '../core/repositories/session-beat-repository.js'
import { CLIENT_REFUSED } from '../ports/client/index.js'
import { clientAdapterOfTheBus, SESSION_BUS } from './composition.js'
import { heartbeatOf, runHeartbeatOn } from './heartbeat.js'

const ROLE_OF_AN_UNSTAMPED_CARD_SESSION = 'launch'

export function runHeartbeatOnTheRecordedClient(open: OpenSessionBeats, env: NodeJS.ProcessEnv, session: string | undefined, busPath: () => string, now: () => Date): number {
  const beat = heartbeatOf(env, session)
  if (beat === null)
    return 0
  const client = clientAdapterOfTheBus(beat.stamp?.role ?? ROLE_OF_AN_UNSTAMPED_CARD_SESSION)
  if ('kind' in client) {
    console.error(`[heartbeat] ${CLIENT_REFUSED}: ${client.reason.replaceAll('\n', ' ')}`)
    return 0
  }
  return runHeartbeatOn(open, client, env, session, busPath(), now)
}

if (process.argv[1] !== undefined && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url))
  process.exitCode = runHeartbeatOnTheRecordedClient(sessionBeatsAt(SESSION_BUS), process.env, process.argv[2], defaultBusPath, () => new Date())
