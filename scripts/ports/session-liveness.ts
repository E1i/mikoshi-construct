import type { ClientProcesses, ProcessCwds } from './client/contract.js'
import type { ProcessRow } from './process-table.js'
import { existsSync, realpathSync } from 'node:fs'
import path from 'node:path'
import process from 'node:process'

export type SessionMarker = Pick<ClientProcesses, 'sessionMarker'>

export type ProcessExists = (pid: number) => boolean

export interface SessionGroup {
  pid: number
  pgid?: number
}

export interface SessionTree {
  worktree: string
}

export function sessionGroupLives(exists: ProcessExists): <Session extends SessionGroup>(session: Session) => boolean {
  return session => exists(session.pgid ?? session.pid)
}

export function endGroup(leader: number): void {
  try {
    process.kill(-leader, 'SIGKILL')
  }
  catch {}
}

export function markedSessionRuns(client: SessionMarker, sessionId: string, rows: readonly ProcessRow[]): boolean {
  const marker = client.sessionMarker(sessionId)
  return marker !== null && rows.some(row => row.command.includes(marker))
}

function realOrAsWritten(where: string): string {
  return existsSync(where) ? realpathSync(where) : where
}

export function liveSessionIn<Card extends SessionTree>(card: Card, cwds: () => ProcessCwds): string | null {
  const read = cwds()
  if (read.kind === 'unreadable')
    return `the sessions running in the tree ${card.worktree} cannot be read (${read.why}), so the card counts as held`
  const tree = realOrAsWritten(card.worktree)
  const inside = read.cwds.find(cwd => cwd === tree || cwd.startsWith(`${tree}${path.sep}`))
  return inside === undefined ? null : `a live session runs in ${inside}, inside the tree ${card.worktree}`
}

export function liveSessionHolds(tree: string, cwds: () => ProcessCwds): boolean {
  return liveSessionIn({ worktree: tree }, cwds) !== null
}
