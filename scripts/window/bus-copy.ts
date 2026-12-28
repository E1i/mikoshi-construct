import { copyFileSync, existsSync, mkdirSync, realpathSync } from 'node:fs'
import path from 'node:path'
import process from 'node:process'
import { fileURLToPath } from 'node:url'
import { pnpmCommand } from '../core/command-registry/owner-commands.js'
import { defaultBusPath, SNAPSHOT_FILE, snapshotPathOf } from '../core/layout/bus-path.js'

export const COPY_FILE = 'bus.copy.db'

export const BUS_COPY_USAGE = `usage: ${pnpmCommand('bus:copy', '<dir>')} — copies bus.snapshot.db into <dir> as ${COPY_FILE}; the live bus.db is never opened`

export type BusCopy
  = | { kind: 'copied', file: string }
    | { kind: 'refused', reason: string }

export function copyBusSnapshot(busPath: string, dir: string): BusCopy {
  const source = snapshotPathOf(busPath)
  if (!existsSync(source))
    return { kind: 'refused', reason: `no ${SNAPSHOT_FILE} beside the bus at ${source}; the supervisor writes it, and the live bus.db is never copied in its place` }
  const agentDir = path.resolve(dir)
  if (agentDir === path.resolve(path.dirname(busPath)))
    return { kind: 'refused', reason: `${dir} is the bus's own directory; name a directory of the agent's own` }
  const target = path.join(agentDir, COPY_FILE)
  mkdirSync(agentDir, { recursive: true })
  copyFileSync(source, target)
  return { kind: 'copied', file: target }
}

export function runBusCopy(args: readonly string[], busPath: string, write: (line: string) => void): number {
  const [dir, ...rest] = args.filter(arg => arg !== '--')
  if (dir === '--help' || dir === '-h') {
    write(BUS_COPY_USAGE)
    return 0
  }
  if (dir === undefined || dir === '' || dir.startsWith('-') || rest.length > 0) {
    write(BUS_COPY_USAGE)
    return 2
  }
  const copy = copyBusSnapshot(busPath, dir)
  write(copy.kind === 'copied' ? copy.file : `refused: ${copy.reason}`)
  return copy.kind === 'copied' ? 0 : 1
}

const isEntry = process.argv[1] !== undefined && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))
if (isEntry)
  process.exitCode = runBusCopy(process.argv.slice(2), defaultBusPath(), line => process.stdout.write(`${line}\n`))
