import type { ServeRecord, VisualRecord } from '../../src/presets/index.js'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { ATTACH_RECORD_FILE, declaredVisual, MANIFEST_FILE, upgradeManifest } from '../../src/manifest.js'
import { gitIn } from './worktree.js'

function orNull<T>(read: () => T): T | null {
  try {
    return read()
  }
  catch {
    return null
  }
}

export function attachedRoot(tree: string): string {
  return path.dirname(gitIn(tree, ['rev-parse', '--path-format=absolute', '--git-common-dir']).trim())
}

function manifestTextAt(tree: string, ref: string): string {
  return gitIn(tree, ['show', `${ref}:${MANIFEST_FILE}`])
}

function attachRecordText(tree: string): string {
  return readFileSync(path.join(attachedRoot(tree), ATTACH_RECORD_FILE), 'utf8')
}

function serveInManifest(tree: string, head: string): ServeRecord | null {
  return orNull(() => upgradeManifest(JSON.parse(manifestTextAt(tree, head))).serve ?? null)
}

function serveInAttachRecord(tree: string): ServeRecord | null {
  return orNull(() => upgradeManifest({ serve: JSON.parse(attachRecordText(tree)).serve }).serve ?? null)
}

export function serveRecordAt(tree: string, head: string): ServeRecord | null {
  return serveInManifest(tree, head) ?? serveInAttachRecord(tree)
}

export function visualRecordAtBase(tree: string, base: string): VisualRecord | null {
  return declaredVisual(file => orNull(() => file === ATTACH_RECORD_FILE ? attachRecordText(tree) : manifestTextAt(tree, base)))
}
