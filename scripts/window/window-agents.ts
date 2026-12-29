import type { WindowPresenceRepository } from '../core/repositories/window-presence-repository.js'
import type { Measured } from '../ports/client/contract.js'
import { existsSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { WINDOW_WHO } from '../../src/card/parking.js'
import { isUnmeasured } from '../ports/client/contract.js'
import { processGit } from '../ports/git.js'
import { agentLines, AGENTS_FILE, agentsFileText, liveAgentStarts } from './agents-journal.js'

export { agentLines, AGENTS_FILE, agentsFileText, liveAgentStarts }

export function liveAgentsOf(root: string, session: string | null, stopped: Measured<ReadonlySet<string>> = new Set<string>()): string[] {
  let text: string
  try {
    text = readFileSync(path.join(root, AGENTS_FILE), 'utf8')
  }
  catch {
    return []
  }
  const live = new Map<string, string>()
  for (const { event, id, type, session: lineSession } of agentLines(text)) {
    if (session === null || lineSession !== session)
      continue
    if (event === 'start')
      live.set(id, type ?? id)
    else if (event === 'stop')
      live.delete(id)
  }
  if (isUnmeasured(stopped))
    return [...live.values()].map(name => `${name} (whether it was stopped is not measured: ${stopped.unmeasured})`)
  return [...live].filter(([id]) => !stopped.has(id)).map(([, name]) => name)
}

function dirtinessOf(tree: string): string | null {
  try {
    const status = processGit.read(tree, ['status', '--porcelain'])
    return status.trim() === '' ? null : tree
  }
  catch {
    return `${tree} (unreadable: git status failed)`
  }
}

export interface CardTreesOfTheBus {
  open: (busPath: string) => Pick<WindowPresenceRepository, 'openCardsOf'> & { close: () => void }
  treeOf: (env: NodeJS.ProcessEnv, busPath: string, id: string) => string
}

export function dirtyTreesOf(trees: string[]): string[] {
  return trees.flatMap((tree) => {
    const dirty = dirtinessOf(tree)
    return dirty === null ? [] : [dirty]
  })
}

export function dirtyOpenCardTrees(bus: CardTreesOfTheBus, env: NodeJS.ProcessEnv, busPath: string): string[] {
  const presence = bus.open(busPath)
  try {
    return dirtyTreesOf(presence.openCardsOf(WINDOW_WHO).map(card => bus.treeOf(env, busPath, String(card))).filter(tree => existsSync(tree)))
  }
  finally {
    presence.close()
  }
}
