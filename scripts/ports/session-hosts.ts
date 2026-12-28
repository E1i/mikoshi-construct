import { SESSION_HOSTS_FILE } from '../core/layout/factory-paths.js'
import { gitIn } from './worktree.js'

export const SESSION_HOSTS_REF = 'refs/remotes/origin/main'

export type SessionHosts
  = | { kind: 'absent' }
    | { kind: 'read', hosts: string[] }
    | { kind: 'unread', reason: string }

const HOST_LABEL = '[a-z0-9](?:[a-z0-9-]*[a-z0-9])?'
const PLAIN_HOST = new RegExp(`^(?:${HOST_LABEL}\\.)*(?!\\d+$)${HOST_LABEL}$`, 'i')

function isPlainHost(entry: unknown): entry is string {
  return typeof entry === 'string' && PLAIN_HOST.test(entry)
}

function unread(why: string): SessionHosts {
  return { kind: 'unread', reason: `${SESSION_HOSTS_FILE} on main is unread and gives no hosts: ${why}` }
}

function parsed(text: string): unknown {
  try {
    return JSON.parse(text)
  }
  catch {
    return undefined
  }
}

function listOf(record: unknown): unknown {
  return typeof record === 'object' && record !== null && 'hosts' in record ? record.hosts : undefined
}

export function sessionHostsIn(text: string): SessionHosts {
  const record = parsed(text)
  if (record === undefined)
    return unread('it is not JSON')
  const entries = listOf(record)
  if (!Array.isArray(entries))
    return unread('it holds no list under "hosts"')
  const refused = entries.findIndex(entry => !isPlainHost(entry))
  if (refused !== -1)
    return unread(`${JSON.stringify(entries[refused])} is not a plain host name`)
  return { kind: 'read', hosts: [...new Set(entries.filter(isPlainHost))] }
}

function textOnMain(tree: string): string | null {
  try {
    return gitIn(tree, ['show', `${SESSION_HOSTS_REF}:${SESSION_HOSTS_FILE}`])
  }
  catch {
    return null
  }
}

export function sessionHostsOnMain(tree: string): SessionHosts {
  const text = textOnMain(tree)
  return text === null ? { kind: 'absent' } : sessionHostsIn(text)
}
