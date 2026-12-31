import type { ProcessTable } from '../process-table.js'
import type { KeepAlive, KeepAliveJob, SystemCommand, SystemProcesses } from './contract.js'
import path from 'node:path'
import { listedWorkingFolder, OsProcessTable } from '../process-table.js'
import { MACOS } from './contract.js'
import { ENV_PROGRAM, posixProcesses } from './posix.js'

export const AGENT_SHELL = '/bin/zsh'
export const PLIST = '.plist'

const USER_AGENTS = ['Library', 'LaunchAgents']

export function escapedXml(value: string): string {
  return value.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;').replaceAll('\'', '&apos;')
}

export function plistString(value: string): string {
  return `<string>${escapedXml(value)}</string>`
}

function launchctl(...args: string[]): SystemCommand {
  return { program: 'launchctl', args }
}

function agentFileOf(label: string, home: string): string {
  return path.join(home, ...USER_AGENTS, `${label}${PLIST}`)
}

function plistOf(job: KeepAliveJob): string {
  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">',
    '<plist version="1.0">',
    '<dict>',
    '\t<key>Label</key>',
    `\t${plistString(job.label)}`,
    '\t<key>ProgramArguments</key>',
    '\t<array>',
    ...[ENV_PROGRAM, ...job.program].map(argument => `\t\t${plistString(argument)}`),
    '\t</array>',
    '\t<key>WorkingDirectory</key>',
    `\t${plistString(job.folder)}`,
    '\t<key>EnvironmentVariables</key>',
    '\t<dict>',
    ...Object.entries(job.environment).flatMap(([name, value]) => [`\t\t<key>${name}</key>`, `\t\t${plistString(value)}`]),
    '\t</dict>',
    '\t<key>StandardOutPath</key>',
    `\t${plistString(job.log)}`,
    '\t<key>StandardErrorPath</key>',
    `\t${plistString(job.log)}`,
    '\t<key>KeepAlive</key>',
    '\t<dict>',
    '\t\t<key>PathState</key>',
    '\t\t<dict>',
    `\t\t\t<key>${escapedXml(job.startedMark)}</key>`,
    '\t\t\t<true/>',
    '\t\t</dict>',
    '\t</dict>',
    '\t<key>ThrottleInterval</key>',
    `\t<integer>${job.raisedWithinS}</integer>`,
    '\t<key>AbandonProcessGroup</key>',
    '\t<true/>',
    '</dict>',
    '</plist>',
    '',
  ].join('\n')
}

export const LAUNCHD: KeepAlive = {
  keeper: 'launchd',
  fileOf: agentFileOf,
  files: job => [{ file: agentFileOf(job.label, job.home), text: plistOf(job) }],
  load: (label, home, uid) => [
    launchctl('enable', `gui/${uid}/${label}`),
    launchctl('bootout', `gui/${uid}/${label}`),
    launchctl('bootstrap', `gui/${uid}`, agentFileOf(label, home)),
  ],
  loaded: (label, uid) => launchctl('print', `gui/${uid}/${label}`),
  removal: (label, uid) => ({ beforeItsFilesGo: [launchctl('bootout', `gui/${uid}/${label}`)], afterItsFilesGo: [] }),
  valueIn: (text, name) => new RegExp(`<key>${name}</key>\\s*<string>([^<]*)</string>`).exec(text)?.[1] ?? null,
}

export function macosProcesses(table: ProcessTable): SystemProcesses {
  return posixProcesses({ platform: MACOS, sandboxProgram: '/usr/bin/sandbox-exec', workingFolder: listedWorkingFolder, keepAlive: LAUNCHD, table })
}

export const MACOS_PROCESSES = macosProcesses(new OsProcessTable())
