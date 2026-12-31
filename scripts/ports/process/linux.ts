import type { ProcessTable } from '../process-table.js'
import type { KeepAlive, KeepAliveJob, SystemCommand, SystemProcesses, WorkingFolder } from './contract.js'
import { readlinkSync } from 'node:fs'
import path from 'node:path'
import { OsProcessTable } from '../process-table.js'
import { LINUX, onOneLine } from './contract.js'
import { ENV_PROGRAM, posixProcesses } from './posix.js'

const USER_UNITS = ['.config', 'systemd', 'user']

function withoutSpecifiers(value: string): string {
  return onOneLine(value).replaceAll('%', '%%')
}

function quoted(value: string): string {
  return `"${withoutSpecifiers(value).replaceAll('\\', '\\\\').replaceAll('"', '\\"')}"`
}

function argument(value: string): string {
  return quoted(value).replaceAll('$', '$$$$')
}

function unquoted(value: string): string {
  return value.replaceAll(/\\(["\\])/g, '$1').replaceAll('%%', '%')
}

function unitFileOf(label: string, home: string, kind: 'service' | 'path'): string {
  return path.posix.join(home, ...USER_UNITS, `${label}.${kind}`)
}

function serviceOf(job: KeepAliveJob): string {
  return [
    '[Unit]',
    `Description=${withoutSpecifiers(`the keep-alive of the factory of ${job.folder}`)}`,
    `ConditionPathExists=${withoutSpecifiers(job.startedMark)}`,
    'StartLimitIntervalSec=0',
    '',
    '[Service]',
    `ExecStart=${[ENV_PROGRAM, ...job.program.map(argument)].join(' ')}`,
    `WorkingDirectory=${withoutSpecifiers(job.folder)}`,
    ...Object.entries(job.environment).map(([name, value]) => `Environment=${quoted(`${name}=${value}`)}`),
    `StandardOutput=append:${withoutSpecifiers(job.log)}`,
    `StandardError=append:${withoutSpecifiers(job.log)}`,
    'Restart=always',
    `RestartSec=${job.raisedWithinS}`,
    'KillMode=process',
    '',
  ].join('\n')
}

function pathOf(job: KeepAliveJob): string {
  return [
    '[Unit]',
    `Description=${withoutSpecifiers(`the start mark of the factory of ${job.folder}`)}`,
    '',
    '[Path]',
    `PathExists=${withoutSpecifiers(job.startedMark)}`,
    `Unit=${job.label}.service`,
    '',
    '[Install]',
    'WantedBy=default.target',
    '',
  ].join('\n')
}

function systemctl(...args: string[]): SystemCommand {
  return { program: 'systemctl', args: ['--user', ...args] }
}

export const SYSTEMD: KeepAlive = {
  keeper: 'systemd',
  fileOf: (label, home) => unitFileOf(label, home, 'service'),
  files: job => [
    { file: unitFileOf(job.label, job.home, 'service'), text: serviceOf(job) },
    { file: unitFileOf(job.label, job.home, 'path'), text: pathOf(job) },
  ],
  load: label => [
    systemctl('daemon-reload'),
    systemctl('enable', `${label}.path`),
    systemctl('restart', `${label}.path`),
    systemctl('try-restart', `${label}.service`),
  ],
  loaded: label => systemctl('is-active', `${label}.path`),
  removal: label => ({
    beforeItsFilesGo: ['stop', 'disable'].map(subcommand => systemctl(subcommand, `${label}.path`, `${label}.service`)),
    afterItsFilesGo: [systemctl('daemon-reload')],
  }),
  valueIn: (text, name) => {
    const found = new RegExp(`^Environment="${name}=(.*)"$`, 'm').exec(text)?.[1]
    return found === undefined ? null : unquoted(found)
  },
}

function workingFolder(pid: number): WorkingFolder {
  try {
    return { kind: 'folder', folder: readlinkSync(`/proc/${pid}/cwd`) }
  }
  catch (error) {
    return { kind: 'unread', reason: (error as Error).message }
  }
}

export function linuxProcesses(table: ProcessTable): SystemProcesses {
  return posixProcesses({ platform: LINUX, sandboxProgram: 'bwrap', workingFolder, keepAlive: SYSTEMD, table })
}

export const LINUX_PROCESSES = linuxProcesses(new OsProcessTable())
