import { questionLines } from '../scripts/cli/board-page/question-options.js'
import * as busReadings from '../scripts/core/bus-readings.js'
import { createMain } from './command-tree.js'
import { boardBusBindingOf } from './commands/board/bus-binding.js'

export const BOARD_BUS = boardBusBindingOf(busReadings)

export const LIVENESS_BUS = BOARD_BUS.readOnly

export const main = createMain(() => BOARD_BUS, { questionLines })
