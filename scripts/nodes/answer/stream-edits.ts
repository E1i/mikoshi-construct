import { existsSync, realpathSync } from 'node:fs'
import path from 'node:path'

export interface StreamBlock { type?: unknown, id?: unknown, name?: unknown, input?: { command?: unknown, run_in_background?: unknown, file_path?: unknown, notebook_path?: unknown }, tool_use_id?: unknown, is_error?: unknown, content?: unknown }

export function blocksOf(line: string): { type: unknown, blocks: StreamBlock[] } | null {
  try {
    const parsed = JSON.parse(line) as { type?: unknown, message?: { content?: unknown } } | null
    if (parsed === null || typeof parsed !== 'object')
      return null
    const content = parsed.message?.content
    return { type: parsed.type, blocks: Array.isArray(content) ? content.filter((block): block is StreamBlock => block !== null && typeof block === 'object') : [] }
  }
  catch {
    return null
  }
}

const EDITING_TOOLS: ReadonlySet<unknown> = new Set(['Edit', 'MultiEdit', 'NotebookEdit', 'Write'])

function treePathOf(roots: readonly string[], file: unknown): string | null {
  if (typeof file !== 'string' || file === '')
    return null
  for (const root of roots) {
    const relative = path.relative(root, path.resolve(root, file))
    if (relative !== '' && !relative.startsWith('..') && !path.isAbsolute(relative))
      return relative.split(path.sep).join('/')
  }
  return null
}

export class EditWatch {
  private readonly editing = new Map<string, string>()
  private readonly roots: readonly string[]

  constructor(worktree: string) {
    this.roots = [...new Set([worktree, existsSync(worktree) ? realpathSync(worktree) : worktree])]
  }

  written(text: string): string[] {
    const read = blocksOf(text)
    if (read === null)
      return []
    for (const block of read.blocks.filter(each => each.type === 'tool_use' && typeof each.id === 'string' && EDITING_TOOLS.has(each.name))) {
      const file = treePathOf(this.roots, block.input?.file_path ?? block.input?.notebook_path)
      if (file !== null)
        this.editing.set(block.id as string, file)
    }
    return read.blocks.flatMap((block) => {
      const file = block.type === 'tool_result' && typeof block.tool_use_id === 'string' ? this.editing.get(block.tool_use_id) : undefined
      if (file === undefined)
        return []
      this.editing.delete(block.tool_use_id as string)
      return block.is_error === true ? [] : [file]
    })
  }
}

export function outsideAtTheEditLine(cardId: number, outside: readonly string[]): string {
  return `card #${cardId}: the answer session wrote ${outside.join(', ')}, outside the touches and creates the card was admitted with; the bus stopped the session at that edit, before any gate ran on it`
}
