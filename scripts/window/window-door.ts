import { ownerAnswersOfTheBus, windowRequestBus } from '../supervisor/composition.js'
import { optionSaid, requestFromWindow, requestRepositoryOver, runRequest, SESSION_VARIABLE } from './window-requests.js'

const OWNER_SHELL_PORTS = {
  answersOf: ownerAnswersOfTheBus,
  requestsOf: requestRepositoryOver(windowRequestBus()),
}

export { optionSaid, OWNER_SHELL_PORTS, requestFromWindow, runRequest, SESSION_VARIABLE }
