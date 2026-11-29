import process from 'node:process'
import { heavyStep } from '../quality/lock.js'
import { prepush, processParts } from './prepush.js'

process.exitCode = await prepush(processParts(heavyStep))
