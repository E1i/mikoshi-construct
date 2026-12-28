import type { ConceptJson, ConceptObject } from '../core/layout/generated-files.js'
import type { GitCommand } from './git.js'
import { spawnSync } from 'node:child_process'
import { writeFileSync } from 'node:fs'
import path from 'node:path'
import { isDeepStrictEqual } from 'node:util'
import { messageOf } from '../core/layout/errors.js'
import { byCodePoint, commandLine, isConceptObject, isRebuiltOnUpdate, isRowRegistry, rebuildsOf, REBUILT_FOLDER_PATHS, SHARED_APPEND_PATHS } from '../core/layout/generated-files.js'
import { MAIN_BRANCH } from './identifier-shapes.js'
import { gitIn } from './worktree.js'

const MAIN_REF = `origin/${MAIN_BRANCH}`

export interface ConflictingCard {
  cardId: number
  branch: string
  outsideTheCard: (files: string[]) => string[]
  head: string
}

export type MainMerge
  = | { kind: 'merged', to: string, tookMain: string[], rebuilt: string[] }
    | { kind: 'inside', files: string[] }
    | { kind: 'refused', why: string }

export type MergeMain = (card: ConflictingCard) => MainMerge

function unmergedIn(git: GitCommand, tree: string): string[] {
  return git(tree, ['diff', '--name-only', '--diff-filter=U']).split('\n').filter(file => file !== '')
}

function onMain(git: GitCommand, tree: string, file: string): boolean {
  try {
    git(tree, ['cat-file', '-e', `${MAIN_REF}:${file}`])
    return true
  }
  catch {
    return false
  }
}

function takeMain(git: GitCommand, tree: string, file: string): void {
  if (onMain(git, tree, file))
    git(tree, ['checkout', MAIN_REF, '--', file])
  else
    git(tree, ['rm', '-q', '--', file])
}

function isTextList(value: ConceptJson | undefined): value is string[] {
  return Array.isArray(value) && value.every(row => typeof row === 'string')
}

function isSorted(rows: readonly string[]): boolean {
  return rows.every((row, at) => at === 0 || byCodePoint(rows[at - 1]!, row) <= 0)
}

function mergedList(base: readonly string[], card: readonly string[], main: readonly string[]): string[] {
  const rows = card.filter(row => main.includes(row) || !base.includes(row))
  const cardsOwn = rows.filter(row => !main.includes(row))
  for (const [index, row] of main.entries()) {
    if (base.includes(row) || rows.includes(row))
      continue
    const previous = main.slice(0, index).filter(earlier => rows.includes(earlier)).at(-1)
    let at = previous === undefined ? 0 : rows.indexOf(previous) + 1
    while (at < rows.length && cardsOwn.includes(rows[at]!))
      at += 1
    rows.splice(at, 0, row)
  }
  return isSorted(card) && isSorted(main) ? rows.sort(byCodePoint) : rows
}

type MergedField = { value: ConceptJson | undefined } | 'conflict'

function mergedField(base: ConceptJson | undefined, card: ConceptJson | undefined, main: ConceptJson | undefined): MergedField {
  if (isDeepStrictEqual(card, main) || isDeepStrictEqual(main, base))
    return { value: card }
  if (isDeepStrictEqual(card, base))
    return { value: main }
  if (isTextList(card) && isTextList(main))
    return { value: mergedList(isTextList(base) ? base : [], card, main) }
  if (!isConceptObject(card) || !isConceptObject(main))
    return 'conflict'
  const fields = mergedFields(isConceptObject(base) ? base : {}, card, main)
  return fields === null ? 'conflict' : { value: fields }
}

function mergedFields(base: ConceptObject, card: ConceptObject, main: ConceptObject): ConceptObject | null {
  const fields: ConceptObject = {}
  for (const name of new Set([...Object.keys(card), ...Object.keys(main)])) {
    const field = mergedField(base[name], card[name], main[name])
    if (field === 'conflict')
      return null
    if (field.value !== undefined)
      fields[name] = field.value
  }
  return fields
}

const INDENT = '  '

function renderedFields(fields: ConceptObject, sides: readonly string[], indent: string): string {
  const inner = `${indent}${INDENT}`
  const lines = Object.entries(fields).map(([name, value]) => {
    const head = `${inner}${JSON.stringify(name)}: `
    if (isConceptObject(value))
      return `${head}${renderedFields(value, sides, inner)}`
    const onOneLine = isTextList(value) && !sides.some(side => side.includes(`\n${head}[\n`))
    return `${head}${onOneLine ? `[${value.map(row => JSON.stringify(row)).join(', ')}]` : JSON.stringify(value, null, INDENT).replaceAll('\n', `\n${inner}`)}`
  })
  return lines.length === 0 ? '{}' : `{\n${lines.join(',\n')}\n${indent}}`
}

function parsedRegistry(text: string): ConceptObject | null {
  try {
    const value = JSON.parse(text) as ConceptJson
    return isConceptObject(value) ? value : null
  }
  catch {
    return null
  }
}

function mergedByRow(baseText: string, cardText: string, mainText: string): string | null {
  const [base, card, main] = [parsedRegistry(baseText), parsedRegistry(cardText), parsedRegistry(mainText)]
  if (base === null || card === null || main === null)
    return null
  const fields = mergedFields(base, card, main)
  return fields === null ? null : `${renderedFields(fields, [cardText, mainText], '')}\n`
}

const INDEX_STAGES = { base: 1, card: 2, main: 3 } as const

const ADDED_ON_BOTH_SIDES = '{}'

function textAtStage(git: GitCommand, tree: string, stage: number, file: string): string | null {
  try {
    return git(tree, ['show', `:${stage}:${file}`])
  }
  catch {
    return null
  }
}

function registryMergedByRow(git: GitCommand, tree: string, file: string): string | null {
  const card = textAtStage(git, tree, INDEX_STAGES.card, file)
  const main = textAtStage(git, tree, INDEX_STAGES.main, file)
  if (card === null || main === null)
    return null
  return mergedByRow(textAtStage(git, tree, INDEX_STAGES.base, file) ?? ADDED_ON_BOTH_SIDES, card, main)
}

function registriesMergedByRow(git: GitCommand, tree: string, files: readonly string[]): Map<string, string> {
  return new Map(files.filter(isRowRegistry).flatMap((file) => {
    const text = registryMergedByRow(git, tree, file)
    return text === null ? [] : [[file, text] as const]
  }))
}

function abortMerge(git: GitCommand, tree: string): void {
  try {
    git(tree, ['merge', '--abort'])
  }
  catch {}
}

export type RebuildRunner = (cwd: string, args: readonly string[]) => { status: number | null, stderr: string }

function pnpmRebuild(cwd: string, args: readonly string[]): { status: number | null, stderr: string } {
  const result = spawnSync('pnpm', [...args], { cwd, encoding: 'utf8' })
  return { status: result.status, stderr: result.error?.message ?? result.stderr }
}

function rebuildGenerated(git: GitCommand, tree: string, card: ConflictingCard, files: readonly string[], run: RebuildRunner): MainMerge | null {
  for (const rebuild of rebuildsOf(files)) {
    const result = run(tree, rebuild)
    if (result.status !== 0) {
      git(tree, ['reset', '-q', '--hard', card.head])
      return { kind: 'refused', why: `the rebuild after the merge of ${MAIN_BRANCH} failed, and the tree went back to ${card.head}: ${commandLine(rebuild)} exited ${result.status ?? 'without a status'}: ${result.stderr.trim()}` }
    }
  }
  const changed = git(tree, ['ls-files', '-m', '-o', '--exclude-standard', '--', ...SHARED_APPEND_PATHS, ...REBUILT_FOLDER_PATHS]).split('\n').filter(file => file !== '')
  if (changed.length > 0) {
    git(tree, ['add', '--', ...changed])
    git(tree, ['commit', '-q', '--amend', '--no-edit'])
  }
  return null
}

export type OutsideTheBody = (cardId: number, files: readonly string[]) => string[]

export function conflictingCardOf(outsideTheBody: OutsideTheBody, cardId: number, branch: string, head: string): ConflictingCard {
  return { cardId, branch, outsideTheCard: files => outsideTheBody(cardId, files), head }
}

export type MergedMain = 'pushed' | 'kept-in-the-tree'

function mergeMainIn(git: GitCommand, tree: string, card: ConflictingCard, run: RebuildRunner, merged: MergedMain): MainMerge {
  const at = git(tree, ['rev-parse', 'HEAD'])
  if (at !== card.head)
    return { kind: 'refused', why: `the tree ${tree} stands at ${at}, not at the head ${card.head}` }
  if (git(tree, ['status', '--porcelain']) !== '')
    return { kind: 'refused', why: `the tree ${tree} has changes of its own` }
  git(tree, ['fetch', '-q', 'origin', MAIN_BRANCH])
  const carried = git(tree, ['diff', '--name-only', `${MAIN_REF}...HEAD`]).split('\n').filter(isRebuiltOnUpdate)
  let tookMain: string[] = []
  let conflicted: string[] = []
  try {
    git(tree, ['merge', '-q', '--no-edit', MAIN_REF])
  }
  catch (error) {
    const files = unmergedIn(git, tree)
    if (files.length === 0) {
      abortMerge(git, tree)
      return { kind: 'refused', why: messageOf(error) }
    }
    conflicted = files.filter(isRebuiltOnUpdate)
    const byRow = registriesMergedByRow(git, tree, files)
    const rest = files.filter(file => !isRebuiltOnUpdate(file) && !byRow.has(file))
    const outside = card.outsideTheCard(rest)
    const inside = rest.filter(file => !outside.includes(file))
    if (inside.length > 0) {
      abortMerge(git, tree)
      return { kind: 'inside', files: inside }
    }
    for (const file of [...conflicted, ...rest])
      takeMain(git, tree, file)
    for (const [file, text] of byRow) {
      writeFileSync(path.join(tree, file), text)
      git(tree, ['add', '--', file])
    }
    git(tree, ['commit', '-q', '--no-edit'])
    tookMain = rest
  }
  const moved = git(tree, ['rev-parse', 'HEAD']) !== card.head
  const rebuilt = moved ? [...new Set([...conflicted, ...carried])] : []
  const refused = rebuildGenerated(git, tree, card, rebuilt, run)
  if (refused !== null)
    return refused
  return merged === 'pushed' ? pushedOrUndone(git, tree, card, tookMain, rebuilt) : { kind: 'merged', to: git(tree, ['rev-parse', 'HEAD']), tookMain, rebuilt }
}

function pushedOrUndone(git: GitCommand, tree: string, card: ConflictingCard, tookMain: string[], rebuilt: string[]): MainMerge {
  const to = git(tree, ['rev-parse', 'HEAD'])
  try {
    git(tree, ['push', '-q', 'origin', `HEAD:refs/heads/${card.branch}`])
  }
  catch (error) {
    git(tree, ['reset', '-q', '--hard', card.head])
    return { kind: 'refused', why: `the push of the merge ${to} to ${card.branch} failed, and the tree went back to ${card.head}: ${messageOf(error)}` }
  }
  return { kind: 'merged', to, tookMain, rebuilt }
}

export function mainMergeInCardTree(git: GitCommand, treeOf: (cardId: number) => string, run: RebuildRunner = pnpmRebuild, merged: MergedMain = 'pushed'): MergeMain {
  return (card) => {
    const tree = treeOf(card.cardId)
    try {
      return mergeMainIn(git, tree, card, run, merged)
    }
    catch (error) {
      abortMerge(git, tree)
      return { kind: 'refused', why: messageOf(error) }
    }
  }
}

export function mainKeptInTheTree(tree: string): MergeMain {
  return mainMergeInCardTree(gitIn, () => tree, pnpmRebuild, 'kept-in-the-tree')
}
