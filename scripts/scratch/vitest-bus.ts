import process from 'node:process'
import { BUS_DB_VARIABLE, GH_ACCOUNT_VARIABLE } from '../core/bus-path.js'
import { busWithCardStarted } from '../tests/ghosts/card-started-bus.js'

delete process.env[GH_ACCOUNT_VARIABLE]
process.env[BUS_DB_VARIABLE] = busWithCardStarted([]).file
