import type { StreamedCommand } from '../../ports/client/contract.js'
import { existsSync, realpathSync, rmSync } from 'node:fs'
import path from 'node:path'
import { admittedBySource } from '../../core/layout/generated-files.js'
import { pathsIn } from '../../policy/touch-scope.js'
import { processGit } from '../../ports/git.js'
import { MAIN_BRANCH } from '../../ports/snapshot.js'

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

export function streamLineOf({ id, command, ended }: StreamedCommand): string {
  return JSON.stringify(ended === null
    ? { type: 'assistant', message: { content: [{ type: 'tool_use', id, name: SHELL_TOOL, input: { command } }] } }
    : { type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: id, is_error: ended.failed, content: ended.output }] } })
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

export interface ProbeTree {
  untracked: () => readonly string[]
  onBase: (file: string) => boolean
}

export function gitProbeTree(worktree: string): ProbeTree {
  return {
    untracked: () => (processGit.readOrNull(worktree, ['ls-files', '--others', '--exclude-standard', '-z']) ?? '').split('\0').filter(file => file !== ''),
    onBase: file => processGit.succeeds(worktree, ['cat-file', '-e', `origin/${MAIN_BRANCH}:${file}`], { errorsShown: false }),
  }
}

const NAMED_GLOB_TAIL = /\/(?:\*\*?(?:\/\*+)*)?$/

function namedByTheCard(file: string, cardBody: string | null): boolean {
  return pathsIn(cardBody ?? '').map(named => named.replace(NAMED_GLOB_TAIL, '')).some(named => file === named || file.startsWith(`${named}/`))
}

export class ProbeWatch {
  private readonly before: ReadonlySet<string>

  constructor(private readonly tree: ProbeTree | undefined, private readonly cardBody: string | null) {
    this.before = new Set(tree?.untracked() ?? [])
  }

  probes(outside: readonly string[]): string[] {
    const tree = this.tree
    if (tree === undefined || outside.length === 0)
      return []
    const untracked = new Set(tree.untracked())
    return outside.filter(file => untracked.has(file) && !this.before.has(file) && !tree.onBase(file) && !namedByTheCard(file, this.cardBody))
  }
}

export function removeProbes(worktree: string, probes: readonly string[]): readonly string[] {
  for (const probe of probes)
    rmSync(path.join(worktree, probe), { force: true })
  return probes
}

export function removedProbesNote(probes: readonly string[]): string {
  return probes.length === 0 ? '' : ` Removed before the commit, created by the session outside the card's touches: ${probes.join(', ')}.`
}

export function probeRemovedLine(cardId: number, probes: readonly string[]): string {
  return `card #${cardId}: the answer session created ${probes.join(', ')} in this round, untracked, absent from the base and outside the touches and creates the card names; the bus removed it from the tree and commits the rest of the answer`
}

export function twinsAdmittedBySource(outside: readonly string[], touches: readonly string[]): { bySource: string[], outside: string[] } {
  const bySource = outside.filter(file => admittedBySource(file, touches))
  return { bySource, outside: outside.filter(file => !bySource.includes(file)) }
}

export function outsideAtTheEditLine(cardId: number, outside: readonly string[]): string {
  return `card #${cardId}: the answer session wrote ${outside.join(', ')}, outside the touches and creates the card was admitted with; the bus stopped the session at that edit, before any gate ran on it`
}
