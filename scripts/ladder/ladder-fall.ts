import { hostFaultInText } from '../ports/host-fault.js'

const LADDER_STOPS_THAT_ARE_NOT_FALLS = new Set(['done', 'base moved'])

export interface SessionEnding {
  result: string
  stderr: string
}

export function ladderStopIsCardFall(status: string, ending: SessionEnding): boolean {
  return !LADDER_STOPS_THAT_ARE_NOT_FALLS.has(status) && hostFaultInText(ending.result) === null && hostFaultInText(ending.stderr) === null
}
