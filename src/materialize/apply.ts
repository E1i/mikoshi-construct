import type { FileOp } from './plan.js'
import { mkdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { newFilesWrittenOnce } from './same-file.js'

export function applyPlan(root: string, ops: FileOp[], recorded: readonly string[] = []): FileOp[] {
  const written: FileOp[] = []
  for (const op of newFilesWrittenOnce(root, ops, recorded)) {
    if (op.action === 'skip')
      continue
    const absolute = path.join(root, op.target)
    mkdirSync(path.dirname(absolute), { recursive: true })
    writeFileSync(absolute, op.content)
    written.push(op)
  }
  return written
}
