import type { FileOp } from './plan.js'
import { existsSync, realpathSync } from 'node:fs'
import path from 'node:path'

function realLocation(absolute: string): string {
  if (existsSync(absolute))
    return realpathSync(absolute)
  const parent = path.dirname(absolute)
  return parent === absolute ? absolute : path.join(realLocation(parent), path.basename(absolute))
}

export function newFilesWrittenOnce(root: string, ops: FileOp[]): FileOp[] {
  const firstAt = new Map<string, string>()
  return ops.map((op) => {
    const absolute = path.join(root, op.target)
    if (op.action !== 'create' || existsSync(absolute))
      return op
    const location = realLocation(absolute)
    const first = firstAt.get(location)
    if (first !== undefined)
      return { ...op, action: 'skip', note: `the same file as ${first} through a link` }
    firstAt.set(location, op.target)
    return op
  })
}
