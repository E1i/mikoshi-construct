import type { RoleTextName } from '../ports/client/contract.js'
import { constructCommand, pnpmCommand } from '../core/command-registry/owner-commands.js'

export type LawHome = 'fence' | 'environment' | 'loop' | 'mcp' | 'text' | 'claude-only'

export interface HeldIn {
  home: LawHome
  how: string
}

export interface WindowLaw {
  law: string
  homes: readonly HeldIn[]
  gap?: string
}

export interface HookLaw extends WindowLaw {
  hook: string
  events: readonly string[]
}

export interface MissingMove {
  move: string
  why: string
}

const NO_SUBAGENT_REPORTED = 'no other client reports a subagent, so there is nothing to compare or to count'

export const HOOK_LAWS: readonly HookLaw[] = [
  {
    hook: 'role-guard snapshot',
    events: ['SessionStart'],
    law: 'the role texts a session started with are remembered',
    homes: [{ home: 'loop', how: 'the loop takes the digest of the core, of the window role and of every role text the prompt names when a session starts' }],
  },
  {
    hook: 'role-guard guard',
    events: ['PreToolUse'],
    law: 'a role text changed since the session started starts no new work by the old text',
    homes: [{ home: 'loop', how: 'the loop compares the digest before each turn and starts a new session from the handoff when it changed' }],
  },
  {
    hook: 'window-core',
    events: ['SessionStart'],
    law: 'the window works by the core text, and a session miko did not start is no window',
    homes: [{ home: 'loop', how: 'the loop puts the core into every prompt, starts no turn without it, and alone starts a window turn' }],
  },
  {
    hook: 'eddies compact',
    events: ['SessionStart'],
    law: 'a warning given before a compaction does not count after it',
    homes: [{ home: 'loop', how: 'the loop keeps no warning and reads the measure of the session anew after each turn' }],
  },
  {
    hook: 'eddies guard',
    events: ['PreToolUse'],
    law: 'no command prints the environment',
    homes: [
      { home: 'environment', how: 'a turn gets only the variables on the session list, without the token of gh' },
      { home: 'text', how: 'Run no command that prints the environment, and write no value of a variable into a file or an answer.' },
      { home: 'claude-only', how: 'the refusal of the command itself: a fence sees files and hosts and cannot read the text of a command' },
    ],
  },
  {
    hook: 'eddies guard',
    events: ['PreToolUse'],
    law: 'at the context or the spend line no new work starts',
    homes: [
      { home: 'loop', how: 'the loop reads both lines between turns and starts a new session past one, and the time limit ends a turn that runs on' },
      { home: 'claude-only', how: `the limits of one subagent, agentSpend and runSpend: ${NO_SUBAGENT_REPORTED}` },
    ],
  },
  {
    hook: 'heartbeat',
    events: ['PostToolUse'],
    law: 'a card session shows the bus that it lives; it is a law of a card and not of the window',
    homes: [{ home: 'claude-only', how: 'only this hook writes session.heartbeat; the window has the beat of its loop' }],
    gap: 'the factory writes no session.heartbeat for a card session of a client without hooks: the bus counts its silence from the start of the session and raises no-heartbeat over a live one',
  },
  {
    hook: 'turn-journal',
    events: ['UserPromptSubmit', 'Stop', 'SubagentStart', 'SubagentStop', 'SessionEnd'],
    law: 'the usage of every turn is recorded, and a subagent runs on the model of its role',
    homes: [
      { home: 'loop', how: 'the loop writes the line of the turn from the reading of the adapter' },
      { home: 'claude-only', how: `the check of the model of a subagent: ${NO_SUBAGENT_REPORTED}` },
    ],
  },
  {
    hook: 'eddies prompt',
    events: ['UserPromptSubmit'],
    law: 'the window is warned at its lines, and a prompt addressed to the window of another repository is refused',
    homes: [{ home: 'loop', how: 'the loop prints the measure before a resumed turn and asks misaddressedPromptRefusal about every typed line' }],
  },
  {
    hook: 'turn-watch',
    events: ['Stop'],
    law: 'no turn ends for good while an own card has no pull request or nobody watches the bus',
    homes: [{ home: 'loop', how: 'the loop starts the next turn over an own card and watches the bus itself' }],
  },
  {
    hook: 'miko-relay pre-compact',
    events: ['PreCompact'],
    law: 'a handoff is written before the context is lost',
    homes: [{ home: 'loop', how: 'after a turn over a line with no new handoff the loop asks the same session for the handoff alone, and then starts a new session' }],
  },
  {
    hook: 'window-agents',
    events: ['SubagentStart', 'SubagentStop'],
    law: 'the window does not end while its subagents run',
    homes: [{ home: 'loop', how: 'a turn is over when all its processes are; for a client that reports no subagent miko exit says unmeasured and not none' }],
  },
]

export const SETTINGS_LAWS: readonly WindowLaw[] = [
  {
    law: 'the window writes no instruction of its own repository, nothing in the home outside its folders, reads no login and reaches no host off the list',
    homes: [{ home: 'fence', how: 'the policy of window-fence.ts; ~/Library/Keychains, ~/.config/gh, ~/.config/git and ~/.gitconfig stay closed, and what the window needs from GitHub it asks of the bus' }],
  },
  {
    law: 'the database of the bus is written by its commands alone',
    homes: [{ home: 'text', how: 'Never open or edit the database of the bus by hand: the fence leaves its folder writable only because the commands of the window write there.' }],
  },
  {
    law: 'the permission list of commands and the tools taken away',
    homes: [
      { home: 'fence', how: 'paths and hosts' },
      { home: 'text', how: 'Merge no pull request, approve no run and push nothing to main; what only the owner decides you ask of the owner through the bus.' },
    ],
  },
  {
    law: 'the window works through its own commands, and a request of its never carries the word of the owner',
    homes: [{ home: 'mcp', how: `${constructCommand('mcp')} offers bus_request, write_handoff and read_board only to a session the loop started` }],
  },
  {
    law: 'autoCompactWindow',
    homes: [{ home: 'claude-only', how: 'a setting of its own compaction; the loop starts a new session at the context line of any other client' }],
  },
  {
    law: 'the status line',
    homes: [{ home: 'claude-only', how: 'a line of its interactive window; a turn has no window to draw it in' }],
  },
]

export const MOVES_WITH_NO_REQUEST: readonly MissingMove[] = [
  { move: 'push the branch of your own card and open its pull request', why: 'no request kind pushes a tree, and the login of git and gh stays outside the fence' },
  { move: 'read the state and the checks of a pull request', why: 'no request kind reads one; the board shows only what the bus observed last' },
  { move: 'read the annotations or the log of a failed check', why: 'no request kind reads them, and ci.rerun only starts the check again' },
  { move: 'read a workflow run and its artifact', why: 'no request kind reads either' },
  { move: `update main (${pnpmCommand('miko:pull')})`, why: 'no request kind pulls the checkout, and a pull writes instructions the fence closes' },
]

export const ROLE_TEXT_USES: Readonly<Record<RoleTextName, string>> = {
  'probe-skill': 'before you measure or find out something that ends in a report and not in a change',
  'brief-agent': 'before you design a change and write its brief',
  'scan-agent': 'before you look over a design blind, without its brief',
  'review-agent': 'before you review a pull request or a diff',
}

export function toldInThePrompt(): string[] {
  return [...HOOK_LAWS, ...SETTINGS_LAWS].flatMap(({ homes }) => homes.filter(({ home }) => home === 'text').map(({ how }) => how))
}
