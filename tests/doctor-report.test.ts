import type { AttachedReport, CheckVerdict, ClaimPlacement, DoctorResult, MarkerReading } from '../src/commands/doctor/index.js'
import type { SelectedPath, StoppingFinding } from '../src/model/path.js'
import type { ThemeName } from '../src/ui/theme.js'
import { describe, expect, it } from 'vitest'
import { NO_HARNESS_READING } from '../src/commands/doctor/harness.js'
import { DOCTOR_EXIT, doctorJson, printDoctor } from '../src/commands/doctor/index.js'
import { CHAIN_STAGES } from '../src/model/path.js'
import { createUi } from '../src/ui/console.js'
import { LORE, PLAIN_LORE } from '../src/ui/lore/index.js'
import { resolveTheme } from '../src/ui/theme.js'
import { READS_AS_A_VERDICT } from './lore-vocabulary.js'

const YOU_ARE_HERE_LINE = /^[ \t]*(?:YOU ARE HERE|You are here): \S/
const STOPPING_FINDINGS: StoppingFinding[] = [
  { state: 'unsupported', doesNotHold: ['.github/workflows/ci.yml'] },
  { state: 'unknown', reason: 'unevaluable', unevaluable: ['.github/workflows/ci.yml'] },
  { state: 'unknown', reason: 'no-fact-named' },
]
const EMOJI = /[\u2600-\u27BF\u2B00-\u2BFF\u{1F000}-\u{1FAFF}]/u
const LORE_VOCABULARY = ['GLITCH', 'FLATLINED', 'CONSTRUCT STABLE', 'SOULKILLER', 'Netrunner', 'ARASAKA', 'ENFORCEMENT TRACE', 'STANDING HYPOTHESES', 'YOU ARE HERE', 'NOTHING HERE IS EXECUTED']

const DEFAULT_CLIENT: DoctorResult['client'] = { kind: 'read', name: 'claude', from: 'default', model: 'auto', modelFrom: 'default', file: '/machine/clients.json' }

function result(overrides: Partial<DoctorResult> = {}): DoctorResult {
  return {
    ok: true,
    missingFiles: [],
    movedFiles: [],
    modifiedFiles: [],
    unreadableFiles: [],
    missingDiscovery: [],
    provenance: [],
    harness: { command: 'pnpm run quality', state: 'checked' },
    harnessProblems: [],
    uncollectedTests: [],
    warnings: [],
    checks: [
      { id: 'lint-policy', claimId: 'lint-policy', level: 'L3', state: 'held', authoredBy: 'construct', mechanism: 'scripts/tests/lint/syntax-policy.test.ts asserts the restrictions the lint policy declares' },
      { id: 'ci', claimId: 'every-change-passes-the-harness', level: 'L3', state: 'held', authoredBy: 'construct', mechanism: '.github/workflows/ci.yml runs pnpm run quality on every pull request and push to main' },
    ],
    hypotheses: [
      { hypothesisId: 'a-pnpm-workspace', statement: 'This repository is a pnpm workspace', baseSha: '9f1c2a0e4b7d8c6a5f3e2d1c0b9a8f7e6d5c4b3a', evidenceClean: true, state: 'held' },
    ],
    youAreHere: { at: 'stop', stop: { claimId: 'lint-policy', stage: 'verification', state: 'unsupported', doesNotHold: ['scripts/tests/lint/syntax-policy.test.ts'] } },
    notCarried: [],
    versionGap: { materializedBy: '0.1.0', readBy: '0.2.0', pending: 0 },
    unknownClients: [],
    client: DEFAULT_CLIENT,
    ...overrides,
  }
}

function render(value: DoctorResult | AttachedReport | null, theme: ThemeName = 'plain'): { output: string, code: number } {
  const lines: string[] = []
  const ui = createUi(resolveTheme({ plain: theme === 'plain', johnny: theme === 'johnny' }), text => lines.push(text))
  const code = printDoctor(ui, value)
  // eslint-disable-next-line no-control-regex
  return { output: lines.join('').replaceAll(/\[[\d;]*m/g, ''), code }
}

function nonEmptyLines(output: string): string[] {
  return output.split('\n').filter(line => line.trim() !== '')
}

describe('the doctor report', () => {
  for (const theme of ['plain', 'arasaka', 'johnny'] as const) {
    it(`ends with exactly one you-are-here line in the ${theme} theme`, () => {
      const { output } = render(result(), theme)
      expect(nonEmptyLines(output).at(-1)).toMatch(YOU_ARE_HERE_LINE)
      expect(nonEmptyLines(output).filter(line => YOU_ARE_HERE_LINE.test(line))).toHaveLength(1)
    })
  }

  it('names the claim and the stage where the chain stops, taking both from the model', () => {
    const line = nonEmptyLines(render(result()).output).at(-1) ?? ''
    expect(line).toContain('lint-policy')
    expect(line).toContain('verification')
    expect(line).toContain('unsupported')
  })

  it('reads a stopped chain as a state and never as a verdict, in every stage and state it can report', () => {
    for (const stage of CHAIN_STAGES) {
      for (const finding of STOPPING_FINDINGS) {
        for (const theme of ['plain', 'arasaka', 'johnny'] as const) {
          const line = nonEmptyLines(render(result({ youAreHere: { at: 'stop', stop: { claimId: 'lint-policy', stage, ...finding } } }), theme).output).at(-1) ?? ''
          expect(line).toMatch(YOU_ARE_HERE_LINE)
          expect(line).toContain(stage)
          expect(line).toContain(finding.state)
          expect(line).not.toMatch(READS_AS_A_VERDICT)
        }
      }
    }
  })

  it('names every check and says when no chain stops', () => {
    const { output } = render(result({ youAreHere: { at: 'no-stop' } }))
    for (const check of result().checks)
      expect(output).toContain(check.id)
    expect(nonEmptyLines(output).at(-1)).toContain('no claim stops before the end of its chain')
    expect(nonEmptyLines(output).filter(line => YOU_ARE_HERE_LINE.test(line))).toHaveLength(1)
  })

  it('states the boundary it reports from, since it runs nothing it could prove the harness with', () => {
    const { output } = render(result())
    expect(output).toContain('doctor executes nothing from the repository it inspects')
    expect(output).toContain('does not speak about whether the harness passes')
  })

  it('names the recorded tests the runner never collects, without changing the exit code', () => {
    const { output, code } = render(result({ uncollectedTests: ['tests/harness.test.ts'] }))
    expect(output).toContain('tests/harness.test.ts')
    expect(code).toBe(0)
  })

  it('names a file it could not read with the cause beside it, and separately from the missing ones', () => {
    const { output, code } = render(result({
      ok: false,
      unreadableFiles: ['tests/harness.test.ts (EISDIR: illegal operation on a directory, read)'],
      missingFiles: ['AGENTS.md'],
    }))
    expect(output).toContain('tests/harness.test.ts (EISDIR: illegal operation on a directory, read)')
    expect(output).toContain('neither missing nor modified')
    expect(code).toBe(1)
  })

  it('names every reading it computed, not only the markers still reading back what discovery wrote, above the you-are-here line and without changing the exit code', () => {
    const provenance: MarkerReading[] = [
      { marker: 'product', file: 'AGENTS.md', authorship: 'construct' },
      { marker: 'module-map', file: 'AGENTS.md', authorship: 'owner' },
      { marker: 'composition', file: 'architecture/composition', authorship: 'unreadable' },
      { marker: 'commands', file: 'AGENTS.md', authorship: 'unrecorded' },
    ]
    const { output, code } = render(result({ provenance }))
    expect(output).toContain('product')
    expect(output).toContain('module-map')
    expect(output).toContain('architecture/composition')
    expect(output).toContain(PLAIN_LORE.noProvenanceRecorded(1))
    expect(nonEmptyLines(output).at(-1)).toMatch(YOU_ARE_HERE_LINE)
    expect(code).toBe(0)
  })

  it('names a marker the owner has edited even when no marker still reads as the construct\'s own', () => {
    const provenance: MarkerReading[] = [{ marker: 'product', file: 'AGENTS.md', authorship: 'owner' }]
    const { output } = render(result({ provenance }))
    expect(output).toContain('Discovery provenance')
    expect(output).toContain('product')
    expect(output).toContain(PLAIN_LORE.ownerAuthored(1))
  })

  it('says nothing about provenance only when there is no marker to read at all', () => {
    expect(render(result({ provenance: [] })).output).not.toContain('Discovery provenance')
  })

  it('names the version gap and the paths a sync would write, above the you-are-here line and without changing the exit code', () => {
    const { output, code } = render(result({ versionGap: { materializedBy: '0.1.0', readBy: '0.2.0', pending: 3 } }))
    expect(output).toContain('Materialized by construct 0.1.0, read by 0.2.0.')
    expect(output).toContain('3 recorded paths a sync would add or update')
    expect(nonEmptyLines(output).at(-1)).toMatch(YOU_ARE_HERE_LINE)
    expect(code).toBe(0)
  })

  it('says the gap cannot be established rather than counting nothing when the replay could not run', () => {
    const { output, code } = render(result({ versionGap: { materializedBy: '0.1.0', readBy: '0.2.0', pending: null } }))
    expect(output).toContain('cannot be established')
    expect(code).toBe(0)
  })

  it('carries no emoji and no lore vocabulary with --plain', () => {
    const { output } = render(result({
      missingFiles: ['AGENTS.md'],
      missingDiscovery: ['product'],
      uncollectedTests: ['tests/harness.test.ts'],
      provenance: [{ marker: 'product', file: 'AGENTS.md', authorship: 'construct' }],
      modifiedFiles: ['CLAUDE.md'],
      warnings: ['node-frontend: `tsc --noEmit` does not see `.vue` components'],
      versionGap: { materializedBy: '0.1.0', readBy: '0.2.0', pending: 2 },
      ok: false,
    }))
    expect(output).not.toMatch(EMOJI)
    for (const word of LORE_VOCABULARY)
      expect(output).not.toContain(word)
  })

  it('exits 1 only for a missing baseline file, a broken harness or a missing construct.json', () => {
    expect(render(result()).code).toBe(0)
    expect(render(result({ youAreHere: { at: 'stop', stop: { claimId: 'lint-policy', stage: 'enforcement', state: 'unsupported', doesNotHold: ['eslint.config.mjs'] } } })).code).toBe(0)
    expect(render(result({ missingDiscovery: ['product'], modifiedFiles: ['CLAUDE.md'] })).code).toBe(0)
    expect(render(result({ ok: false, missingFiles: ['AGENTS.md'] })).code).toBe(1)
    expect(render(result({ ok: false, harnessProblems: ['package.json has no "quality" script (harness command is "pnpm run quality")'] })).code).toBe(1)
    expect(render(null).code).toBe(1)
  })
})

describe('the client of this checkout in the report', () => {
  for (const [from, words] of [['machine', 'machine file'], ['repository', 'construct.json'], ['default', 'the default']] as const) {
    it(`names the client and that it comes from the ${from}, with the command that changes it`, () => {
      const { output, code } = render(result({ client: { kind: 'read', name: 'some-client', from, model: 'auto', modelFrom: 'default', file: '/machine/clients.json' } }))
      const line = nonEmptyLines(output).find(candidate => candidate.includes('some-client'))
      expect(line).toContain(words)
      expect(line).toContain('construct client')
      expect(code).toBe(0)
    })
  }

  it('says that no session starts when the record is refused, with the reason and no move of the exit code', () => {
    const { output, code } = render(result({ client: { kind: 'refused', reason: 'the machine file /machine/clients.json is refused: checkouts[/a].modle is not a field' } }))
    expect(output).toContain('No session starts here')
    expect(output).toContain('checkouts[/a].modle')
    expect(code).toBe(0)
  })

  it('an unknown client is cured by the command and by no edit of construct.json', () => {
    const { output } = render(result({ unknownClients: ['some-client'] }))
    expect(output).toContain('construct client --id <id>')
    expect(output).not.toContain('client branch of construct.json')
  })
})

describe('a verdict that is not held cannot be rendered without what it knows', () => {
  const MECHANISM = 'the mechanism the claim expects'

  for (const [theme, lore] of [['arasaka', LORE], ['plain', PLAIN_LORE]] as const) {
    it(`takes the facts as a required argument of the ${theme} readings that have them`, () => {
      expect(lore.verdictUnsupported).toHaveLength(2)
      expect(lore.verdictUnevaluable).toHaveLength(2)
      expect(lore.verdictHeld).toHaveLength(1)
      expect(lore.verdictNothingNamed).toHaveLength(1)

      // @ts-expect-error an unsupported reading without the facts that no longer match does not compile
      expect(() => lore.verdictUnsupported(MECHANISM)).toThrow()
      // @ts-expect-error an unsupported reading over no fact at all does not compile
      expect(() => lore.verdictUnsupported(MECHANISM, [])).not.toThrow()
      // @ts-expect-error a reading of what could not be evaluated names the fact it could not read
      expect(() => lore.verdictUnevaluable(MECHANISM)).toThrow()
    })
  }

  it('cannot describe an unsupported verdict without those facts in the verdict\'s own type', () => {
    // @ts-expect-error a verdict claims unsupported only with the facts that justify it
    const withoutFacts: CheckVerdict = { id: 'ci', claimId: 'ci', level: 'L3', authoredBy: 'construct', mechanism: MECHANISM, state: 'unsupported' }
    const withFacts: CheckVerdict = { ...withoutFacts, state: 'unsupported', doesNotHold: ['.github/workflows/ci.yml'] }

    expect(render(result({ checks: [withFacts], youAreHere: { at: 'no-stop' } })).output).toContain('.github/workflows/ci.yml')
  })
})

interface StoppedLineExpectation {
  stop: SelectedPath
  says: string[]
  omits: string[]
}

const STOPPED_LINES: Record<string, StoppedLineExpectation> = {
  'one fact that stopped matching': {
    stop: { claimId: 'harness-steps', stage: 'enforcement', state: 'unsupported', doesNotHold: ['package.json'] },
    says: ['harness-steps', 'enforcement', 'unsupported', 'package.json', 'no longer matches'],
    omits: ['more'],
  },
  'several facts, one named and the rest counted': {
    stop: { claimId: 'harness-steps', stage: 'enforcement', state: 'unsupported', doesNotHold: ['package.json', '.github/workflows/ci.yml', 'eslint.config.mjs'] },
    says: ['package.json', 'no longer matches', 'and 2 more'],
    omits: ['.github/workflows/ci.yml', 'eslint.config.mjs'],
  },
  'a stage that could not be read, which names what it could not read and blames nothing': {
    stop: { claimId: 'harness-steps', stage: 'verification', state: 'unknown', reason: 'unevaluable', unevaluable: ['.github/workflows/ci.yml'] },
    says: ['harness-steps', 'verification', 'unknown', 'could not be read', '.github/workflows/ci.yml'],
    omits: ['no longer matches', 'unsupported'],
  },
  'a stage with no fact named under it': {
    stop: { claimId: 'harness-steps', stage: 'verification', state: 'unknown', reason: 'no-fact-named' },
    says: ['harness-steps', 'verification', 'unknown', 'no fact is named under it'],
    omits: ['no longer matches'],
  },
}

const NO_PATH_LINES: Record<string, { placement: ClaimPlacement, line: string }> = {
  'no model at all': { placement: { at: 'no-model' }, line: 'You are here: nowhere to place you — there is no construct.model.json, so nothing is known about claims' },
  'a model carrying no claim': { placement: { at: 'no-claim' }, line: 'You are here: construct.model.json carries no claim, so there is none to place' },
  'a model whose every chain holds': { placement: { at: 'no-stop' }, line: 'You are here: no claim stops before the end of its chain' },
}

describe('the you-are-here line names the fact that stopped matching', () => {
  for (const [situation, expectation] of Object.entries(STOPPED_LINES)) {
    it(`names ${situation}, in the line itself and not only in the verdict above it`, () => {
      const line = nonEmptyLines(render(result({ youAreHere: { at: 'stop', stop: expectation.stop } })).output).at(-1) ?? ''
      for (const said of expectation.says)
        expect(line, said).toContain(said)
      for (const omitted of expectation.omits)
        expect(line, omitted).not.toContain(omitted)
      expect(line).not.toMatch(READS_AS_A_VERDICT)
    })
  }

  for (const [situation, expectation] of Object.entries(NO_PATH_LINES)) {
    it(`leaves the line for ${situation} exactly as it reads`, () => {
      expect(nonEmptyLines(render(result({ youAreHere: expectation.placement })).output).at(-1)).toBe(expectation.line)
    })
  }

  for (const [theme, lore] of [['arasaka', LORE], ['plain', PLAIN_LORE]] as const) {
    it(`takes the facts as a required argument of the stopped ${theme} line, so a stop without one cannot be written`, () => {
      expect(lore.youAreHereUnsupported).toHaveLength(3)
      expect(lore.youAreHereUnevaluable).toHaveLength(3)
      expect(lore.youAreHereNothingNamed).toHaveLength(2)

      // @ts-expect-error a stopped line reading unsupported without the facts that no longer match does not compile
      expect(() => lore.youAreHereUnsupported('harness-steps', 'enforcement')).toThrow()
      // @ts-expect-error a stopped line over no fact at all does not compile
      expect(() => lore.youAreHereUnsupported('harness-steps', 'enforcement', [])).not.toThrow()
    })
  }
})

describe('an attached repository whose record names no harness', () => {
  const versions = { client: DEFAULT_CLIENT, attachedVersion: null, installedVersion: '1.0.0', carriers: 'unknown' } as const
  const none: AttachedReport = { state: 'attached', harness: NO_HARNESS_READING, ...versions }

  for (const theme of ['plain', 'arasaka', 'johnny'] as const) {
    it(`says plainly in the ${theme} theme that the harness is not covered, and names no command`, () => {
      const { output, code } = render(none, theme)
      expect([PLAIN_LORE.doctorAttachedNoHarness, LORE.doctorAttachedNoHarness].some(line => output.includes(line))).toBe(true)
      expect(output.toLowerCase()).toContain('not covered')
      expect(output).not.toContain('Harness `')
      expect(code).toBe(DOCTOR_EXIT.ok)
    })
  }

  it('keeps the --json keys of an attached report, with no command and the state none', () => {
    expect(doctorJson(none)).toMatchObject({ state: 'attached', harness: { command: null, state: 'none' } })
  })

  it('still reads a named harness by its command', () => {
    const { output } = render({ state: 'attached', harness: { command: 'pnpm test', state: 'unknown' }, ...versions })
    expect(output).toContain(PLAIN_LORE.doctorAttachedHarness('pnpm test', 'unknown'))
    expect(output).not.toContain(PLAIN_LORE.doctorAttachedNoHarness)
  })
})
