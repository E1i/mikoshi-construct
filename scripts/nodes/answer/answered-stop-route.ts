export type StopRoute = 'launch' | 'answer'

export interface StopWait {
  closed: boolean
  byTheOwner: boolean
}

export interface StoppedCard {
  openPr: number | null
  waits: readonly StopWait[]
}

export function answeredByTheOwner(waits: readonly StopWait[]): boolean {
  return waits.length > 0 && waits.every(wait => wait.closed) && waits.some(wait => wait.byTheOwner)
}

export function answeredStopRoute(stopped: StoppedCard): StopRoute | null {
  if (!answeredByTheOwner(stopped.waits))
    return null
  return stopped.openPr === null ? 'launch' : 'answer'
}

export function relaunchesOnItsAnswer(stopped: StoppedCard): boolean {
  return answeredStopRoute(stopped) === 'launch'
}
