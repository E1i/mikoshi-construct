import { ownerAnswersOfTheBus, sessionOfAnyClient, windowRequestBus } from '../supervisor/composition.js'
import { optionSaid, requestFromWindow, requestRepositoryOver, runRequest } from './window-requests.js'

const OWNER_SHELL_PORTS = {
  answersOf: ownerAnswersOfTheBus,
  requestsOf: requestRepositoryOver(windowRequestBus()),
}

export { optionSaid, OWNER_SHELL_PORTS, requestFromWindow, runRequest, sessionOfAnyClient }
