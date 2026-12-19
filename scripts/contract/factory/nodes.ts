import { ANSWER_NODE } from '../../nodes/answer/answer-root.js'
import { CLOSE_NODE } from '../../nodes/close/close-root.js'
import { LAUNCH_NODE } from '../../nodes/launch/launch-root.js'
import { MERGE_NODE } from '../../nodes/merge/merge-root.js'
import { REVIEW_NODE } from '../../nodes/review/review-root.js'
import { UPDATE_NODE } from '../../nodes/update/update-root.js'
import { WITNESS_NODE } from '../../nodes/witness/witness-root.js'

export interface NodeRow {
  on: readonly string[]
  understands: { bus: readonly number[], card: readonly number[] }
}

export interface DeclaredNode extends NodeRow {
  kind: typeof UPDATE_NODE['kind']
}

export interface NodesSection {
  nodesVersion: number
  declared: Record<string, NodeRow>
}

export const NODES_VERSION = 8

export const NODE_DECLARATIONS: readonly DeclaredNode[] = [ANSWER_NODE, CLOSE_NODE, LAUNCH_NODE, MERGE_NODE, REVIEW_NODE, UPDATE_NODE, WITNESS_NODE]

export function nodesSection(declarations: readonly DeclaredNode[] = NODE_DECLARATIONS): NodesSection {
  return {
    nodesVersion: NODES_VERSION,
    declared: Object.fromEntries(declarations.map(({ kind, on, understands }) => [kind, { on: [...on], understands: { bus: [...understands.bus], card: [...understands.card] } }])),
  }
}
