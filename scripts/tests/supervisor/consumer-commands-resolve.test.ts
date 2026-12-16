import { readdirSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { cardDecisionCommandOf, commandsOf, CONSUMER_COMMANDS, consumerDecisionCommand, GENERAL_DECISION_TARGET, MIKO_START, OWNER_ANSWER_START } from '../../core/consumer-commands.js'
import { MIKO_COMMAND, ownerMoveCommand, ownerWaitCommand } from '../../core/owner-commands.js'

const REPO_ROOT = path.join(import.meta.dirname, '..', '..', '..')
const TEMPLATES = path.join(REPO_ROOT, 'templates')
const TEMPLATE_MANIFEST = 'package.json.eta'
const SCRIPTS_BLOCK = /"scripts"\s*:\s*\{([^}]*)\}/
const SCRIPT_NAME = /"([^"]+)"\s*:/g
const PNPM_VERBS = new Set(['run'])

function packageBins(): Set<string> {
  const manifest = JSON.parse(readFileSync(path.join(REPO_ROOT, 'package.json'), 'utf8')) as { bin: Record<string, string> }
  return new Set(Object.keys(manifest.bin))
}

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

const BINS = packageBins()
const INIT_SCRIPTS = scriptsInitWrites()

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
    expect(CONSUMER_COMMANDS.length).toBeGreaterThan(0)
    expect(CONSUMER_COMMANDS.flatMap(unresolved)).toEqual([])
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
    expect(CONSUMER_COMMANDS).toContain(cardDecisionCommandOf(1))
    expect(CONSUMER_COMMANDS).toContain(consumerDecisionCommand('<decision>'))
    expect(CONSUMER_COMMANDS).toContain(OWNER_ANSWER_START)
    expect(CONSUMER_COMMANDS).toContain(MIKO_START)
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

  it('a decision bound to no card prints the general-decision form of the answer bin', () => {
    expect(consumerDecisionCommand('allow-live merge')).toBe(`${OWNER_ANSWER_START} ${GENERAL_DECISION_TARGET} "allow-live merge"`)
  })

  it('the sources that open those owner waits take their command from the list', () => {
    expect(sourceOf('scripts/nodes/restart/role.ts')).toContain('miko: MIKO_START')
    expect(sourceOf('scripts/supervisor/release-waits.ts')).toContain('command: OWNER_ANSWER_START')
    expect(sourceOf('scripts/policy/decisions/decisions.ts')).toContain('return consumerDecisionCommand(words, cards)')
  })
})
