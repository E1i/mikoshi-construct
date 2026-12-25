import type { UnderstoodVersions } from '../../nodes/node-rows.js'
import { ANSWER_NODE, CLOSE_NODE, LAUNCH_NODE, MERGE_NODE, REVIEW_NODE, UPDATE_NODE, WITNESS_NODE } from '../../nodes/node-rows.js'

export interface NodeRow {
  on: readonly string[]
  understands: UnderstoodVersions
}

const DECLARED = [ANSWER_NODE, CLOSE_NODE, LAUNCH_NODE, MERGE_NODE, REVIEW_NODE, UPDATE_NODE, WITNESS_NODE] as const

export interface DeclaredNode extends NodeRow {
  kind: typeof DECLARED[number]['kind']
}

export interface NodesSection {
  nodesVersion: number
  declared: Record<string, NodeRow>
}

export const NODES_VERSION = 12

export const NODE_DECLARATIONS: readonly DeclaredNode[] = DECLARED

export function nodesSection(declarations: readonly DeclaredNode[] = NODE_DECLARATIONS): NodesSection {
  return {
    nodesVersion: NODES_VERSION,
    declared: Object.fromEntries(declarations.map(({ kind, on, understands }) => [kind, { on: [...on], understands: { bus: [...understands.bus], card: [...understands.card] } }])),
  }
}
