import type { Measured } from './contract.js'

const TRY_AGAIN_AT = /\btry again at ([A-Z][a-z]{2}) (\d{1,2})(?:st|nd|rd|th), (\d{4})\s(\d{1,2}):(\d{2})\s(AM|PM)\b/
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
const HALF_DAY_HOURS = 12

function hourOf(onTheClock: number, half: string): number {
  return onTheClock % HALF_DAY_HOURS + (half === 'PM' ? HALF_DAY_HOURS : 0)
}

function tryAgainAtInTheMachineZone(message: string): string | null {
  const named = TRY_AGAIN_AT.exec(message)
  if (named === null)
    return null
  const [, monthName, day, year, clockHour, minute, half] = named as unknown as [string, string, string, string, string, string, string]
  const [month, hour] = [MONTHS.indexOf(monthName), hourOf(Number(clockHour), half)]
  const at = new Date(Number(year), month, Number(day), hour, Number(minute))
  const asNamed = Number(clockHour) >= 1 && Number(clockHour) <= HALF_DAY_HOURS && at.getMonth() === month && at.getDate() === Number(day) && at.getHours() === hour && at.getMinutes() === Number(minute)
  return asNamed ? at.toISOString() : null
}

const READ_BY_FORM = { 'try-again-at': tryAgainAtInTheMachineZone } as const

export type ResetForm = keyof typeof READ_BY_FORM

export const RESET_FORMS = Object.keys(READ_BY_FORM) as readonly ResetForm[]

export function resetOf(form: ResetForm, message: string): Measured<string> {
  return READ_BY_FORM[form](message) ?? { unmeasured: `no reset date could be read from what the client said: ${message}` }
}
