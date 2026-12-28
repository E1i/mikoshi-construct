import { mkdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { parseArgs } from 'node:util'
import { OWNER_COMMAND_COMMAND } from '../core/command-registry/owner-commands.js'
import { withinTouches } from '../policy/touch-scope.js'

export const PREFIX = '[owner:command] '
export const USAGE = `usage: ${OWNER_COMMAND_COMMAND} --tree <worktree> --card <id> --message <commit message>`
export const PATCH_FILE = 'claude.patch'
export const COMMAND_FILE = 'command.txt'

export interface OwnerCommandPorts {
  git: (cwd: string, args: string[]) => string
  touches: (cardId: number) => string[] | null
  probesDir: string
  out: (line: string) => void
  err: (line: string) => void
}

export function probesDirIn(home: string): string {
  return path.join(home, '.construct', 'probes')
}

export function probeDirOf(probesDir: string, cardId: number): string {
  return path.join(probesDir, `owner-${cardId}`)
}

function shellQuoted(word: string): string {
  return `'${word.replaceAll(`'`, `'\\''`)}'`
}

export function ownerCommand(patch: string, message: string): string {
  return `git apply --index ${shellQuoted(patch)} && git commit -q -m ${shellQuoted(message)}\n`
}

function untrackedOf(git: OwnerCommandPorts['git'], tree: string): string[] {
  return git(tree, ['ls-files', '--others', '--exclude-standard', '-z']).split('\0').filter(file => file !== '')
}

interface OwnerArgs {
  tree: string
  cardId: number
  message: string
}

function ownerArgsOf(argv: string[]): OwnerArgs | null {
  try {
    const { values, positionals } = parseArgs({ args: argv, options: { tree: { type: 'string' }, card: { type: 'string' }, message: { type: 'string' } }, allowPositionals: true, strict: true })
    if (positionals.length > 0 || values.tree === undefined || values.message === undefined || values.message.trim() === '' || !/^[1-9]\d*$/.test(values.card ?? ''))
      return null
    return { tree: path.resolve(values.tree), cardId: Number(values.card), message: values.message }
  }
  catch {
    return null
  }
}

export function runOwnerCommand(argv: string[], ports: OwnerCommandPorts): number {
  const args = ownerArgsOf(argv)
  if (args === null) {
    ports.err(`${PREFIX}${USAGE}`)
    return 2
  }
  const touches = ports.touches(args.cardId)
  if (touches === null) {
    ports.err(`${PREFIX}card #${args.cardId}: the bus holds no card body that parses, so its touches are unknown; nothing written`)
    return 1
  }
  const untracked = untrackedOf(ports.git, args.tree)
  const outside = untracked.filter(file => !withinTouches(file, touches))
  if (outside.length > 0) {
    ports.err(`${PREFIX}card #${args.cardId}: ${args.tree} holds untracked files outside the card's touches; nothing written`)
    outside.forEach(file => ports.err(`${PREFIX}outside the touches: ${file}`))
    return 1
  }
  if (untracked.length > 0)
    ports.git(args.tree, ['add', '--intent-to-add', '--', ...untracked])
  const patch = ports.git(args.tree, ['diff', '--binary', 'HEAD'])
  if (patch.trim() === '') {
    ports.err(`${PREFIX}card #${args.cardId}: ${args.tree} holds no change against HEAD; nothing written`)
    return 1
  }
  const dir = probeDirOf(ports.probesDir, args.cardId)
  const patchPath = path.join(dir, PATCH_FILE)
  mkdirSync(dir, { recursive: true })
  writeFileSync(patchPath, patch)
  writeFileSync(path.join(dir, COMMAND_FILE), ownerCommand(patchPath, args.message))
  ports.out(`${PREFIX}card #${args.cardId}: ${patchPath} and ${path.join(dir, COMMAND_FILE)} written; ${untracked.length} new file(s) in the patch`)
  return 0
}
