import { hostFaultInText } from '../ports/host-fault.js'

const LADDER_STOPS_THAT_ARE_NOT_FALLS = new Set(['done', 'base moved'])

export function ladderStopIsCardFall(status: string, reportText: string): boolean {
  return !LADDER_STOPS_THAT_ARE_NOT_FALLS.has(status) && hostFaultInText(reportText) === null
}
