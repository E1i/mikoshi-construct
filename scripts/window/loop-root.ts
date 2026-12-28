import { mkdirSync, realpathSync, rmSync } from 'node:fs'
import process from 'node:process'
import { fileURLToPath } from 'node:url'
import { defaultBusPath } from '../core/layout/bus-path.js'
import { defaultHandoffDir } from '../core/layout/handoff-dir.js'
import { windowPresenceAt, windowRolesAt } from '../core/repositories/window-presence-repository.js'
import { statusOfFile } from '../core/session/handoff-status.js'
import { claudeAdapterWith } from '../ports/client/claude/adapter.js'
import { OsProcessTable } from '../ports/process-table.js'
import { settingsFlag, shiftSettings } from '../ports/shift-settings.js'
import { ROLE_BUS, WINDOW_SESSION_BUS } from '../supervisor/composition.js'
import { compoundCommandRefusal, CTRL_C_COUNT_FILE_VARIABLE, doubleCtrlCWatcher, doubleCtrlCWindowOf, endOnHangup, exitRequestFile, LOOP_BEAT_MS, loopInstance, mikoHandoff, mtimeOf, once, PREFIX, pressCountedIn, readerOf, repositoryContinuePrompt, runMikoLoop, runSession, runTabSession, sessionAndPauseSharingCtrlCs, TAB_WORD, windowCommandIn } from './loop.js'
import { windowEndObserver } from './role-end.js'

if (process.argv[1] !== undefined && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const window = windowCommandIn(claudeAdapterWith({ shiftSettings, settingsFlag }), process.cwd())
  if ('kind' in window) {
    console.error(`${PREFIX}${window.reason}`)
    process.exit(1)
  }
  const command = window.command(process.env)
  if (process.argv[2] === TAB_WORD) {
    process.on('SIGINT', () => {})
    process.exit(runTabSession(command, process.argv.slice(3), process.env))
  }
  const refusal = compoundCommandRefusal(command, window.variable)
  if (refusal !== null) {
    console.error(refusal)
    process.exit(1)
  }
  const instance = loopInstance(windowPresenceAt(WINDOW_SESSION_BUS), defaultBusPath(), process.pid, () => new Date(), line => console.error(line))
  const refused = instance.claim()
  if (refused !== null) {
    console.error(refused)
    process.exit(1)
  }
  const beating = setInterval(instance.beat, LOOP_BEAT_MS)
  beating.unref()
  const ctrlC = doubleCtrlCWatcher(Date.now, doubleCtrlCWindowOf(process.env))
  process.on('SIGINT', pressCountedIn(process.env[CTRL_C_COUNT_FILE_VARIABLE], ctrlC))
  const handoffDir = defaultHandoffDir()
  mkdirSync(handoffDir, { recursive: true })
  const handoff = mikoHandoff(handoffDir)
  const request = exitRequestFile(handoffDir, process.pid)
  const readTable = readerOf(new OsProcessTable())
  const ended = once(() => {
    clearInterval(beating)
    instance.end()
    windowEndObserver({ open: windowRolesAt(ROLE_BUS), busPath: defaultBusPath(), pid: process.pid, now: () => new Date(), err: line => console.error(`${PREFIX}${line}`) })('close')
  })
  endOnHangup(ended, code => process.exit(code))
  try {
    process.exitCode = await runMikoLoop({
      status: () => statusOfFile(handoff),
      handoffMtime: () => mtimeOf(handoff),
      ...sessionAndPauseSharingCtrlCs(ctrlC, prompt => runSession(command, prompt, request, process.env, readTable)),
      doubleCtrlC: ctrlC.seen,
      err: line => console.error(line),
      ended,
      continuePrompt: repositoryContinuePrompt(process.cwd(), handoff),
    })
  }
  finally {
    rmSync(request, { force: true })
  }
}
