import type { FileOp } from './plan.js'
import { existsSync, readlinkSync, realpathSync } from 'node:fs'
import path from 'node:path'

function linkTarget(absolute: string): string | undefined {
  try {
    return readlinkSync(absolute)
  }
  catch {
    return undefined
  }
}

function realLocation(absolute: string, followed: readonly string[] = []): string {
  if (existsSync(absolute))
    return realpathSync(absolute)
  const parent = path.dirname(absolute)
  if (parent === absolute)
    return absolute
  const here = path.join(realLocation(parent, followed), path.basename(absolute))
  const leadsTo = followed.includes(here) ? undefined : linkTarget(here)
  return leadsTo === undefined ? here : realLocation(path.resolve(path.dirname(here), leadsTo), [...followed, here])
}

export function pathOnDisk(root: string, target: string): string {
  return path.relative(realLocation(path.resolve(root)), realLocation(path.resolve(root, target))).split(path.sep).join('/')
}

export function leadsOutsideTheRepository(onDisk: string): boolean {
  return onDisk.startsWith('../')
}

export function newFilesWrittenOnce(root: string, ops: FileOp[], recorded: readonly string[] = []): FileOp[] {
  const holderAt = new Map(recorded.map(target => [pathOnDisk(root, target), target]))
  return ops.map((op) => {
    if (op.action !== 'create' || existsSync(path.join(root, op.target)))
      return op
    const location = pathOnDisk(root, op.target)
    const holder = holderAt.get(location)
    if (holder !== undefined && holder !== op.target)
      return { ...op, action: 'skip', note: `the same file as ${holder} through a link` }
    holderAt.set(location, op.target)
    return op
  })
}
