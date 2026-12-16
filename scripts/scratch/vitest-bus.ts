import process from 'node:process'
import { GH_ACCOUNT_VARIABLE } from '../core/bus-path.js'
import { BUS_DB_VARIABLE } from '../core/db.js'
import { busWithCardStarted } from '../tests/ghosts/card-started-bus.js'

delete process.env[GH_ACCOUNT_VARIABLE]
process.env[BUS_DB_VARIABLE] = busWithCardStarted([]).file
