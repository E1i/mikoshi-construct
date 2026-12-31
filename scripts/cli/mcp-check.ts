import type { Programs } from '../ports/child-process.js'
import type { CheckOfTree } from './mcp-ports.js'
import { existsSync } from 'node:fs'
import path from 'node:path'
import process from 'node:process'
import { NO_HARNESS, readAttachRecord } from '../../src/commands/attach/record.js'
import { ATTACH_RECORD_FILE, MANIFEST_FILE, readManifest } from '../../src/manifest.js'
import { constructCommand } from '../core/command-registry/owner-commands.js'
import { PACKAGE_SCRIPT_LAUNCHER } from '../core/layout/built-entry.js'
import { attachedRoot } from '../ports/serve-record.js'
import { witnessEnv } from '../ports/session.js'

const CHECK_OUTPUT_LIMIT = 64 * 1024 * 1024
const FACTORY_CHECK = 'scripts/ci/prepush-entry.ts'
const FACTORY_CHECK_ARGS = [...PACKAGE_SCRIPT_LAUNCHER.split(' ').slice(1), FACTORY_CHECK]

function attachedCommand(root: string): string | undefined {
  const harness = readAttachRecord(root)?.harness
  return harness === NO_HARNESS ? undefined : harness?.command
}

export function checkOfTree(programs: Pick<Programs, 'run'>, shell: string): (tree: string) => CheckOfTree {
  return (tree) => {
    const place = { cwd: tree, outputLimit: CHECK_OUTPUT_LIMIT }
    if (existsSync(path.join(tree, FACTORY_CHECK)))
      return { run: () => programs.run(process.execPath, FACTORY_CHECK_ARGS, place) }
    const root = attachedRoot(tree)
    const command = (readManifest(tree)?.harness?.command ?? attachedCommand(root) ?? '').trim()
    return command === ''
      ? { missing: `no harness command is recorded for this repository: harness.command is named neither in ${path.join(tree, MANIFEST_FILE)} nor in ${path.join(root, ATTACH_RECORD_FILE)}; ${constructCommand('init')} and ${constructCommand('attach', '--harness')} record it` }
      : { run: () => programs.run(shell, ['-c', command], { ...place, env: witnessEnv() }) }
  }
}
