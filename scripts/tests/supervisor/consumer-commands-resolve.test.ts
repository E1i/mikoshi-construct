import { readdirSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { answerBinCommand, cardDecisionCommandOf, cardTargetOf, commandFor, commandsOf, CONSUMER_COMMANDS, consumerDecisionCommand, GENERAL_DECISION_TARGET, MIKO_START, OWNER_ANSWER_START, OWNER_WORDS_PLACEHOLDER } from '../../core/command-registry/consumer-commands.js'
import { MIKO_COMMAND, ownerMoveCommand, ownerWaitCommand } from '../../core/command-registry/owner-commands.js'

const REPO_ROOT = path.join(import.meta.dirname, '..', '..', '..')
const TEMPLATES = path.join(REPO_ROOT, 'templates')
const TEMPLATE_MANIFEST = 'package.json.eta'
const SCRIPTS_BLOCK = /"scripts"\s*:\s*\{([^}]*)\}/
const SCRIPT_NAME = /"([^"]+)"\s*:/g
const PNPM_VERBS = new Set(['run'])

const MANIFEST = JSON.parse(readFileSync(path.join(REPO_ROOT, 'package.json'), 'utf8')) as { bin: Record<string, string>, scripts: Record<string, string> }

function templateManifests(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const at = path.join(dir, entry.name)
    if (entry.isDirectory())
      return templateManifests(at)
    return entry.name === TEMPLATE_MANIFEST ? [at] : []
  })
}

function scriptsInitWrites(): Set<string> {
  return new Set(templateManifests(TEMPLATES).flatMap((file) => {
    const block = SCRIPTS_BLOCK.exec(readFileSync(file, 'utf8'))?.[1] ?? ''
    return [...block.matchAll(SCRIPT_NAME)].map(match => match[1]!)
  }))
}

const BINS = new Set(Object.keys(MANIFEST.bin))
const INIT_SCRIPTS = scriptsInitWrites()
const INSTALLED_COMMANDS = CONSUMER_COMMANDS.map(row => commandFor(row.id, 'installed'))
const OWNER_WAIT_COMMANDS = [
  MIKO_START,
  OWNER_ANSWER_START,
  answerBinCommand('Q1', OWNER_WORDS_PLACEHOLDER),
  answerBinCommand(cardTargetOf(1), OWNER_WORDS_PLACEHOLDER),
  cardDecisionCommandOf(1),
  consumerDecisionCommand('<decision>'),
]

function unresolved(line: string): string[] {
  return commandsOf(line).filter((command) => {
    const [head, ...rest] = command.split(/\s+/)
    if (head !== 'pnpm')
      return !BINS.has(head!)
    const script = PNPM_VERBS.has(rest[0]!) ? rest[1] : rest[0]
    return script === undefined || !INIT_SCRIPTS.has(script)
  })
}

function sourceOf(file: string): string {
  return readFileSync(path.join(REPO_ROOT, file), 'utf8')
}

describe('every command the factory runs or prints in a consumer is one the installed package holds', () => {
  it('each command of the list resolves to a bin of package.json or to a script init writes into the consumer', () => {
    expect(INSTALLED_COMMANDS.length).toBeGreaterThan(0)
    expect([...INSTALLED_COMMANDS, ...OWNER_WAIT_COMMANDS].flatMap(unresolved)).toEqual([])
  })

  it('every bin of the package has a registry row and every row names a bin of the package', () => {
    const rowBins = new Set<string>(CONSUMER_COMMANDS.map(row => row.bin))
    expect([...BINS].filter(bin => !rowBins.has(bin))).toEqual([])
    expect([...rowBins].filter(bin => !BINS.has(bin))).toEqual([])
  })

  it('the registry holds each id once, and every checkout form names a script of this repository', () => {
    const ids = CONSUMER_COMMANDS.map(row => row.id)
    expect(new Set(ids).size).toBe(ids.length)
    const checkoutForms = ids.map(id => commandFor(id, 'checkout')).filter(form => form !== null)
    expect(checkoutForms.length).toBeGreaterThan(0)
    expect(checkoutForms.filter((form) => {
      const [program, script] = form.split(' ')
      return program !== 'pnpm' || MANIFEST.scripts[script!] === undefined
    })).toEqual([])
  })

  it('one id gives the bin form in an installed package and the pnpm form, or none, in the checkout', () => {
    expect(commandFor('attach-upgrade', 'installed')).toBe('construct attach --upgrade')
    expect(commandFor('attach-upgrade', 'checkout')).toBe('pnpm dev attach --upgrade')
    expect(commandFor('miko', 'checkout')).toBe(MIKO_COMMAND)
    expect(commandFor('npx-construct', 'checkout')).toBeNull()
  })

  it('the commands the callers print keep their text', () => {
    expect(OWNER_WAIT_COMMANDS).toEqual([
      'miko',
      'construct-answer',
      'construct-answer Q1 "…"',
      'construct-answer #1 "…"',
      'construct-answer decide #1 "<decision>"',
      'construct-answer decide --standing "<decision>"',
    ])
    expect(consumerDecisionCommand('go', [3, 4])).toBe('construct-answer decide #3 "go" && construct-answer decide #4 "go"')
  })

  it('a script only the checkout of mikoshi carries resolves to nothing', () => {
    expect(INIT_SCRIPTS.has('quality')).toBe(true)
    expect(unresolved('pnpm run quality')).toEqual([])
    expect(unresolved('pnpm bus:reduce')).toEqual(['pnpm bus:reduce'])
    expect(unresolved(MIKO_COMMAND)).toEqual([MIKO_COMMAND])
  })

  it('the supervisor and the bus healer reduce the projections in process and spawn no bus:reduce of the checkout', () => {
    for (const file of ['scripts/supervisor/supervisor.ts', 'scripts/supervisor/bus-heal.ts']) {
      expect(sourceOf(file), file).not.toMatch(/['"`]bus:reduce['"`]/)
      expect(sourceOf(file), file).not.toMatch(/spawnSync\(\s*['"]pnpm['"]/)
    }
  })

  it('the owner-wait commands come from the list: a card decision, a wait answer, a move and the window start', () => {
    expect(INSTALLED_COMMANDS).toContain(OWNER_ANSWER_START)
    expect(INSTALLED_COMMANDS).toContain(MIKO_START)
    expect(unresolved(consumerDecisionCommand('allow-live merge', [3, 4]))).toEqual([])
    const wait = { id: 'Q7', need: 'decision', card: 1, pr: null }
    for (const asked of [cardDecisionCommandOf(1), ownerMoveCommand('stop', 1), MIKO_COMMAND, MIKO_START, null])
      expect(unresolved(ownerWaitCommand(wait, asked)), String(asked)).toEqual([])
  })

  it('a wait stored with the checkout\'s window start prints the miko bin, not a fallback answer line', () => {
    const wait = { id: 'Q7', need: 'command', card: null, pr: null }
    expect(MIKO_COMMAND).not.toBe(MIKO_START)
    expect(ownerWaitCommand(wait, MIKO_COMMAND)).toBe(MIKO_START)
    expect(ownerWaitCommand(wait, MIKO_START)).toBe(MIKO_START)
  })

  it('a decision bound to no card prints the general-decision form of the answer bin, marked as a standing rule', () => {
    expect(consumerDecisionCommand('allow-live merge')).toBe(`${OWNER_ANSWER_START} ${GENERAL_DECISION_TARGET} --standing "allow-live merge"`)
  })

  it('the sources that open those owner waits take their command from the list', () => {
    expect(sourceOf('scripts/nodes/restart/role.ts')).toContain('miko: MIKO_START')
    expect(sourceOf('scripts/supervisor/release-waits.ts')).toContain('command: OWNER_ANSWER_START')
    expect(sourceOf('scripts/policy/decisions/decisions.ts')).toContain('return consumerDecisionCommand(words, cards)')
  })
})
