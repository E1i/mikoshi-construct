import type { WitnessField } from '../../../src/card/witness-fields.js'
import type { JournalledIntake } from '../../../src/commands/intake/admit.js'
import type { CardAdmissionsPort, CardEventPort } from '../../../src/commands/intake/index.js'
import type { BaseWitnessParts, BoundedShell } from '../../intake/base-witness.js'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import process from 'node:process'
import { afterEach, describe, expect, it } from 'vitest'
import { witnessFieldsLine } from '../../../src/card/witness-fields.js'
import { runAdmit } from '../../../src/commands/intake/admit.js'
import { runAmend } from '../../../src/commands/intake/amend.js'
import { runIntake } from '../../../src/commands/intake/index.js'
import { CARD_ADMITTED } from '../../core/events/events.js'
import { baseWitnessEnv, baseWitnessesOn, WINDOW_BASE_RUN } from '../../intake/base-witness.js'
import { signal } from '../../supervisor/signal-sent.js'

const CARD = 80
const LINE = `#${CARD} red-first [implement/runner/S/cheap/owner] · depends — · blocks —`
const GREEN = 'bash green.sh'
const RED = 'bash red.sh'
const HELD_TITLE = 'keeps the total (net) red'
const TEST_FILE = 'tests/a.test.ts'
const VITEST_STUB = 'bash vitest run'

const roots: string[] = []

afterEach(() => {
  for (const root of roots.splice(0))
    rmSync(root, { recursive: true, force: true })
})

interface World { root: string, repo: string, parking: string, journal: Map<number, JournalledIntake>, events: CardEventPort }

const BASE_FILES: Record<string, string> = {
  'green.sh': 'exit 0\n',
  'red.sh': 'exit 1\n',
  'three.sh': 'exit 3\n',
  'missing.sh': 'no-such-command-here\n',
  'slow.sh': 'sleep 30 & echo $! > "$PID_FILE"; wait\n',
  'vitest': 'exit 0\n',
  'src/a.ts': '',
  [TEST_FILE]: `describe('sums', () => {\n  it('${HELD_TITLE}', () => {})\n})\n`,
}

function world(files: Record<string, string> = BASE_FILES, published = true): World {
  const root = mkdtempSync(path.join(tmpdir(), 'base-witness-'))
  roots.push(root)
  const repo = path.join(root, 'repo')
  for (const [file, text] of Object.entries(files)) {
    mkdirSync(path.dirname(path.join(repo, file)), { recursive: true })
    writeFileSync(path.join(repo, file), text)
  }
  const git = (...args: string[]): void => void execFileSync('git', ['-C', repo, '-c', 'user.name=t', '-c', 'user.email=t@example.invalid', '-c', 'commit.gpgsign=false', ...args], { stdio: 'pipe' })
  git('init', '-q', '-b', 'main')
  git('add', '.')
  git('commit', '-q', '-m', 'base')
  if (published)
    git('update-ref', 'refs/remotes/origin/main', 'HEAD')
  const journal = new Map<number, JournalledIntake>()
  const events: CardEventPort = (event) => {
    if (event.type === CARD_ADMITTED)
      journal.set(event.cardId, { ...event.payload, ts: event.ts, event: journal.size + 1 } as JournalledIntake)
  }
  return { root, repo, parking: path.join(root, 'parking'), journal, events }
}

function witness(run: string, over: Partial<WitnessField> = {}): WitnessField {
  return { id: 'W1', run, test: null, head: 'pass', base: 'fail', proves: 'the thing is done', ...over }
}

function admissionsOf(w: World, parts: Partial<BaseWitnessParts> = {}): CardAdmissionsPort {
  return Object.assign((id: number) => w.journal.get(id) ?? null, { baseWitnesses: baseWitnessesOn({ stopGroup: signal, ...parts }) })
}

function bodyOf(field: WitnessField): string {
  return `card: ${LINE}\nbranch: feat/red-first\ntouches: src/a.ts, ${TEST_FILE}\ncontinue: stop\nwho: shift\n\nDo the thing.\n\n${witnessFieldsLine([field])}\n`
}

function optionsOf(w: World, parts: Partial<BaseWitnessParts> = {}): Omit<Parameters<typeof runAdmit>[0], 'file'> & { admissions: CardAdmissionsPort } {
  return { dir: w.repo, dryRun: false, autoConfirm: true, parkingRoot: w.parking, events: w.events, admissions: admissionsOf(w, parts), cardStates: () => new Map() }
}

function admit(w: World, field: WitnessField, parts: Partial<BaseWitnessParts> = {}): ReturnType<typeof runAdmit> {
  return runAdmit({ ...optionsOf(w, parts), file: path.join(w.parking, `${CARD}.md`), body: bodyOf(field) })
}

function whyOf(result: ReturnType<typeof runAdmit>): string {
  return result.status === 'refused' ? result.why : `not refused: ${result.status}`
}

function draft(w: World, field: WitnessField): ReturnType<typeof runIntake> {
  const card = { name: 'red-first', kind: 'implement', milestone: 'runner', size: 'S', contour: 'cheap', decision: 'owner', touches: ['src/a.ts', TEST_FILE], task: 'Do the thing.', depends: [], blocks: [], witnesses: [field] }
  const file = path.join(w.root, 'draft.json')
  writeFileSync(file, JSON.stringify({ choices: [], choicesChecked: 'the drafted paths were read', cards: [card] }))
  writeFileSync(path.join(w.root, 'taken.txt'), '1\n')
  return runIntake({ draft: file, taken: path.join(w.root, 'taken.txt'), parking: w.parking, parkingRoot: w.parking, dir: w.repo, dryRun: false, autoConfirm: true, readStdin: () => '', events: w.events, cardStates: () => new Map(), admissions: admissionsOf(w) })
}

const NEVER: BoundedShell = () => {
  throw new Error('the base run was not expected')
}

describe('a base fail witness runs on the base before admission', () => {
  it('a base fail witness that is green on the base refuses the admission and admits nothing', () => {
    const w = world()
    const result = admit(w, witness(GREEN))
    expect(whyOf(result)).toContain(`#${CARD} W1 (${GREEN}) is declared base fail and exits 0 on the base`)
    expect(whyOf(result)).toContain('declare it base pass, or name another test')
    expect(w.journal.size).toBe(0)
  })

  it('the base run carries the environment of the witness node and no mark of the window session', () => {
    const w = world()
    const window = { PATH: process.env.PATH, HOME: '/home/someone', FORCE_COLOR: '1', MIKO_WINDOW: '1', MIKO_LOOP_PID: '7', MIKO_EXIT_REQUEST: '/x', CONSTRUCT_WINDOW_SHARD: 's1', CONSTRUCT_CARD: '9', CONSTRUCT_CARD_SIZE: 'M', CLAUDECODE: '1', CLAUDE_CODE_SESSION_ID: 'abc', ANTHROPIC_MODEL: 'any' }
    expect(baseWitnessEnv(window)).toEqual({ PATH: process.env.PATH, HOME: '/home/someone', NO_COLOR: '1', CI: 'true' })
    const seen = path.join(w.root, 'env')
    const field = witness(`env > ${seen}; exit 1`)
    expect(admissionsOf(w, { env: () => baseWitnessEnv(window) }).baseWitnesses!([{ card: CARD, field }], w.repo)).toBeNull()
    const lines = readFileSync(seen, 'utf8').split('\n')
    expect(lines).toEqual(expect.arrayContaining(['CI=true', 'NO_COLOR=1']))
    expect(lines.filter(line => /^(?:MIKO_|CLAUDE|ANTHROPIC_|CONSTRUCT_|FORCE_COLOR)/.test(line))).toEqual([])
  })

  it('a witness red on the base is admitted, and the run leaves no tree behind', () => {
    const w = world()
    expect(admit(w, witness(RED)).status).toBe('admitted')
    expect(execFileSync('git', ['-C', w.repo, 'worktree', 'list'], { encoding: 'utf8' }).trim().split('\n')).toHaveLength(1)
  })

  it('a draft goes the same way as --admit', () => {
    const w = world()
    const refused = draft(w, witness(GREEN))
    expect(refused).toMatchObject({ status: 'refused', refusal: 'invalid', detail: [expect.stringContaining('exits 0 on the base')] })
    expect(w.journal.size).toBe(0)
    expect(draft(w, witness(RED)).status).toBe('written')
  })

  it('an amend that changes a witness runs it, and one that leaves the witnesses alone does not', () => {
    const w = world()
    expect(admit(w, witness(RED)).status).toBe('admitted')
    const before = w.journal.get(CARD)
    const changed = runAmend({ ...optionsOf(w), card: `#${CARD}`, flags: { witness: `W1=${JSON.stringify(witness(GREEN))}` } })
    expect(changed.status === 'refused' || changed.status === 'ownerWait').toBe(true)
    const added = runAdmit({ ...optionsOf(w), file: path.join(w.parking, `${CARD}.md`), body: bodyOf(witness(RED)).replace(witnessFieldsLine([witness(RED)]), witnessFieldsLine([witness(RED), witness(GREEN, { id: 'W2' })])) })
    expect(whyOf(added)).toContain(`#${CARD} W2 (${GREEN})`)
    expect(w.journal.get(CARD)).toBe(before)
    expect(runAmend({ ...optionsOf(w, { shell: NEVER }), card: `#${CARD}`, flags: { note: 'A word more.' } }).status).toBe('admitted')
  })

  it('a base pass witness is not run', () => {
    expect(admit(world(), witness(GREEN, { base: 'pass' }), { shell: NEVER }).status).toBe('admitted')
  })

  it('a witness whose test the base does not hold is red by absence and does not run', () => {
    const { repo } = world()
    const run = baseWitnessesOn({ stopGroup: signal, shell: NEVER })
    expect(run([{ card: CARD, field: witness(`${VITEST_STUB} tests/new.test.ts`, { test: 'anything' }) }], repo)).toBeNull()
    expect(run([{ card: CARD, field: witness(`${VITEST_STUB} ${TEST_FILE}`, { test: 'a test nobody wrote' }) }], repo)).toBeNull()
  })

  it('a new title with an apostrophe is red by absence though the base holds its first words', () => {
    const { repo } = world({ ...BASE_FILES, [TEST_FILE]: `it('the owner is named', () => {})\n` })
    const field = witness(`${VITEST_STUB} ${TEST_FILE}`, { test: 'the owner\'s word is kept' })
    expect(baseWitnessesOn({ stopGroup: signal, shell: NEVER })([{ card: CARD, field }], repo)).toBeNull()
  })

  it.each([
    ['in double quotes', `it("the owner's word is kept", () => {})\n`],
    ['escaped in single quotes', `it('the owner\\'s word is kept', () => {})\n`],
  ])('a title with an apostrophe the base holds is run: %s', (_how, source) => {
    const { repo } = world({ ...BASE_FILES, [TEST_FILE]: source })
    const field = witness(`${VITEST_STUB} ${TEST_FILE}`, { test: 'the owner\'s word is kept' })
    expect(baseWitnessesOn({ stopGroup: signal })([{ card: CARD, field }], repo)).toContain('exits 0 on the base')
  })

  it('a double-quoted title with escaped quotes the base holds is run', () => {
    const { repo } = world({ ...BASE_FILES, [TEST_FILE]: `it('the "owner" word', () => {})\n` })
    const field = witness(`${VITEST_STUB} ${TEST_FILE} -t "the \\"owner\\" word"`)
    expect(baseWitnessesOn({ stopGroup: signal })([{ card: CARD, field }], repo)).toContain('exits 0 on the base')
  })

  it('a new double-quoted title with escaped quotes is red by absence and does not run', () => {
    const { repo } = world()
    const field = witness(`${VITEST_STUB} ${TEST_FILE} -t "the \\"owner\\" word"`)
    expect(baseWitnessesOn({ stopGroup: signal, shell: NEVER })([{ card: CARD, field }], repo)).toBeNull()
  })

  it('a new title with regex characters is red by absence and does not run', () => {
    const { repo } = world()
    const field = witness(`${VITEST_STUB} ${TEST_FILE}`, { test: 'keeps the sum (net)' })
    expect(baseWitnessesOn({ stopGroup: signal, shell: NEVER })([{ card: CARD, field }], repo)).toBeNull()
  })

  it.each([`'keeps.*total'`, `"keeps.*total"`, `'keeps the \\w+'`])('a pattern in the run of the witness is run and not read as a title: %s', (pattern) => {
    const w = world()
    expect(whyOf(admit(w, witness(`${VITEST_STUB} ${TEST_FILE} -t ${pattern}`)))).toContain('exits 0 on the base')
    expect(w.journal.size).toBe(0)
  })

  it('a pattern that selects no test on the base is red by absence', () => {
    const w = world({ ...BASE_FILES, vitest: 'echo "the name filter /new/ matched no test"; exit 1\n' })
    expect(admit(w, witness(`${VITEST_STUB} ${TEST_FILE} -t 'new.*total'`)).status).toBe('admitted')
  })

  it.each([HELD_TITLE, `sums ${HELD_TITLE}`])('a test the base holds is run whatever its title carries: %s', (test) => {
    const run = baseWitnessesOn({ stopGroup: signal })
    expect(run([{ card: CARD, field: witness(`${VITEST_STUB} ${TEST_FILE}`, { test }) }], world().repo)).toContain('exits 0 on the base')
  })

  it.each([`sums ${HELD_TITLE}`, 'case 1'])('a table in the test file hides no test the base holds: %s', (test) => {
    const w = world({ ...BASE_FILES, [TEST_FILE]: `${BASE_FILES[TEST_FILE]}it.each([1])('case %i', () => {})\n` })
    expect(whyOf(admit(w, witness(`${VITEST_STUB} ${TEST_FILE}`, { test })))).toContain('exits 0 on the base')
    expect(w.journal.size).toBe(0)
  })

  it.each([
    ['the filter reporter fails the run', 'echo "the name filter /new/ matched no test"; exit 1\n'],
    ['every test is skipped', 'echo "      Tests  3 skipped (3)"; exit 0\n'],
  ])('a new test beside a table is red by absence once its filter selects nothing on the base: %s', (_how, vitest) => {
    const w = world({ ...BASE_FILES, vitest, [TEST_FILE]: `it.each([1])('case %i', () => {})\n` })
    expect(admit(w, witness(`${VITEST_STUB} ${TEST_FILE}`, { test: 'a test nobody wrote' })).status).toBe('admitted')
  })

  it('a run stopped by its budget names the command with a longer one', () => {
    const shell: BoundedShell = () => ({ status: null, output: '', timedOut: true })
    const why = baseWitnessesOn({ ...WINDOW_BASE_RUN, stopGroup: signal, shell })([{ card: CARD, field: witness(RED) }], world().repo)
    expect(why).toContain('did not finish within 2 min')
    expect(why).toContain('pnpm intake --amend')
  })

  it('a filter that matches no test on the base is no verdict', () => {
    const w = world({ ...BASE_FILES, vitest: 'echo "No test files found, exiting with code 1"; exit 1\n' })
    const why = baseWitnessesOn({ stopGroup: signal })([{ card: CARD, field: witness(`${VITEST_STUB} ${TEST_FILE}`, { test: HELD_TITLE }) }], w.repo)
    expect(why).toContain('matched no test on the base')
    expect(why).toContain('no verdict on the base')
  })

  it('a stated exit is held to the exit the base gives', () => {
    const { repo } = world()
    const run = baseWitnessesOn({ stopGroup: signal })
    expect(run([{ card: CARD, field: witness('bash three.sh', { base: 'exit:3' }) }], repo)).toBeNull()
    expect(run([{ card: CARD, field: witness('bash three.sh', { base: 'exit:4' }) }], repo)).toContain('exits 3 on the base')
  })

  it('a command that is not there is no verdict and admits nothing', () => {
    const w = world()
    expect(whyOf(admit(w, witness('bash missing.sh')))).toContain('no verdict on the base')
    expect(w.journal.size).toBe(0)
  })

  it('a run past its budget is stopped with everything it started, and is no verdict', () => {
    const w = world()
    const pidFile = path.join(w.root, 'pid')
    const why = baseWitnessesOn({ stopGroup: signal, budgetMs: 1500, env: () => ({ ...baseWitnessEnv(), PID_FILE: pidFile }) })([{ card: CARD, field: witness('bash slow.sh') }], w.repo)
    expect(why).toContain('did not finish within 1 min')
    expect(why).toContain('no verdict on the base')
    const pid = Number(readFileSync(pidFile, 'utf8'))
    expect(() => process.kill(pid, 0)).toThrow()
  })

  it('a base that is not there is no verdict', () => {
    const w = world(BASE_FILES, false)
    expect(whyOf(admit(w, witness(RED)))).toContain('holds no origin/main')
    expect(w.journal.size).toBe(0)
  })

  it('a failed install on the base is no verdict', () => {
    const w = world({ ...BASE_FILES, 'pnpm-lock.yaml': '' })
    const shell: BoundedShell = command => ({ status: command.startsWith('pnpm install') ? 1 : 0, output: 'registry unreachable', timedOut: false })
    const why = whyOf(admit(w, witness(RED), { shell }))
    expect(why).toContain('pnpm install --frozen-lockfile failed on the base')
    expect(why).toContain('registry unreachable')
    expect(why).toContain('no verdict on the base')
  })

  it('a refusal quotes the last line the command printed', () => {
    const w = world({ ...BASE_FILES, 'pnpm-lock.yaml': '' })
    const bin = path.join(w.root, 'bin')
    mkdirSync(bin)
    writeFileSync(path.join(bin, 'pnpm'), '#!/bin/sh\necho registry unreachable >&2\nexit 1\n', { mode: 0o755 })
    const why = whyOf(admit(w, witness(RED), { env: () => ({ ...baseWitnessEnv(), PATH: `${bin}:${process.env.PATH}` }) }))
    expect(why).toContain('(registry unreachable)')
  })

  it('one command declared by several cards runs once', () => {
    const w = world()
    const ran: string[] = []
    const shell: BoundedShell = (command) => {
      ran.push(command)
      return { status: 1, output: '', timedOut: false }
    }
    expect(baseWitnessesOn({ stopGroup: signal, shell })([{ card: 1, field: witness(RED) }, { card: 2, field: witness(RED) }], w.repo)).toBeNull()
    expect(ran).toEqual([RED])
    expect(existsSync(path.join(w.repo, 'red.sh'))).toBe(true)
  })
})
