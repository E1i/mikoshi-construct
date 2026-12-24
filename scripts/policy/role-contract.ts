import type { QuestionKind } from '../core/question.js'
import type { Role, RoleStamp, SessionPolicy, SessionRights, SessionTool } from '../ports/client/contract.js'
import { createHash } from 'node:crypto'
import { existsSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { repositoryRoot } from '../core/built-entry.js'
import { messageOf } from '../core/errors.js'
import { FACTORY_ROOT, FACTORY_RUNTIME } from '../core/factory-paths.js'
import { QUESTION_KINDS } from '../core/question.js'

const ROLE_CONTRACT = 1
const REPO_ROOT = repositoryRoot(import.meta.dirname, '..', '..')

export type RoleWrite = 'tree' | 'question-file' | 'proofs-file'

export interface RoleRights extends SessionRights {
  writes: readonly RoleWrite[]
}

export type Subagent = 'architect' | 'brief' | 'harness' | 'implementer' | 'review' | 'scan'

export type SubagentWrite = 'tree' | 'scratch'

export interface SubagentRights {
  tools: readonly string[] | null
  disallowedTools: readonly string[]
  writes: readonly SubagentWrite[]
}

export interface SubagentStamp {
  role_version: number
  instruction_sha?: string
  instruction_unread?: string
}

export interface SessionWorkplace {
  gateCommands?: string[]
  files?: Partial<Record<Exclude<RoleWrite, 'tree'>, string>>
  tools?: readonly SessionTool[]
}

export interface RoleRecord {
  name: string
  schema: string | null
}

export interface RoleContract<Rights = RoleRights> {
  contract: typeof ROLE_CONTRACT
  version: number
  rights: Rights
  accepts: readonly RoleRecord[]
  returns: readonly RoleRecord[]
  decides: readonly QuestionKind[]
  instruction: readonly string[]
}

function withoutSchema(name: string): RoleRecord {
  return { name, schema: null }
}

const QUESTION: RoleRecord = { name: 'question', schema: 'question' }
const ANSWER: RoleRecord = { name: 'answer', schema: 'answer' }
const LADDER_VERDICT: RoleRecord = { name: 'ladder-verdict', schema: 'review-verdict' }
export const BUS_VERDICT: RoleRecord = { name: 'bus-verdict', schema: 'bus-review' }
const LEDGER_ROW: RoleRecord = { name: 'ledger-row', schema: 'ledger-row' }
const CARD = withoutSchema('card')
const HANDOFF = withoutSchema('handoff')
const REPORT = withoutSchema('report')
const BRIEF = withoutSchema('brief')
const PROOFS = withoutSchema('proofs')
const TASK = withoutSchema('task')
const DESIGN = withoutSchema('design')
const IMPLEMENTATION = withoutSchema('implementation')
const HARNESS_REPORT = withoutSchema('harness-report')

function factoryFile(file: string): string {
  return `${FACTORY_ROOT}/${file}`
}

const BRIEF_AGENT = '.claude/agents/brief.md'
const REVIEW_AGENT = '.claude/agents/review.md'
const SCAN_AGENT = '.claude/agents/scan.md'
const CARD_DECISIONS = factoryFile('core/card-decisions.ts')
const TREE_PR = factoryFile('nodes/launch/tree-pr.ts')
const WITNESSES = factoryFile('ports/witnesses.ts')
const SHIFT_PROMPT = [FACTORY_RUNTIME.shiftHeader, factoryFile('nodes/launch/prompt.ts'), factoryFile('core/handoff-fields.ts'), CARD_DECISIONS]

const WINDOW_DECIDES = (Object.keys(QUESTION_KINDS) as QuestionKind[]).filter(kind => QUESTION_KINDS[kind] === 'window')

export const ROLE_CONTRACTS: Readonly<Record<Role, RoleContract>> = {
  launch: {
    contract: ROLE_CONTRACT,
    version: 1,
    rights: { form: 'card', profile: 'sandboxed', mcpOff: true, narrowedTools: true, userInstructions: false, resumable: true, secondClientProbe: true, writes: ['tree'] },
    accepts: [CARD, HANDOFF],
    returns: [REPORT, HANDOFF, QUESTION],
    decides: [],
    instruction: [
      ...SHIFT_PROMPT,
      factoryFile('nodes/launch/launch-root.ts'),
      factoryFile('nodes/launch/launch-starter.ts'),
      factoryFile('nodes/launch/sandbox-contract.ts'),
      factoryFile('nodes/launch/tree-pr-process.ts'),
      TREE_PR,
      factoryFile('nodes/launch/tree-pr-format.ts'),
      WITNESSES,
      '.claude/skills/probe/SKILL.md',
    ],
  },
  answer: {
    contract: ROLE_CONTRACT,
    version: 1,
    rights: { form: 'headless', profile: 'sandboxed', mcpOff: true, narrowedTools: true, userInstructions: false, resumable: true, secondClientProbe: false, writes: ['tree', 'question-file', 'proofs-file'] },
    accepts: [CARD, BUS_VERDICT, ANSWER, HANDOFF],
    returns: [QUESTION, PROOFS, HANDOFF],
    decides: [],
    instruction: [
      factoryFile('nodes/answer/duties/prompt.ts'),
      factoryFile('nodes/answer/duties/source.ts'),
      factoryFile('nodes/answer/answerer.ts'),
      factoryFile('ports/wide-vitest-guard.ts'),
      CARD_DECISIONS,
      TREE_PR,
      WITNESSES,
      'src/commands/ci/state.ts',
    ],
  },
  review: {
    contract: ROLE_CONTRACT,
    version: 1,
    rights: { form: 'headless', profile: 'client-default', mcpOff: true, narrowedTools: true, userInstructions: false, resumable: true, secondClientProbe: false, writes: [] },
    accepts: [CARD],
    returns: [BUS_VERDICT],
    decides: [],
    instruction: [REVIEW_AGENT, factoryFile('nodes/review/review-prompt.ts'), factoryFile('nodes/review/review-record.ts'), 'contract/contours/bus-review.schema.json', factoryFile('nodes/review/review-depth.ts'), factoryFile('nodes/review/reachability.ts'), factoryFile('ci/card-runs.ts')],
  },
  ladder: {
    contract: ROLE_CONTRACT,
    version: 1,
    rights: { form: 'card', profile: 'client-default', mcpOff: false, narrowedTools: false, userInstructions: true, resumable: true, secondClientProbe: false, writes: ['tree'] },
    accepts: [CARD, BRIEF],
    returns: [BRIEF, REPORT, LADDER_VERDICT],
    decides: [],
    instruction: [...SHIFT_PROMPT, factoryFile('ladder/ladder.ts'), BRIEF_AGENT, SCAN_AGENT, REVIEW_AGENT],
  },
  ghost: {
    contract: ROLE_CONTRACT,
    version: 1,
    rights: { form: 'headless', profile: 'client-default', mcpOff: true, narrowedTools: false, userInstructions: true, resumable: true, secondClientProbe: false, writes: ['tree'] },
    accepts: [BRIEF],
    returns: [LEDGER_ROW, REPORT],
    decides: [],
    instruction: ['.claude/skills/implement/SKILL.md', 'scripts/construct/implement.workflow'],
  },
  window: {
    contract: ROLE_CONTRACT,
    version: 1,
    rights: { form: 'window', profile: 'client-default', mcpOff: true, narrowedTools: false, userInstructions: true, resumable: false, secondClientProbe: false, writes: ['tree'] },
    accepts: [HANDOFF, REPORT, QUESTION],
    returns: [ANSWER, CARD, HANDOFF],
    decides: WINDOW_DECIDES,
    instruction: ['architecture/window-core.md', factoryFile('window/compact-start.ts'), factoryFile('window/loop.ts')],
  },
}

export const SUBAGENT_CONTRACTS: Readonly<Record<Subagent, RoleContract<SubagentRights>>> = {
  architect: {
    contract: ROLE_CONTRACT,
    version: 1,
    rights: { tools: ['Read', 'Grep', 'Glob', 'Bash'], disallowedTools: [], writes: [] },
    accepts: [TASK, IMPLEMENTATION, HARNESS_REPORT],
    returns: [DESIGN],
    decides: [],
    instruction: ['.claude/agents/architect.md'],
  },
  brief: {
    contract: ROLE_CONTRACT,
    version: 1,
    rights: { tools: null, disallowedTools: ['Skill'], writes: ['tree', 'scratch'] },
    accepts: [CARD],
    returns: [BRIEF],
    decides: [],
    instruction: [BRIEF_AGENT],
  },
  harness: {
    contract: ROLE_CONTRACT,
    version: 1,
    rights: { tools: ['Bash', 'Read', 'Grep', 'Glob'], disallowedTools: [], writes: ['scratch'] },
    accepts: [TASK, IMPLEMENTATION],
    returns: [HARNESS_REPORT],
    decides: [],
    instruction: ['.claude/agents/harness.md'],
  },
  implementer: {
    contract: ROLE_CONTRACT,
    version: 1,
    rights: { tools: ['Read', 'Edit', 'Write', 'Grep', 'Glob', 'Bash'], disallowedTools: [], writes: ['tree'] },
    accepts: [TASK, DESIGN, HARNESS_REPORT],
    returns: [IMPLEMENTATION],
    decides: [],
    instruction: ['.claude/agents/implementer.md'],
  },
  review: {
    contract: ROLE_CONTRACT,
    version: 1,
    rights: { tools: null, disallowedTools: ['Skill'], writes: ['scratch'] },
    accepts: [BRIEF],
    returns: [REPORT, LADDER_VERDICT],
    decides: [],
    instruction: [REVIEW_AGENT],
  },
  scan: {
    contract: ROLE_CONTRACT,
    version: 1,
    rights: { tools: null, disallowedTools: ['Skill'], writes: ['scratch'] },
    accepts: [TASK],
    returns: [REPORT],
    decides: [],
    instruction: [SCAN_AGENT],
  },
}

function isSubagent(name: string): name is Subagent {
  return Object.hasOwn(SUBAGENT_CONTRACTS, name)
}

export function mayDecide(role: Role, kind: QuestionKind): boolean {
  return ROLE_CONTRACTS[role].decides.includes(kind)
}

export function policyOf(role: Role, place: SessionWorkplace = {}): SessionPolicy {
  const { writes, ...rights } = ROLE_CONTRACTS[role].rights
  return {
    ...rights,
    writesTree: writes.includes('tree'),
    gateCommands: rights.profile === 'sandboxed' ? place.gateCommands ?? [] : [],
    writePaths: writes.flatMap(write => write === 'tree' ? [] : place.files?.[write] ?? []),
    tools: place.tools,
  }
}

type InstructionReader = (file: string) => string | null

function shaOfInstruction(owner: string, instruction: readonly string[], read: InstructionReader): string {
  const texts = instruction.map((file) => {
    const text = read(file)
    if (text === null)
      throw new Error(`the instruction of the ${owner} is missing its file ${file}`)
    return [file, text]
  })
  return createHash('sha256').update(JSON.stringify(texts)).digest('hex')
}

function instructionStampOf(shaOf: () => string): { instruction_sha: string } | { instruction_unread: string } {
  try {
    return { instruction_sha: shaOf() }
  }
  catch (error) {
    return { instruction_unread: messageOf(error) }
  }
}

function textUnder(root: string): InstructionReader {
  return (file) => {
    const source = path.join(root, file)
    return existsSync(source) ? readFileSync(source, 'utf8') : null
  }
}

export function instructionShaOf(role: Role, read: InstructionReader): string {
  return shaOfInstruction(`role ${role}`, ROLE_CONTRACTS[role].instruction, read)
}

export function roleStampOf(role: Role, read: InstructionReader = textUnder(REPO_ROOT)): RoleStamp {
  return { role, role_version: ROLE_CONTRACTS[role].version, ...instructionStampOf(() => instructionShaOf(role, read)) }
}

export function subagentInstructionShaOf(subagent: Subagent, read: InstructionReader): string {
  return shaOfInstruction(`subagent ${subagent}`, SUBAGENT_CONTRACTS[subagent].instruction, read)
}

export function endedSubagentStampOf(name: string): SubagentStamp | null {
  return isSubagent(name) ? { role_version: SUBAGENT_CONTRACTS[name].version } : null
}

export function startedSubagentStampOf(name: string, root: string): SubagentStamp | null {
  return isSubagent(name) ? { role_version: SUBAGENT_CONTRACTS[name].version, ...instructionStampOf(() => subagentInstructionShaOf(name, textUnder(root))) } : null
}
