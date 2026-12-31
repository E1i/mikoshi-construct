import type { FileOp } from './plan.js'
import { existsSync, realpathSync } from 'node:fs'
import path from 'node:path'

export function realLocation(absolute: string): string {
  if (existsSync(absolute))
    return realpathSync(absolute)
  const parent = path.dirname(absolute)
  return parent === absolute ? absolute : path.join(realLocation(parent), path.basename(absolute))
}

export function newFilesWrittenOnce(root: string, ops: FileOp[], recorded: readonly string[] = []): FileOp[] {
  const holderAt = new Map(recorded.map(target => [realLocation(path.join(root, target)), target]))
  return ops.map((op) => {
    const absolute = path.join(root, op.target)
    if (op.action !== 'create' || existsSync(absolute))
      return op
    const location = realLocation(absolute)
    const holder = holderAt.get(location)
    if (holder !== undefined && holder !== op.target)
      return { ...op, action: 'skip', note: `the same file as ${holder} through a link` }
    holderAt.set(location, op.target)
    return op
  })
}
