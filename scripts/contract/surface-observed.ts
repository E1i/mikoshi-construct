import type { ArgsDef, CommandDef } from 'citty'
import type { Programs } from '../ports/child-process.js'
import type { ObservedCli } from './json-samples.js'
import type { CommandSurface, Flag } from './surface.js'
import { mkdtempSync, realpathSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import process from 'node:process'
import { createMain } from '../../src/command-tree.js'
import { processPrograms } from '../ports/child-process.js'
import { cliArgs, cliEnv } from './json-samples.js'
import { UNDECLARED_FLAG_PROBE } from './surface-scripts.js'

const PROBE_TIMEOUT_MS = 60_000

function subCommandsOf(command: CommandDef, name: string): Record<string, CommandDef> | null {
  const subCommands = command.subCommands
  if (subCommands == null)
    return null
  if (typeof subCommands !== 'object')
    throw new Error(`${name}.subCommands is not a plain object`)
  return subCommands as Record<string, CommandDef>
}

function commandsUnder(parent: CommandDef, prefix: string, firstName: Map<unknown, string>, commands: Record<string, CommandSurface>): void {
  for (const [ownName, command] of Object.entries(subCommandsOf(parent, prefix || 'main') ?? {})) {
    const name = prefix === '' ? ownName : `${prefix} ${ownName}`
    const target = firstName.get(command)
    if (target != null) {
      commands[name] = { aliasOf: target }
      continue
    }
    firstName.set(command, name)
    if (subCommandsOf(command, name) != null)
      commandsUnder(command, name, firstName, commands)
    else
      commands[name] = { flags: flagsOf(command.args) }
  }
}

function commandsOf(root: CommandDef): Record<string, CommandSurface> {
  if (subCommandsOf(root, 'main') == null)
    throw new Error('main.subCommands is not a plain object')
  const commands: Record<string, CommandSurface> = {}
  commandsUnder(root, '', new Map(), commands)
  return commands
}

function flagsOf(args: CommandDef['args']): Record<string, Flag> {
  if (args == null)
    return {}
  if (typeof args !== 'object')
    throw new Error('a command declares its args as something other than a plain object')
  return Object.fromEntries(Object.entries(args as ArgsDef).map(([name, arg]) => {
    const declared = 'alias' in arg ? arg.alias : undefined
    const alias = Array.isArray(declared) ? declared.join(',') : declared
    const options = 'options' in arg ? arg.options : undefined
    const flag: Flag = { type: String(arg.type ?? 'string') }
    if (alias != null)
      flag.alias = alias
    if (options != null)
      flag.options = options
    return [name, flag]
  }))
}

export function headCommands(): Record<string, CommandSurface> {
  return commandsOf(createMain(() => {
    throw new Error('contract/surface.json is read from the command definitions, which run no command and open no bus')
  }))
}

export function ownCommands(commands: Record<string, CommandSurface>): [string, Record<string, Flag>][] {
  return Object.entries(commands).flatMap(([name, command]) => 'flags' in command ? [[name, command.flags] as [string, Record<string, Flag>]] : [])
}

export function refusalCode(command: string, status: number | null): number {
  if (status == null)
    throw new Error(`${command} ${UNDECLARED_FLAG_PROBE} did not exit within ${PROBE_TIMEOUT_MS} ms`)
  return status
}

function refusalOf(cli: ObservedCli, command: string, scratch: string, programs: Programs = processPrograms): number {
  return refusalCode(command, programs.run(process.execPath, cliArgs(cli, [...command.split(' '), UNDECLARED_FLAG_PROBE]), { cwd: scratch, env: cliEnv(scratch), output: 'dropped', errors: 'dropped', timeoutMs: PROBE_TIMEOUT_MS }).exitCode)
}

export function unknownFlagRefusals(cli: ObservedCli, commands: Record<string, CommandSurface>, programs?: Programs): Record<string, number> {
  const scratch = realpathSync(mkdtempSync(path.join(tmpdir(), 'construct-refusal-')))
  try {
    return Object.fromEntries(ownCommands(commands).map(([name]) => [name, refusalOf(cli, name, scratch, programs)]))
  }
  finally {
    rmSync(scratch, { recursive: true, force: true })
  }
}
