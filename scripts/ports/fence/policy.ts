export interface ProtectedPath {
  path: string
  kind: 'file' | 'folder'
}

export interface FencePolicy {
  tree: string
  treeWritable: boolean
  writes: readonly string[]
  protectedPaths: readonly ProtectedPath[]
  reads: readonly string[]
  hosts: readonly string[]
  sockets: readonly string[]
  localConnections: boolean
}

export function writableRoots(policy: FencePolicy): string[] {
  return [...(policy.treeWritable ? [policy.tree] : []), ...policy.writes]
}

export function readableRoots(policy: FencePolicy): string[] {
  return [...new Set([policy.tree, ...policy.reads, ...policy.writes])]
}
