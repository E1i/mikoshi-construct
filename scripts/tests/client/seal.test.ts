import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync, statSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'

const REPO_ROOT = path.join(import.meta.dirname, '..', '..', '..')
const ADAPTERS = 'scripts/ports/client/'
const SCANNED = ['scripts/', 'src/']
const TREE_ROOTS = ['scripts', 'src', '.claude', 'templates']

const CLIENT_LITERALS: readonly RegExp[] = [
  /['"`$.]CLAUDE_/,
  /['"`]claude['"`]/,
  /\bclaude (?:-p|--[a-z])/,
  /--(?:permission-mode|permission-prompts|strict-mcp-config|session-id|output-format|add-dir|resume|setting-sources|dangerously-skip-permissions)\b/,
  /\.claude\/settings|~\/\.claude|['"`]\.claude['"`]/,
  /['"`]codex['"`]/,
  /\bcodex exec\b/,
]

interface Carrier {
  path: string
  reason: string
  literal?: RegExp
}

const GOLDEN_PIN_TESTS = [
  'bus/answer-fresh-past-spend-warn',
  'bus/answer-node',
  'bus/answer-queue',
  'bus/answerer',
  'bus/chain-process',
  'bus/continuationhandoff',
  'bus/eddiesline',
  'bus/eddiesline150',
  'bus/heartbeat',
  'bus/ladder-starter',
  'bus/launch-ladder-handoff',
  'bus/launch-node',
  'bus/launch-queue',
  'bus/launch-starter',
  'bus/policy',
  'bus/review-worker',
  'bus/reviewer',
  'bus/reviewloop',
  'bus/shardlabel',
  'bus/window-heartbeat',
  'client/claude-carries-out-the-contract',
  'client/codex-reading',
  'client/contract',
  'client/identity',
  'client/process',
  'client/reading',
  'client/seal',
  'client/spawn',
  'client/startcost',
  'client/startcost-hooks',
  'client/window',
  'core/factory-paths',
  'ghosts/watch-process',
  'miko/compact-start',
  'miko/eddies-measure',
  'miko/exit',
  'miko/loop',
  'miko/miko-repo',
  'miko/pre-compact',
  'miko/pull',
  'miko/sandbox-law',
  'miko/stop-hook',
  'miko/turn-watch',
  'miko/watch',
  'miko/windowloop',
  'owner/channel',
  'ports/isolation',
  'ports/session',
  'shift/handoff-write',
  'shift/runner-removed',
  'shift/setting-sources',
  'shift/shard',
  'shift/shift-settings',
  'shift/tree-pr-cli',
  'shredder/owner-merges',
]

const CARRIERS: readonly Carrier[] = [
  { path: '.claude/**', reason: 'the configuration of the client itself, which only this client reads' },
  ...GOLDEN_PIN_TESTS.map(test => ({ path: `scripts/tests/${test}.test.ts`, reason: 'golden pin: the test states the argv and the variables the adapter must produce' })),
  { path: 'scripts/tests/client/admission-to-merge.test.ts', reason: 'names the binary and the directory of the client that the machine of this run must not hold' },
  { path: 'scripts/tests/client/fixtures/described-codex.json', reason: 'a description names the program of its client, and this one is compared with the adapter of that client' },
  { path: 'scripts/tests/client/one-measure-on-the-port.test.ts', reason: 'writes the session files the adapter must find under the directory of the client' },
  { path: 'scripts/tests/contract/no-second-transcript-reader.test.ts', reason: 'names the signs of a file that reads the session files of the client itself' },
  { path: 'scripts/tests/miko/every-hook-law-has-a-home.test.ts', reason: 'reads the hooks of the client to compare them with the table of the laws' },
  { path: 'scripts/window/window-fence.ts', reason: 'the instruction directory of the client is closed to the window of every client' },
  { path: 'scripts/tests/ghosts/fixtures/world.sh', reason: 'the fake client a ghost fixture runs in place of the binary' },
  { path: 'scripts/tests/ghosts/watch-fixtures/world.sh', reason: 'the fake client a watch fixture runs in place of the binary' },
  { path: 'scripts/ports/shift-settings.ts', reason: 'the settings a card session runs under, with their flags; called by the adapter' },
  { path: 'scripts/ports/isolation.ts', reason: 'reads which settings the client would load, to refuse a card session without isolation' },
  { path: 'scripts/contract/json-samples.ts', reason: 'the variables that mark a run inside an agent runtime' },
  { path: 'scripts/policy/touch-scope.ts', reason: 'the .claude directory never follows a card, and the settings file is a path of the factory manifest' },
  { path: 'scripts/harness-command/render.ts', reason: 'renders the template group of the claude AI target, a template choice and not a session' },
  { path: 'src/commands/attach/carriers.ts', reason: 'C12: ai claude in the attach plan; moves to clientconfig in 0.47, record 0060' },
  { path: 'src/materialize/daemon-commands.ts', reason: 'names the settings files a daemon command is granted in, beside the daemon-command key (D-717)' },
  { path: 'src/commands/attach/settings.ts', reason: 'writes the guard into the settings file attach owns, with the project variable' },
  { path: 'src/client-record.ts', reason: 'the directory of the client\'s session files, which the CostSource of this runtime and liveness read (D-916)' },
  { path: 'src/commands/cost/runtime.ts', reason: 'the variables that name the runtime a cost report reads' },
  { path: 'src/commands/doctor/factory.ts', reason: 'doctor names the settings files and the command that opens a window' },
  { path: 'src/commands/init.ts', reason: 'the claude AI target and review provider are init options, and it merges the settings file' },
  { path: 'src/card/complexity.ts', reason: 'counts the .claude directory as a path kind' },
  { path: 'src/card/risk.ts', reason: 'maps .claude to the templates it comes from' },
  { path: 'src/manifest.ts', reason: 'the client ids construct.json may name, which doctor reads where the factory adapters cannot be imported; scripts/tests/client/config.test.ts holds them equal to the adapters' },
  { path: 'src/materialize/rules.ts', reason: 'the rules of the claude AI target' },
  { path: 'src/materialize/strategies.ts', reason: 'the settings file merges its hooks' },
  { path: 'src/presets/index.ts', reason: 'the AI targets and review providers a preset names' },
  { path: 'src/ui/lore/**', reason: 'user-facing lines name the settings file the person edits' },
  { path: 'src/ui/prompts.ts', reason: 'the prompt that picks the claude AI target' },
  { path: 'templates/ai/claude/_claude/eddies.json', reason: 'T1: the context windows of the client\'s model ids', literal: /claude-/ },
  { path: 'templates/ai/claude/scripts/construct/eddies.mjs', reason: 'T2: the nested-session pattern and the continuation line' },
  { path: 'templates/ai/claude/scripts/construct/check-acceptance.mjs', reason: 'T3: the template copy reads CLAUDE.md', literal: /CLAUDE\.md/ },
  { path: 'templates/ai/claude/_claude/settings.json', reason: 'T4: the deny of the settings and eddies paths' },
]

function covers(row: string, file: string): boolean {
  return row.endsWith('/**') ? file.startsWith(row.slice(0, -2)) : file === row
}

function holdsLiteral(text: string): boolean {
  return CLIENT_LITERALS.some(literal => literal.test(text))
}

function isScanned(file: string): boolean {
  return SCANNED.some(root => file.startsWith(root)) && !file.startsWith(ADAPTERS)
}

function withoutLiteral(text: string, literal: RegExp): string {
  return text.replace(new RegExp(literal.source, literal.flags.includes('g') ? literal.flags : `${literal.flags}g`), '')
}

function holdsUncarriedLiteral(file: string, text: string, carriers: readonly Carrier[]): boolean {
  const rows = carriers.filter(carrier => covers(carrier.path, file))
  if (rows.some(carrier => carrier.literal === undefined))
    return false
  return holdsLiteral(rows.reduce((rest, carrier) => withoutLiteral(rest, carrier.literal!), text))
}

function sealOf(tree: ReadonlyMap<string, string>, carriers: readonly Carrier[]): { outside: string[], stale: string[] } {
  const files = [...tree]
  const outside = files.filter(([file, text]) => isScanned(file) && holdsUncarriedLiteral(file, text, carriers)).map(([file]) => file)
  const stale = carriers.filter(carrier => !files.some(([file, text]) => covers(carrier.path, file) && (carrier.literal?.test(text) ?? holdsLiteral(text)))).map(carrier => carrier.path)
  return { outside, stale }
}

function realTree(): Map<string, string> {
  const listed = execFileSync('git', ['-C', REPO_ROOT, 'ls-files', '-co', '--exclude-standard', '--', ...TREE_ROOTS], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 })
  const files = listed.split('\n').filter(file => file !== '' && existsSync(path.join(REPO_ROOT, file)) && statSync(path.join(REPO_ROOT, file)).isFile())
  return new Map(files.map(file => [file, readFileSync(path.join(REPO_ROOT, file), 'utf8')]))
}

describe('the client seal', () => {
  it('a client literal outside the adapter and the table fails', () => {
    const planted = ['spawn(\'claude\')', 'process.env.CLAUDE_CONFIG_DIR', 'run(`claude -p`)', 'args.push(\'--session-id\')', 'read(\'~/.claude/settings.json\')', 'spawn(\'codex\')', 'run(`codex exec --json`)']
    for (const line of planted) {
      const tree = new Map([['scripts/nodes/planted.ts', line], ['scripts/ports/client/claude/adapter.ts', line], ['scripts/ports/client/claude/transcript.ts', line], ['scripts/ports/client/claude/session-journal.ts', line], ['scripts/ports/carried.ts', line], ['templates/outside.ts', line]])
      expect(sealOf(tree, [{ path: 'scripts/ports/carried.ts', reason: 'a sample' }]).outside, line).toEqual(['scripts/nodes/planted.ts'])
      expect(sealOf(new Map([['scripts/tests/bus/planted.test.ts', line]]), CARRIERS).outside, line).toEqual(['scripts/tests/bus/planted.test.ts'])
    }
    expect(sealOf(realTree(), CARRIERS).outside).toEqual([])
  })

  it('card-grants.ts carries no client literal, so a grant row that names the client command outside the sandbox again fails, since the role policy owns that exclusion', () => {
    const grants = 'scripts/ports/card-grants.ts'
    const table = 'allow: [\'Bash(codex *)\'],\n    homeWrites: [\'.codex\'],\n    excludedCommands: [],\n'
    expect(CARRIERS.some(carrier => carrier.path === grants)).toBe(false)
    expect(sealOf(new Map([[grants, table]]), CARRIERS).outside).toEqual([])
    for (const line of ['excludedCommands: [\'codex exec *\'],', 'env: \'CLAUDE_CONFIG_DIR\',', 'spawn: \'codex\','])
      expect(sealOf(new Map([[grants, `${table}${line}\n`]]), CARRIERS).outside, line).toEqual([grants])
  })

  it('a table row with no literal left fails', () => {
    const tree = new Map([['scripts/ports/emptied.ts', 'nothing of the client here'], ['scripts/ports/carried.ts', '\'claude\'']])
    const carriers: Carrier[] = [
      { path: 'scripts/ports/emptied.ts', reason: 'a sample' },
      { path: 'scripts/ports/carried.ts', reason: 'a sample' },
      { path: 'scripts/ports/deleted.ts', reason: 'a sample' },
      { path: 'scripts/ports/carried.ts', reason: 'a sample with a literal of its own', literal: /model-id/ },
    ]
    expect(sealOf(tree, carriers).stale).toEqual(['scripts/ports/emptied.ts', 'scripts/ports/deleted.ts', 'scripts/ports/carried.ts'])
    expect(sealOf(realTree(), CARRIERS).stale).toEqual([])
  })

  it('every carrier states its reason', () => {
    expect(CARRIERS.filter(carrier => carrier.reason.trim() === '')).toEqual([])
  })
})
