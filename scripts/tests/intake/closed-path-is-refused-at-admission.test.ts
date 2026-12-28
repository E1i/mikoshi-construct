import type { JournalledIntake } from '../../../src/commands/intake/admit.js'
import type { CardAdmissionsPort, CardEventPort } from '../../../src/commands/intake/index.js'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { witnessFieldsLine } from '../../../src/card/witness-fields.js'
import { runAdmit } from '../../../src/commands/intake/admit.js'
import { runAmend } from '../../../src/commands/intake/amend.js'
import { runIntake } from '../../../src/commands/intake/index.js'
import { CARD_ADMITTED } from '../../core/events/events.js'
import { CLIENT_DIR, OWNER_PATCHED, pathsClosedToSessions } from '../../nodes/launch/sandbox-contract.js'

const CARD = 80
const SOURCE = 'src/a.ts'
const TEST_FILE = 'tests/a.test.ts'
const SKILL = `${CLIENT_DIR}/skills/intake/SKILL.md`
const NEW_SKILL = `${CLIENT_DIR}/skills/intake/NEW.md`
const SETTINGS = `${CLIENT_DIR}/settings.json`
const HOOK = `${OWNER_PATCHED}/guard.mjs`
const FIELD = { id: 'W1', run: `pnpm exec vitest run ${TEST_FILE}`, test: null, head: 'pass', base: 'fail', proves: 'the thing is done' } as const

const roots: string[] = []

afterEach(() => {
  for (const root of roots.splice(0))
    rmSync(root, { recursive: true, force: true })
})

interface World { root: string, repo: string, parking: string, journal: Map<number, JournalledIntake>, events: CardEventPort, admissions: CardAdmissionsPort, basesRun: number[] }

function world(): World {
  const root = mkdtempSync(path.join(tmpdir(), 'closed-path-'))
  roots.push(root)
  const repo = path.join(root, 'repo')
  for (const file of [SOURCE, TEST_FILE, SKILL, SETTINGS, HOOK]) {
    mkdirSync(path.dirname(path.join(repo, file)), { recursive: true })
    writeFileSync(path.join(repo, file), '')
  }
  const journal = new Map<number, JournalledIntake>()
  const events: CardEventPort = (event) => {
    if (event.type === CARD_ADMITTED)
      journal.set(event.cardId, { ...event.payload, ts: event.ts, event: journal.size + 1 } as JournalledIntake)
  }
  const basesRun: number[] = []
  const baseWitnesses = (witnesses: readonly { card: number }[]): null => {
    basesRun.push(...witnesses.map(({ card }) => card))
    return null
  }
  const admissions = Object.assign((id: number) => journal.get(id) ?? null, { baseWitnesses, closedPaths: pathsClosedToSessions })
  return { root, repo, parking: path.join(root, 'parking'), journal, events, admissions, basesRun }
}

interface CardShape { who: string, touches: readonly string[], creates?: readonly string[] }

function bodyOf({ who, touches, creates = [] }: CardShape): string {
  const created = creates.length === 0 ? '' : `creates: ${creates.join(', ')}\n`
  return `card: #${CARD} closed-path [implement/runner/S/cheap/owner] · depends — · blocks —\nbranch: feat/closed-path\ntouches: ${touches.join(', ')}\n${created}continue: stop\nwho: ${who}\n\nDo the thing.\n\n${witnessFieldsLine([FIELD])}\n`
}

function optionsOf(w: World): Omit<Parameters<typeof runAdmit>[0], 'file' | 'admissions'> & { admissions: CardAdmissionsPort } {
  return { dir: w.repo, dryRun: false, autoConfirm: true, parkingRoot: w.parking, events: w.events, admissions: w.admissions, cardStates: () => new Map() }
}

function admit(w: World, shape: CardShape): ReturnType<typeof runAdmit> {
  return runAdmit({ ...optionsOf(w), file: path.join(w.parking, `${CARD}.md`), body: bodyOf(shape) })
}

function draft(w: World, shape: CardShape): ReturnType<typeof runIntake> {
  const card = { name: 'closed-path', kind: 'implement', milestone: 'runner', size: 'S', contour: 'cheap', decision: 'owner', task: 'Do the thing.', depends: [], blocks: [], witnesses: [FIELD], ...shape }
  const file = path.join(w.root, 'draft.json')
  const taken = path.join(w.root, 'taken.txt')
  writeFileSync(file, JSON.stringify({ choices: [], choicesChecked: 'read the touches of the card', cards: [card] }))
  writeFileSync(taken, '1\n')
  return runIntake({ draft: file, taken, parking: w.parking, parkingRoot: w.parking, dir: w.repo, dryRun: false, autoConfirm: true, readStdin: () => '', events: w.events, cardStates: () => new Map(), admissions: w.admissions })
}

describe('a path closed to card sessions is refused at admission', () => {
  it('a shift card whose touches reach a path closed to card sessions is refused at admission and admits nothing', () => {
    const w = world()
    const why = `#${CARD} is not admitted: its touches or creates reach ${SKILL}, and the client lets no card session write there; take that path out, narrowing a glob that covers more, or give the card to the window with who: window`
    expect(admit(w, { who: 'shift', touches: [SOURCE, TEST_FILE, SKILL] })).toEqual({ status: 'refused', why })
    expect([w.journal.size, w.basesRun]).toEqual([0, []])
  })

  it('a window card with the same path and a shift card with an owner patched hook are admitted', () => {
    const [window, hook] = [world(), world()]
    expect(admit(window, { who: 'window', touches: [SOURCE, TEST_FILE, SKILL] }).status).toBe('admitted')
    expect(admit(hook, { who: 'shift', touches: [SOURCE, TEST_FILE, HOOK] }).status).toBe('admitted')
    expect([window.journal.size, hook.journal.size]).toEqual([1, 1])
  })

  it('a closed path among the created ones is refused, and every closed path is named', () => {
    const w = world()
    const result = admit(w, { who: 'shift', touches: [SOURCE, TEST_FILE, SETTINGS], creates: [NEW_SKILL] })
    expect(result).toEqual({ status: 'refused', why: expect.stringContaining(`reach ${SETTINGS}, ${NEW_SKILL}, and`) })
    expect(result).toEqual({ status: 'refused', why: expect.stringContaining('take those paths out') })
    expect(w.journal.size).toBe(0)
  })

  it('a draft goes the same way as --admit', () => {
    const w = world()
    expect(draft(w, { who: 'shift', touches: [SOURCE, TEST_FILE, SKILL] })).toEqual({ status: 'refused', refusal: 'invalid', detail: [expect.stringContaining(`reach ${SKILL}, and`)] })
    expect([w.journal.size, w.basesRun]).toEqual([0, []])
    expect(draft(w, { who: 'shift', touches: [SOURCE, TEST_FILE] })).toMatchObject({ status: 'written', cards: [{ who: 'shift' }] })
    expect(draft(world(), { who: 'window', touches: [SOURCE, TEST_FILE, SKILL] }).status).toBe('written')
  })

  it('an amend that brings a closed path is refused and keeps the admitted body', () => {
    const w = world()
    expect(admit(w, { who: 'shift', touches: [SOURCE, TEST_FILE] }).status).toBe('admitted')
    const before = w.journal.get(CARD)
    const amended = runAmend({ ...optionsOf(w), card: `#${CARD}`, flags: { touches: `+${SKILL}` } })
    expect(amended).toEqual({ status: 'refused', why: expect.stringContaining(`reach ${SKILL}, and`) })
    expect(w.journal.get(CARD)).toBe(before)
  })
})
