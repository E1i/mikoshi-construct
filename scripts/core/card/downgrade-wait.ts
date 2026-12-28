import { DOWNGRADE_WAIT_PREFIX } from '../../../src/card/downgrade-asked.js'

export { DOWNGRADE_WAIT_PREFIX, downgradeAskedOn, isDowngradeWait } from '../../../src/card/downgrade-asked.js'

export function downgradeWaitId(eventId: number, position = 1, asked = 1): string {
  return asked === 1 ? `${DOWNGRADE_WAIT_PREFIX}${eventId}` : `${DOWNGRADE_WAIT_PREFIX}${eventId}.${position}`
}
