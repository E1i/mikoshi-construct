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

const SHELL_TOOL = 'Bash'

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
  private readonly shell = new Set<string>()
  private readonly roots: readonly string[]
  private readonly known: Set<string>

  constructor(worktree: string, private readonly pending: () => readonly string[]) {
    this.roots = [...new Set([worktree, existsSync(worktree) ? realpathSync(worktree) : worktree])]
    this.known = new Set(pending())
  }

  written(text: string): string[] {
    const read = blocksOf(text)
    if (read === null)
      return []
    for (const block of read.blocks.filter(each => each.type === 'tool_use' && typeof each.id === 'string')) {
      if (block.name === SHELL_TOOL)
        this.shell.add(block.id as string)
      const file = EDITING_TOOLS.has(block.name) ? treePathOf(this.roots, block.input?.file_path ?? block.input?.notebook_path) : null
      if (file !== null)
        this.editing.set(block.id as string, file)
    }
    const results = read.blocks.filter(block => block.type === 'tool_result' && typeof block.tool_use_id === 'string')
    const edited = results.flatMap((block) => {
      const file = this.editing.get(block.tool_use_id as string)
      if (file === undefined)
        return []
      this.editing.delete(block.tool_use_id as string)
      return block.is_error === true ? [] : [file]
    })
    const shellResults = results.map(block => this.shell.delete(block.tool_use_id as string))
    const shellEnded = shellResults.includes(true)
    const appeared = shellEnded ? this.pending().filter(file => !this.known.has(file)) : []
    const judged = [...new Set([...edited, ...appeared])]
    for (const file of judged)
      this.known.add(file)
    return judged
  }
}

export function outsideAtTheEditLine(cardId: number, outside: readonly string[]): string {
  return `card #${cardId}: the answer session wrote ${outside.join(', ')}, outside the touches and creates the card was admitted with; the bus stopped the session at that edit, before any gate ran on it`
}
