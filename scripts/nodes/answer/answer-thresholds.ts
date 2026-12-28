import os from 'node:os'
import { defaultBusPath } from '../../core/layout/bus-path.js'
import { CARD_SIZE_VARIABLE, CARD_VARIABLE } from '../../ports/session.js'
import { projectRoot, realExitReadings, UNKNOWN } from '../../window/eddies-measure.js'

const ANSWER_READS_NO_OWN_SESSION = { ownSession: () => null }

function answerReadingsOf(env: NodeJS.ProcessEnv, size: string | null) {
  return realExitReadings(ANSWER_READS_NO_OWN_SESSION, { [CARD_VARIABLE]: 'answer', ...(size === null ? {} : { [CARD_SIZE_VARIABLE]: size }) }, os.homedir(), projectRoot(env), defaultBusPath())
}

export function contextWarnOfEddies(env: NodeJS.ProcessEnv, size: string | null = null): number | null {
  const warn = answerReadingsOf(env, size).contextWarn
  return warn === UNKNOWN ? null : warn
}

export function spendWarnOfEddies(env: NodeJS.ProcessEnv): number | null {
  const warn = answerReadingsOf(env, null).spendWarn
  return warn === UNKNOWN ? null : warn
}
