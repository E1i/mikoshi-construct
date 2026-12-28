import type { OwnerDecision } from '../../core/repositories/decision-repository.js'
import type { DecisionRow } from '../../policy/decisions/decisions.js'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { runDecisionsAdd } from '../../policy/decisions/add.js'
import { decisionsRefusals, parseDecisions, projectDecisions } from '../../policy/decisions/decisions.js'
import { decisionsDisk, lockFileOf } from '../../ports/decisions-disk.js'

const FILE = '/d/owner-decisions.md'
const NOW = new Date('2026-11-05T11:52:00Z')
const HEADER = '# Owner decisions\n\nA projection of the decisions table in the bus.\n\n'

function decisionsFile(...lines: string[]): string {
  return `${HEADER}${lines.join('\n')}\n`
}

interface Run {
  code: number
  out: string[]
  err: string[]
}

interface Hooks {
  beforeLock?: () => void
  afterRead?: () => void
  afterWrite?: () => void
  record?: (decision: OwnerDecision) => void
}

interface Shared {
  state: Record<string, string>
  recorded: OwnerDecision[]
  locked: boolean
}

function shared(state: Record<string, string>): Shared {
  return { state, recorded: [], locked: false }
}

function adder(bus: Shared, hooks: Hooks = {}): (args: string[]) => Run {
  const { state, recorded } = bus
  return (args) => {
    const out: string[] = []
    const err: string[] = []
    let firstRead = true
    let firstWrite = true
    const code = runDecisionsAdd(['--file', FILE, '--standing', ...args], {
      decisions: FILE,
      now: () => NOW,
      exists: file => file in state,
      lock: (file) => {
        hooks.beforeLock?.()
        if (bus.locked)
          return `${file}.lock is held by another decisions:add; nothing written, run it again`
        bus.locked = true
        return () => {
          bus.locked = false
        }
      },
      read: (file) => {
        const text = state[file]!
        if (file === FILE && firstRead) {
          firstRead = false
          hooks.afterRead?.()
        }
        return text
      },
      write: (file, text) => {
        state[file] = text
        if (file === FILE && firstWrite) {
          firstWrite = false
          hooks.afterWrite?.()
        }
      },
      record: (decision) => {
        hooks.record?.(decision)
        if (recorded.some(each => each.decisionId === decision.decisionId))
          throw new Error(`decision.recorded:${decision.decisionId} is already in the bus`)
        recorded.push(decision)
      },
      held: () => recorded.map(decision => decision.decisionId),
      out: line => out.push(line),
      err: line => err.push(line),
    })
    return { code, out, err }
  }
}

function refusalsOf(state: Record<string, string>): string[] {
  return decisionsRefusals(state[FILE]!)
}

function numbersIn(text: string | undefined): number[] {
  return parseDecisions(text ?? '').decisions.map(decision => decision.number)
}

const ONE = '- D-1 · 2026-11-01 ~10:00Z — [owner] one. · decisions:add'

describe('a decision number is issued once', () => {
  it('two concurrent decisions:add get different numbers', () => {
    const bus = shared({ [FILE]: decisionsFile(ONE) })
    let second: Run | null = null
    const first = adder(bus, { beforeLock: () => {
      second ??= adder(bus)(['[owner] the second, at the same instant.'])
    } })(['[owner] the first.'])
    expect(second).toMatchObject({ code: 0, err: [] })
    expect(first).toMatchObject({ code: 0, err: [] })
    expect(bus.recorded.map(decision => decision.decisionId).sort()).toEqual([2, 3])
    expect(numbersIn(bus.state[FILE])).toEqual([1, 2, 3])
    expect(bus.state[FILE]).toContain('the first.')
    expect(bus.state[FILE]).toContain('the second, at the same instant.')
    expect(refusalsOf(bus.state)).toEqual([])
  })

  it('an add that starts while another holds the lock, after its read or after its write, writes nothing and the holder issues its number alone', () => {
    for (const moment of ['afterRead', 'afterWrite'] as const) {
      const bus = shared({ [FILE]: decisionsFile(ONE) })
      let second: Run | null = null
      const first = adder(bus, { [moment]: () => {
        second ??= adder(bus)(['[owner] the second.'])
      } })(['[owner] the first.'])
      expect(first, moment).toMatchObject({ code: 0, err: [] })
      expect(second, moment).toEqual({ code: 1, out: [], err: [`[decisions] ${FILE}.lock is held by another decisions:add; nothing written, run it again`] })
      expect(bus.recorded.map(decision => decision.decisionId), moment).toEqual([2])
      expect(numbersIn(bus.state[FILE]), moment).toEqual([1, 2])
      expect(bus.locked, moment).toBe(false)
    }
  })

  it('the lock is released when the add is refused or its record fails', () => {
    const bus = shared({ [FILE]: decisionsFile(ONE) })
    expect(adder(bus)(['--supersedes', 'D-9', '[owner] nine.']).code).toBe(1)
    expect(bus.locked).toBe(false)
    expect(adder(bus, { record: () => {
      throw new Error('the bus is down')
    } })(['[owner] two.']).code).toBe(1)
    expect(bus.locked).toBe(false)
    expect(adder(bus)(['[owner] two.']).code).toBe(0)
  })
})

describe('the lock file beside the decisions file', () => {
  it('decisions:add on the real disk takes the lock file and leaves none behind', () => {
    const root = mkdtempSync(path.join(tmpdir(), 'decisions-add-lock-'))
    try {
      const file = path.join(root, 'owner-decisions.md')
      writeFileSync(file, decisionsFile(ONE))
      const seen: boolean[] = []
      const code = runDecisionsAdd(['--standing', '[owner] two.'], {
        ...decisionsDisk,
        decisions: file,
        now: () => NOW,
        write: (candidate, text) => {
          seen.push(existsSync(lockFileOf(file)))
          decisionsDisk.write(candidate, text)
        },
        record: () => {},
        out: () => {},
        err: () => {},
      })
      expect(code).toBe(0)
      expect(seen).toEqual([true])
      expect(existsSync(lockFileOf(file))).toBe(false)
      expect(numbersIn(readFileSync(file, 'utf8'))).toEqual([1, 2])
    }
    finally {
      rmSync(root, { recursive: true, force: true })
    }
  })
})

describe('a failed add restores only what it wrote', () => {
  const expired = '- D-2 · 2026-11-01 ~10:00Z — [owner] two. · until 2026-11-02T00:00Z · decisions:add'

  it('a file another writer replaced after this add wrote it is left as the other writer left it', () => {
    const bus = shared({ [FILE]: decisionsFile(ONE, expired) })
    const theirs = decisionsFile(ONE, '- D-3 · 2026-11-05 ~11:52Z — [owner] theirs. · decisions:add')
    const result = adder(bus, { record: () => {
      bus.state[FILE] = theirs
      throw new Error('decision.recorded:3 is already in the bus')
    } })(['[owner] mine.'])
    expect(result.code).toBe(1)
    expect(bus.state).toEqual({ [FILE]: theirs })
  })

  it('a file still holding what this add wrote is restored, and no other file is written', () => {
    const before = decisionsFile(ONE, expired)
    const bus = shared({ [FILE]: before })
    expect(adder(bus, { record: () => {
      throw new Error('the bus is down')
    } })(['--supersedes', 'D-1', '[owner] mine.']).code).toBe(1)
    expect(bus.state).toEqual({ [FILE]: before })
  })
})

describe('the adder replaces what the new decision supersedes and ends nothing else', () => {
  it('two records of one number leave the file together when the next decision supersedes the number', () => {
    const before = decisionsFile(
      '- D-1 · 2026-11-01 ~10:00Z — [owner] one. · decisions:add',
      '- D-2 · 2026-11-05 ~11:51Z — [owner] two a. · until 2026-11-05T11:00Z · decisions:add',
      '- D-2 · 2026-11-05 ~11:52Z — [owner] two b. · decisions:add',
    )
    const bus = shared({ [FILE]: before })
    const { state } = bus
    const add = adder(bus)

    const plain = add(['[owner] three.'])
    expect(plain.code).toBe(1)
    expect(state).toEqual({ [FILE]: before })
    expect(plain.err.join('\n')).toContain('D-2: on line 6 and line 7; a number names one decision; pnpm decisions:add --supersedes D-2 --standing "[owner] <what D-2 says now>" retires every record of D-2')

    const settled = add(['--supersedes', 'D-2', '[owner] two b, restated.'])
    expect(settled).toMatchObject({ code: 0, err: [] })
    expect(Object.keys(state)).toEqual([FILE])
    expect(numbersIn(state[FILE])).toEqual([1, 3])
    expect(refusalsOf(state)).toEqual([])

    const next = add(['[owner] four.'])
    expect(next).toMatchObject({ code: 0, err: [] })
    expect(numbersIn(state[FILE])).toEqual([1, 3, 4])
    expect(refusalsOf(state)).toEqual([])
  })

  it('a lapsed line stays in the file until the settler rebuilds it from the table', () => {
    const lapsed = '- D-2 · 2026-11-05 ~11:51Z — [owner] two. · until 2026-11-05T11:00Z · decisions:add'
    const bus = shared({ [FILE]: decisionsFile(ONE, lapsed) })
    expect(adder(bus)(['[owner] three.'])).toMatchObject({ code: 0, err: [] })
    expect(bus.state).toEqual({ [FILE]: decisionsFile(ONE, lapsed, '- D-3 · 2026-11-05 ~11:52Z — [owner] three. · standing · decisions:add') })
  })
})

describe('the rebuild of the file from the rows in force', () => {
  it('a rebuild the check refuses keeps the file and names what is refused: two lines of one number, an unmarked line after a marked one', () => {
    const file = decisionsFile(ONE)
    const row = (number: number, text: string, written: boolean): DecisionRow => ({ number, text, cards: [], release: null, standing: false, until: null, written, recordedAt: '2026-11-05T11:52:00Z' })
    const one = row(1, 'one.', true)
    const refused: [DecisionRow[], string][] = [
      [[one, row(2, 'two a.', true), row(2, 'two b.', true)], 'D-2: on line 6 and line 7; a number names one decision'],
      [[one, row(2, 'two, imported.', false)], 'D-2 on line 6: no decisions:add marker after D-1'],
    ]
    for (const [rows, why] of refused)
      expect(projectDecisions(rows, file), why).toEqual({ file, refusals: [expect.stringContaining(why)] })
  })

  it('the file holds the rows in the order of their numbers and nothing else, a held line as it stands', () => {
    const row = (number: number, tails: Partial<DecisionRow> = {}): DecisionRow => ({ number, text: `row ${number}.`, cards: [], release: null, standing: false, until: null, written: true, recordedAt: '2026-11-05T11:52:00Z', ...tails })
    const held = '- D-2 · 2026-10-01 — [owner] row 2. · supersedes D-1 · decisions:add'
    const file = decisionsFile(held, '- D-3 · 2026-10-01 — [owner] row 3, by hand. · decisions:add', '- a hand-written line', '- D-4 · 2026-10-01 — [owner] row 4, ended. · decisions:add')
    const projected = projectDecisions([row(7, { release: 'factory-0.54.0' }), row(5, { standing: true }), row(3), row(2)], file)

    expect(projected).toEqual({ refusals: [], file: decisionsFile(
      held,
      '- D-3 · 2026-11-05 ~11:52Z — [owner] row 3. · decisions:add',
      '- D-5 · 2026-11-05 ~11:52Z — [owner] row 5. · standing · decisions:add',
      '- D-7 · 2026-11-05 ~11:52Z — [owner] row 7. · release factory-0.54.0 · decisions:add',
    ) })
    expect(projectDecisions([row(7, { release: 'factory-0.54.0' }), row(5, { standing: true }), row(3), row(2)], projected.file)).toEqual(projected)
    expect(projectDecisions([row(5), row(7)], projected.file).file).toContain('row 5. · decisions:add\n')
    expect(projectDecisions([row(5), row(7)], projected.file).file).toContain('row 7. · decisions:add\n')
  })
})
