import childProcess from 'node:child_process'
import { appendFileSync } from 'node:fs'
import { syncBuiltinESMExports } from 'node:module'
import process from 'node:process'

const REFUSED = /EPERM|operation not permitted/i
const REFUSED_STORE_LOCK = /ERR_PNPM_STORE_DIR_OPEN_OPERATION_LOCK/

function recordLine(text, pattern) {
  const trace = process.env.SANDBOX_TRACE
  const refused = text.split('\n').find(line => pattern.test(line))
  if (trace !== undefined && refused !== undefined)
    appendFileSync(trace, `${JSON.stringify({ file: process.env.SANDBOX_TRACE_FILE ?? '', test: process.env.SANDBOX_TRACE_TEST ?? '', refused: refused.trim() })}\n`)
}

function record(error) {
  recordLine(String(error instanceof Error ? error.message : error), REFUSED)
}

process.on('uncaughtExceptionMonitor', record)

const { execFileSync, spawn, spawnSync } = childProcess
childProcess.execFileSync = (...args) => {
  try {
    return execFileSync(...args)
  }
  catch (error) {
    if (error.code === 'EPERM')
      record(error)
    recordLine(String(error.stderr ?? ''), REFUSED_STORE_LOCK)
    throw error
  }
}
childProcess.spawnSync = (...args) => {
  const result = spawnSync(...args)
  if (result.error !== undefined)
    record(result.error)
  return result
}
childProcess.spawn = (...args) => {
  const child = spawn(...args)
  child.on('error', record)
  return child
}
syncBuiltinESMExports()
