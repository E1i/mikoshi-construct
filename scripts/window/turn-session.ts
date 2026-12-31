import { rmSync } from 'node:fs'
import path from 'node:path'
import process from 'node:process'
import { messageOf } from '../core/layout/errors.js'
import { unlinkedText, writeAnew } from './unlinked-files.js'

export const TURN_SESSION_VARIABLE = 'MIKO_TURN_SESSION'
const FILE_PREFIX = 'miko-turn-session'

export interface TurnSession {
  client: string
  session: string
  checkout: string
}

function isTurnSession(value: unknown): value is TurnSession {
  const { client, session, checkout } = (value ?? {}) as Partial<Record<keyof TurnSession, unknown>>
  return [client, session, checkout].every(word => typeof word === 'string' && word !== '')
}

export function turnSessionIn(env: NodeJS.ProcessEnv): TurnSession | null {
  const file = env[TURN_SESSION_VARIABLE]
  if (!file)
    return null
  try {
    const noted: unknown = JSON.parse(unlinkedText(file) ?? 'null')
    return isTurnSession(noted) ? noted : null
  }
  catch {
    return null
  }
}

export class TurnSessionNote {
  readonly file: string

  constructor(handoffDir: string, private readonly turns: Pick<TurnSession, 'client' | 'checkout'>, private readonly say: (line: string) => void, loopPid: number = process.pid) {
    this.file = path.join(handoffDir, `${FILE_PREFIX}.${loopPid}.json`)
  }

  envOf(env: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
    return { ...env, [TURN_SESSION_VARIABLE]: this.file }
  }

  hold(session: string | null): void {
    try {
      if (session === null)
        this.drop()
      else
        writeAnew(this.file, `${JSON.stringify({ ...this.turns, session })}\n`)
    }
    catch (error) {
      this.say(`the session of the turn was not noted for the server of the window: ${messageOf(error)}`)
    }
  }

  drop(): void {
    rmSync(this.file, { force: true })
  }
}
