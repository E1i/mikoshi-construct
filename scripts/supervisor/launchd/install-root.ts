import { readFileSync, realpathSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import process from 'node:process'
import { fileURLToPath } from 'node:url'
import { pnpmCommand } from '../../core/command-registry/owner-commands.js'
import { busDirOf } from '../../core/layout/bus-path.js'
import { printBg } from '../bg.js'
import { agentCommandOf, APPLY_FLAG, clientHomesIn, FACTORY_DIR_FLAG, FACTORY_DIR_VARIABLE, factoryBusOf, runAgentCommand, startedMarkOf, systemDiff, systemLaunchctl, TOKEN_SOURCE_FLAG, TOKEN_SOURCE_VARIABLE } from './install-process.js'

export const USAGE = `usage: ${pnpmCommand('bus:agent')} [--${FACTORY_DIR_FLAG} <absolute path>] [--${TOKEN_SOURCE_FLAG} <command that prints the GitHub token>] [--${APPLY_FLAG}] — renders the bus agent from its template and prints a diff against the installed file; --${APPLY_FLAG} replaces the file and reloads the agent. A value not given as a flag is read from ${FACTORY_DIR_VARIABLE} or ${TOKEN_SOURCE_VARIABLE}`

const TEMPLATE = path.join(import.meta.dirname, 'dev.mikoshi.bus.plist')

function main(): void {
  const command = agentCommandOf(process.argv.slice(2), process.env)
  if (command === null) {
    console.error(USAGE)
    process.exitCode = 2
    return
  }
  printBg(runAgentCommand(command, {
    template: readFileSync(TEMPLATE, 'utf8'),
    home: os.homedir(),
    uid: process.getuid?.() ?? 0,
    clientFolders: { HOME: os.homedir(), ...clientHomesIn(process.env) },
    startedMarkOf: factoryDir => startedMarkOf(busDirOf(factoryBusOf({ ...process.env }, os.homedir(), factoryDir))),
    diff: systemDiff,
    launchctl: systemLaunchctl,
  }))
}

if (process.argv[1] !== undefined && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url))
  main()
