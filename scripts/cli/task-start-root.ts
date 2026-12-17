import type { TaskStartDeps, TaskStartFlags } from '../ladder/brief-finish.js'
import type { ClientAdapter } from '../ports/client/contract.js'
import type { TaskStartBus } from './task-start.js'
import { realpathSync } from 'node:fs'
import process from 'node:process'
import { BUS_CONTRACT } from '../core/bus-adapter.js'
import { claudeAdapterWith } from '../ports/client/claude/adapter.js'
import { settingsFlag, shiftSettings } from '../ports/shift-settings.js'
import { cardTree } from '../ports/worktree-home.js'
import * as taskStart from './task-start.js'

export const TASK_START_FLAGS: TaskStartFlags = { card: '--card', adopt: '--adopt', withoutIntake: '--without-intake' }

const TASK_START_BUS: TaskStartBus = { ...BUS_CONTRACT, cardTree }

export function realDeps(client: ClientAdapter): TaskStartDeps {
  return taskStart.realDeps(TASK_START_BUS, TASK_START_FLAGS, client)
}

if (process.argv[1] !== undefined && realpathSync(process.argv[1]) === import.meta.filename) {
  const result = taskStart.startTask(TASK_START_BUS, TASK_START_FLAGS, claudeAdapterWith({ shiftSettings, settingsFlag }), process.argv.slice(2))
  for (const line of result.stdout)
    console.log(line)
  for (const line of result.stderr)
    console.error(line)
  if (result.exitCode === 0)
    process.exitCode = 0
  else
    process.exitCode = 1
}
