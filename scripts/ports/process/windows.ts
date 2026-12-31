import type { ProgramResult, Programs } from '../child-process.js'
import type { KeepAlive, KeepAliveJob, ProcessState, SystemCommand, SystemProcesses, TreeEnd } from './contract.js'
import path from 'node:path'
import process from 'node:process'
import { processPrograms } from '../child-process.js'
import { sameProcess } from '../process-table.js'
import { onOneLine, WINDOWS } from './contract.js'
import { escapedXml } from './macos.js'
import { RUNNER_GRACE_MS } from './posix.js'

const SHELL = 'sh.exe'
const TASK_FILES = ['AppData', 'Local', 'mikoshi-construct']
const NO_SUCH_PROCESS = 128
const LONG_PAST = '2020-01-01T00:00:00'
const LINE_END = '\r\n'

const LIMITED_RUNNER = [
  `const { spawn, spawnSync } = require('node:child_process')`,
  `const [budget, command] = process.argv.slice(1)`,
  `const child = spawn('${SHELL}', ['-c', command], { stdio: 'inherit' })`,
  `const timer = setTimeout(() => {`,
  `  spawnSync('taskkill', ['/PID', String(child.pid), '/T', '/F'])`,
  `  process.kill(process.pid, 'SIGKILL')`,
  `}, Number(budget) + ${RUNNER_GRACE_MS})`,
  `child.on('error', () => process.exit(127))`,
  `child.on('exit', (code) => {`,
  `  clearTimeout(timer)`,
  `  process.exit(code ?? 1)`,
  `})`,
].join('\n')

function reasonOf({ startError, runError, errors, exitCode }: ProgramResult): string {
  return (startError ?? runError)?.message ?? (errors.trim() || `exit ${exitCode}`)
}

function endTree(programs: Programs, leader: number): TreeEnd {
  const ran = programs.run('taskkill', ['/PID', String(leader), '/T', '/F'])
  if (ran.exitCode === 0)
    return { kind: 'ended', marks: [], refused: [] }
  return ran.exitCode === NO_SUCH_PROCESS ? { kind: 'gone' } : { kind: 'unread', reason: reasonOf(ran) }
}

function startOf(pid: number): string {
  return `$found = Get-Process -Id ${pid} -ErrorAction SilentlyContinue; if ($found) { $found.StartTime.ToUniversalTime().ToString('o') }`
}

function stateOf(programs: Programs, pid: number, started: string | undefined): ProcessState {
  const ran = programs.run('powershell', ['-NoProfile', '-NonInteractive', '-Command', startOf(pid)])
  if (ran.exitCode !== 0)
    return { kind: 'unread', reason: reasonOf(ran) }
  const mark = { pid, started: ran.output.trim() }
  return mark.started === '' || (started !== undefined && !sameProcess({ pid, started }, mark)) ? { kind: 'gone' } : { kind: 'running', mark }
}

function inBatch(value: string): string {
  if (value.includes('"'))
    throw new Error(`the keep-alive takes no value with a quotation mark: ${value}`)
  return onOneLine(value).replaceAll('%', '%%')
}

function taskFileOf(label: string, home: string, extension: 'cmd' | 'xml'): string {
  return path.win32.join(home, ...TASK_FILES, `${label}.${extension}`)
}

function scriptOf(job: KeepAliveJob): string {
  return [
    '@echo off',
    'setlocal DisableDelayedExpansion',
    `if not exist "${inBatch(job.startedMark)}" exit /b 0`,
    ...Object.entries(job.environment).map(([name, value]) => `set "${name}=${inBatch(value)}"`),
    `cd /d "${inBatch(job.folder)}" || exit /b 1`,
    `call ${job.program.map(inBatch).join(' ')} >>"${inBatch(job.log)}" 2>&1`,
    '',
  ].join(LINE_END)
}

function taskOf(job: KeepAliveJob): string {
  return [
    '<?xml version="1.0"?>',
    '<Task version="1.2" xmlns="http://schemas.microsoft.com/windows/2004/02/mit/task">',
    '  <Triggers>',
    '    <TimeTrigger>',
    '      <Repetition>',
    '        <Interval>PT1M</Interval>',
    '      </Repetition>',
    `      <StartBoundary>${LONG_PAST}</StartBoundary>`,
    '    </TimeTrigger>',
    '  </Triggers>',
    '  <Settings>',
    '    <MultipleInstancesPolicy>IgnoreNew</MultipleInstancesPolicy>',
    '    <DisallowStartIfOnBatteries>false</DisallowStartIfOnBatteries>',
    '    <StopIfGoingOnBatteries>false</StopIfGoingOnBatteries>',
    '    <StartWhenAvailable>true</StartWhenAvailable>',
    '    <ExecutionTimeLimit>PT0S</ExecutionTimeLimit>',
    '  </Settings>',
    '  <Actions>',
    '    <Exec>',
    '      <Command>cmd.exe</Command>',
    `      <Arguments>${escapedXml(`/d /c "${onOneLine(taskFileOf(job.label, job.home, 'cmd'))}"`)}</Arguments>`,
    '    </Exec>',
    '  </Actions>',
    '</Task>',
    '',
  ].join(LINE_END)
}

function schtasks(...args: string[]): SystemCommand {
  return { program: 'schtasks', args }
}

export const TASK_SCHEDULER: KeepAlive = {
  keeper: 'the task scheduler',
  fileOf: (label, home) => taskFileOf(label, home, 'cmd'),
  files: job => [
    { file: taskFileOf(job.label, job.home, 'cmd'), text: scriptOf(job) },
    { file: taskFileOf(job.label, job.home, 'xml'), text: taskOf(job) },
  ],
  load: (label, home) => [
    schtasks('/Create', '/TN', label, '/XML', taskFileOf(label, home, 'xml'), '/F'),
    schtasks('/Run', '/TN', label),
  ],
  loaded: label => schtasks('/Query', '/TN', label),
  removal: label => ({ beforeItsFilesGo: [schtasks('/End', '/TN', label), schtasks('/Delete', '/TN', label, '/F')], afterItsFilesGo: [] }),
  valueIn: (text, name) => new RegExp(`^set "${name}=(.*)"\\r?$`, 'm').exec(text)?.[1]?.replaceAll('%%', '%') ?? null,
}

function signalAlone(pid: number, signal: NodeJS.Signals): void {
  try {
    process.kill(pid, signal)
  }
  catch {}
}

export function windowsProcesses(programs: Programs): SystemProcesses {
  return {
    platform: WINDOWS,
    shell: SHELL,
    commandShell: SHELL,
    sandboxProgram: null,
    outliving: argv => [...argv],
    limitedByNode: (command, limitMs) => ['-e', LIMITED_RUNNER, String(limitMs), command],
    endTree: leader => endTree(programs, leader),
    signalGroup: signalAlone,
    stateOf: (pid, started) => stateOf(programs, pid, started),
    workingFolder: pid => ({ kind: 'unread', reason: `this system names no working folder of another process, so the one of ${pid} is not known` }),
    keepAlive: TASK_SCHEDULER,
  }
}

export const WINDOWS_PROCESSES = windowsProcesses(processPrograms)
