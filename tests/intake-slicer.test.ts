import type { Buffer } from 'node:buffer'
import type { IntakeOptions, IntakeResult } from '../src/commands/intake/index.js'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { taskConflicts } from '../scripts/nodes/launch/overlap.js'
import { parseParkingFile, WINDOW_WHO } from '../src/card/parking.js'
import { TASK_FILE } from '../src/card/task-file.js'
import { INTAKE_EXIT, printIntake, readStdinToEnd, runIntake } from '../src/commands/intake/index.js'
import { createUi, silentWriter } from '../src/ui/console.js'
import { resolveTheme } from '../src/ui/theme.js'

const RETELLING = [
  'The board should show which cards wait in the parking, so the owner sees the queue without opening the folder.',
  'Then the shift should skip a card whose touches overlap an open pull request, and say which one.',
  'Last, a probe: read how the release workflow decides the version, and report what it reads.',
]

const SLICED = {
  cards: [
    { name: 'board-parking', kind: 'implement', milestone: 'runner', size: 'S', contour: 'cheap', decision: 'auto', who: 'shift', touches: ['scripts/board/**', 'tests/board/**'], task: RETELLING[0], witnesses: ['`pnpm test` shows a parked card on the board with its who'] },
    { name: 'shift-skips-open-pr', kind: 'implement', milestone: 'runner', size: 'M', contour: 'cheap', decision: 'owner', who: 'shift', touches: ['scripts/shift/shift.ts'], depends: ['board-parking'], task: RETELLING[1], witnesses: ['`pnpm test` leaves a card overlapping an open pull request with that pull request named'] },
    { name: 'release-version-probe', kind: 'probe', milestone: 'infra', size: 'S', contour: 'cheap', who: 'window', touches: ['.github/workflows/**'], task: RETELLING[2], witnesses: ['`pnpm test` reads the report naming the file and line the version is read from'] },
  ],
}

const roots: string[] = []

afterEach(() => {
  for (const root of roots.splice(0))
    rmSync(root, { recursive: true, force: true })
})

function scratch(): string {
  const root = mkdtempSync(path.join(tmpdir(), 'intake-'))
  roots.push(root)
  return root
}

function repositoryOf(root: string, cards: unknown): string {
  const repo = path.join(root, 'repo')
  mkdirSync(repo, { recursive: true })
  const touches = Array.isArray(cards) ? cards.flatMap(card => (card as { touches?: string[] }).touches ?? []) : []
  for (const entry of touches) {
    const target = path.join(repo, entry.replace(/\/\*\*$/, ''))
    mkdirSync(entry.endsWith('/**') ? target : path.dirname(target), { recursive: true })
    if (!entry.endsWith('/**'))
      writeFileSync(target, '')
  }
  return repo
}

function intake(draft: unknown, taken: string, parking: string, options: Partial<IntakeOptions> = {}, sources: Record<string, string> = {}): IntakeResult {
  const root = path.dirname(parking)
  const draftFile = path.join(root, 'draft.json')
  writeFileSync(draftFile, JSON.stringify({ choices: [], choicesChecked: 'the drafted paths were read', ...(draft as object) }))
  const repo = repositoryOf(root, typeof draft === 'object' && draft !== null && 'cards' in draft ? draft.cards : [])
  for (const [file, text] of Object.entries(sources))
    writeFileSync(path.join(repo, file), text)
  return runIntake({ draft: draftFile, taken: '-', parking, dir: repo, dryRun: false, autoConfirm: false, readStdin: () => taken, ...options })
}

function cards(result: IntakeResult) {
  if (result.status === 'refused')
    throw new Error(`refused: ${result.refusal} ${result.detail.join('; ')}`)
  return result.cards
}

function detail(result: IntakeResult): string[] {
  return result.status === 'refused' ? result.detail : []
}

function parkingCheck(root: string): string[] {
  const parking = path.join(root, 'parking')
  const parsed = readdirSync(parking).filter(file => TASK_FILE.test(file)).map(file => parseParkingFile(file, readFileSync(path.join(parking, file), 'utf8')))
  const tasks = parsed.flatMap(entry => entry.kind === 'parked' ? [entry.parked.task] : [])
  const errors = parsed.flatMap(entry => entry.kind === 'refused' ? [entry.reason] : [])
  return [...errors, ...taskConflicts(tasks)]
}

describe('intake slices a three-paragraph retelling into parking cards', () => {
  it('writes one valid card per paragraph under the next numbers free in the parking and among --taken', async () => {
    const root = scratch()
    const parking = path.join(root, 'parking')
    mkdirSync(parking)
    writeFileSync(path.join(parking, '540.md'), 'an earlier card')
    const written = cards(intake(SLICED, '530\n#523 541', parking))
    expect(written.map(card => card.file)).toEqual(['542.md', '543.md', '544.md'])
    for (const [index, card] of written.entries()) {
      const text = readFileSync(path.join(parking, card.file), 'utf8')
      expect(text).toBe(card.text)
      expect(text).toContain(RETELLING[index])
      expect(parseParkingFile(card.file, text).kind).toBe('parked')
    }
    expect(written[0]!.line).toBe('#542 board-parking [implement/runner/S/cheap/auto] · depends — · blocks #543')
    expect(written[1]!.line).toBe('#543 shift-skips-open-pr [implement/runner/M/cheap/owner] · depends #542 · blocks —')
    expect(written[2]!.line).toBe('#544 release-version-probe [probe/infra/S/cheap/none] · depends — · blocks —')
  })

  it('leaves a parking whose cards read without refusal and take disjoint touches', () => {
    const root = scratch()
    const parking = path.join(root, 'parking')
    cards(intake(SLICED, '530', parking))
    rmSync(path.join(root, 'draft.json'))
    expect(parkingCheck(root)).toEqual([])
  })

  it('prints the cards and writes nothing on a dry run', () => {
    const root = scratch()
    const parking = path.join(root, 'parking')
    const result = intake(SLICED, '1', parking, { dryRun: true })
    expect(result.status).toBe('dryRun')
    expect(existsSync(parking)).toBe(false)
  })
})

describe('intake marks what the retelling left unclear and guesses nothing silently', () => {
  const vague = { name: 'vague-card', kind: 'implement', milestone: 'black-ice', size: 'M', who: 'shift', touches: ['src/model/**'], task: 'Make the queue visible somehow.', witnesses: ['a test'], unclear: [{ field: 'milestone', reason: 'attach repository: no milestone of its own, black-ice taken from the closed list' }] }

  it('writes an unclear line per field, defaults contour to cheap with no unclear line, defaults decision, and keeps the card with the window', () => {
    const root = scratch()
    const [card] = cards(intake({ cards: [vague] }, '7', path.join(root, 'parking')))
    expect(card!.line).toBe('#8 vague-card [implement/black-ice/M/cheap/owner] · depends — · blocks —')
    expect(card!.who).toBe(WINDOW_WHO)
    expect(card!.text).toContain('who: window\n')
    expect(card!.text.split('\n').filter(line => line.startsWith('unclear: '))).toEqual([
      'unclear: milestone — attach repository: no milestone of its own, black-ice taken from the closed list',
      'unclear: witnesses — \'a test\' names no command; a witness is run by a command',
      'unclear: decision — not stated in the retelling; set to owner, so the owner merges',
    ])
    expect(parseParkingFile(card!.file, card!.text)).toMatchObject({ kind: 'parked', parked: { who: WINDOW_WHO } })
  })

  it('refuses a card whose touches, milestone or witnesses are missing, naming each, and writes nothing', () => {
    const root = scratch()
    const parking = path.join(root, 'parking')
    const { touches: _t, milestone: _m, witnesses: _w, ...missing } = vague
    const result = intake({ cards: [missing] }, '7', parking)
    expect(result).toMatchObject({ status: 'refused', refusal: 'invalid' })
    expect(detail(result)).toEqual([
      'card 1: \'milestone\' is missing; it has no default, so the retelling has to state it',
      'card 1: \'touches\' is missing; it has no default, so the retelling has to state at least one',
      'card 1: \'witnesses\' is missing; it has no default, so the retelling has to state at least one',
    ])
    expect(existsSync(parking)).toBe(false)
  })
})

describe('intake keeps the who of the draft for a seamed card a person kept whole', () => {
  const seamed = { name: 'kept-whole', kind: 'implement', milestone: 'black-ice', size: 'S', contour: 'cheap', decision: 'owner', who: 'shift', touches: ['scripts/ladder/ladder.ts', 'src/model/schema.ts', 'src/detect/index.ts', 'docs/cli.md', 'tests/a.test.ts', 'tests/b.test.ts', '.changeset/**'], task: 'Journal the verdict for the card.', witnesses: ['`pnpm test` prints the journaled verdict'] }
  const reason = 'the owner kept it whole on 2026-10-06'

  it('a seamed card without whole is held for the window', () => {
    const [card] = cards(intake({ cards: [seamed] }, '7', path.join(scratch(), 'parking')))
    expect(card!.seam).not.toEqual([])
    expect(card!.who).toBe(WINDOW_WHO)
    expect(card!.text).not.toContain('whole: ')
  })

  it('a seamed card kept whole keeps the who of the draft', () => {
    const [card] = cards(intake({ cards: [{ ...seamed, whole: reason }] }, '7', path.join(scratch(), 'parking')))
    expect(card!.seam).not.toEqual([])
    expect(card!.who).toBe('shift')
    const lines = card!.text.split('\n')
    expect(lines[lines.indexOf(card!.seam.at(-1)!) + 1]).toBe(`whole: ${reason}`)
    expect(parseParkingFile(card!.file, card!.text)).toMatchObject({ kind: 'parked', parked: { who: 'shift' } })
  })

  it('kept whole with an unclear field is still window', () => {
    const unclear = [{ field: 'size', reason: 'the retelling names no size' }]
    const [card] = cards(intake({ cards: [{ ...seamed, whole: reason, unclear }] }, '7', path.join(scratch(), 'parking')))
    expect(card!.who).toBe(WINDOW_WHO)
    expect(card!.text).toContain(`whole: ${reason}`)
  })

  it('refuses a whole that is not text', () => {
    const result = intake({ cards: [{ ...seamed, whole: true }] }, '7', path.join(scratch(), 'parking'))
    expect(detail(result)).toEqual(['card 1: \'whole\' must be text when given'])
  })
})

describe('a test rides in the slice whose change it witnesses', () => {
  const detach = { name: 'detach-no-trace-slice-2', kind: 'implement', milestone: 'black-ice', size: 'S', contour: 'cheap', decision: 'owner', who: 'shift', touches: ['docs/cli.md', '.changeset/**', 'src/commands/detach/**', 'src/ui/lore.ts', 'tests/detach.test.ts', 'architecture/detach.md', 'scripts/privacy/allowlist.ts'], task: 'Detach says the original bytes came back after a byte restore.', witnesses: ['`pnpm exec vitest run tests/detach.test.ts -t \'original bytes\'` exits 0'] }

  it('a test that witnesses a slice rides in the same slice as its code', () => {
    const [card] = cards(intake({ cards: [detach] }, '655', path.join(scratch(), 'parking'), { dryRun: true }))
    expect(card!.risk.filter(line => line.startsWith('slice: '))).toEqual([
      'slice: 1 R1 — src/commands/detach/**, tests/detach.test.ts',
      'slice: 2 R3 — docs/cli.md, .changeset/**, src/ui/lore.ts, architecture/detach.md, scripts/privacy/allowlist.ts',
    ])
  })

  it('each proposed slice carries its touches and depends on the slice that defines what it calls', () => {
    const sources = { 'src/commands/detach/index.ts': 'import { lore } from \'../../ui/lore.js\'\n', 'src/ui/lore.ts': 'export const lore = {}\n' }
    const [card] = cards(intake({ cards: [detach] }, '655', path.join(scratch(), 'parking'), { dryRun: true }, sources))
    expect(card!.risk.filter(line => line.startsWith('slice: '))).toEqual([
      'slice: 1 R1 — src/commands/detach/**, tests/detach.test.ts · depends 2',
      'slice: 2 R3 — docs/cli.md, .changeset/**, src/ui/lore.ts, architecture/detach.md, scripts/privacy/allowlist.ts',
    ])
    expect(card!.slices).toEqual([
      { touches: ['src/commands/detach/**', 'tests/detach.test.ts'], depends: [1] },
      { touches: ['docs/cli.md', '.changeset/**', 'src/ui/lore.ts', 'architecture/detach.md', 'scripts/privacy/allowlist.ts'], depends: [] },
    ])
  })

  it('refuses a card whose slices import each other, since no order of their cards holds', () => {
    const sources = { 'src/commands/detach/index.ts': 'import { lore } from \'../../ui/lore.js\'\n', 'src/ui/lore.ts': 'import { detach } from \'../commands/detach/index.js\'\n' }
    const result = intake({ cards: [detach] }, '655', path.join(scratch(), 'parking'), { dryRun: true }, sources)
    expect(detail(result)).toEqual(['detach-no-trace-slice-2: slices 1, 2 import each other, so no order of their cards holds; keep the card whole with \'whole:\' or cut the draft by hand'])
  })

  it('refuses a card whose task text names its own slices when a seam proposes others', () => {
    const task = `${detach.task}\nslice: 1 — src/commands/detach/**, tests/detach.test.ts`
    const result = intake({ cards: [{ ...detach, task }] }, '655', path.join(scratch(), 'parking'))
    expect(detail(result)).toEqual(['detach-no-trace-slice-2: the task text names its own slices and the seam proposes others; a card has one source of slicing, so cut the draft into the cards its text names, or drop the \'slice:\' lines from the task'])
  })

  it('a card a person kept whole is not refused for its own slice lines', () => {
    const task = `${detach.task}\nslice: 1 — src/commands/detach/**, tests/detach.test.ts`
    const [card] = cards(intake({ cards: [{ ...detach, task, whole: 'the owner kept it whole on 2026-10-09' }] }, '655', path.join(scratch(), 'parking'), { dryRun: true }))
    expect(card!.text).toContain('whole: the owner kept it whole on 2026-10-09')
  })

  it('an import edge between two cards adds no depends and no blocks, and notes the import in the consumer', () => {
    const consumer = { ...SLICED.cards[0], name: 'consumer', touches: ['src/b.ts'], task: 'Read a in b.' }
    const foundation = { ...SLICED.cards[0], name: 'foundation', touches: ['src/a.ts'], task: 'Export a.' }
    const sources = { 'src/a.ts': 'export const a = 1\n', 'src/b.ts': 'import { a } from \'./a.js\'\nexport const b = a\n' }
    const [first, second] = cards(intake({ cards: [consumer, foundation] }, '1', path.join(scratch(), 'parking'), { dryRun: true }, sources))
    expect(first!.line).toContain('depends — · blocks —')
    expect(second!.line).toContain('depends — · blocks —')
    expect(first!.corrections).toEqual([])
    expect(first!.who).toBe('shift')
    expect(first!.text.split('\n').filter(line => line.startsWith('import: '))).toEqual([`import: consumer imports what #${second!.id} (foundation) changes; no depends added — name it in the draft's depends if this card needs that change`])
    expect(second!.text).not.toContain('import: ')
  })

  it('takes a task text that names slices when no seam proposes any', () => {
    const task = 'Board shows the parking.\nslice: 1 — scripts/board/**'
    expect(intake({ cards: [{ ...SLICED.cards[0], task }] }, '1', path.join(scratch(), 'parking')).status).toBe('written')
  })
})

describe('intake keeps a card whole by itself where risk slices would be one change', () => {
  const sessionbind = { name: 'sessionbind', kind: 'implement', milestone: 'black-ice', size: 'XS', contour: 'cheap', decision: 'auto', who: 'shift', touches: ['architecture/security-invariants.md', 'docs/cli.md'], task: 'Bus card sessions may bind localhost.', witnesses: ['`pnpm exec vitest run tests/isolation.test.ts` exits 0'] }

  it('an XS draft with R1 and R4 touches parks as one card with whole:', () => {
    const parking = path.join(scratch(), 'parking')
    const result = intake({ cards: [sessionbind] }, '1423', parking)
    const written = cards(result)
    expect(result.status).toBe('written')
    expect(written).toHaveLength(1)
    expect(written[0]!.slices).toEqual([])
    expect(written[0]!.who).toBe('shift')
    expect(written[0]!.text).toContain('whole: intake keeps an XS card whole')
    expect(written[0]!.risk.filter(line => line.startsWith('seam: ') || line.startsWith('slice: '))).toEqual([])
    expect(readdirSync(parking).filter(file => TASK_FILE.test(file))).toEqual(['1424.md'])
  })

  it('a larger card pairing a security-invariants row with its code parks as one card with whole:', () => {
    const [card] = cards(intake({ cards: [{ ...sessionbind, size: 'S', touches: ['architecture/security-invariants.md', 'src/card/bind.ts', 'tests/card/bind.test.ts'] }] }, '1423', path.join(scratch(), 'parking')))
    expect(card!.slices).toEqual([])
    expect(card!.text).toContain('whole: intake keeps a security-invariants row and the code that changes it whole')
  })

  it('a whole the draft states is kept over the one intake would set', () => {
    const [card] = cards(intake({ cards: [{ ...sessionbind, whole: 'the owner kept it whole' }] }, '1423', path.join(scratch(), 'parking'), { dryRun: true }))
    expect(card!.text.split('\n').filter(line => line.startsWith('whole: '))).toEqual(['whole: the owner kept it whole'])
  })

  it('an S card with other R1 code and documentation is still sliced by risk', () => {
    const [card] = cards(intake({ cards: [{ ...sessionbind, size: 'S', touches: ['architecture/security-invariants.md', 'src/commands/detach/index.ts', 'docs/cli.md'] }] }, '1423', path.join(scratch(), 'parking'), { dryRun: true }))
    expect(card!.slices).toHaveLength(2)
    expect(card!.text).not.toContain('whole: ')
  })
})

describe('intake refuses what it cannot number or check', () => {
  it('refuses without --taken, since a card number is shared with pull requests and issues', () => {
    const root = scratch()
    expect(intake(SLICED, '', path.join(root, 'parking'), { taken: undefined })).toEqual({ status: 'refused', refusal: 'noTaken', detail: [] })
  })

  it('refuses a draft and --taken that both read stdin', () => {
    const root = scratch()
    expect(intake(SLICED, '', path.join(root, 'parking'), { draft: '-' }).status).toBe('refused')
  })

  it('refuses --taken text that is not numbers', () => {
    const root = scratch()
    expect(detail(intake(SLICED, '12 PR-13', path.join(root, 'parking')))).toEqual(['\'PR-13\' is not a pull request or issue number; --taken holds numbers separated by whitespace'])
  })

  it('refuses a value outside the card grammar with the grammar\'s own reason', () => {
    const root = scratch()
    const draft = { cards: [{ ...SLICED.cards[0], kind: 'fix' }] }
    expect(detail(intake(draft, '1', path.join(root, 'parking')))).toEqual(['board-parking: 2.md: card refused: kind \'fix\' is not one of implement, probe; a parked card also takes who, priority, release, tools'])
  })

  it('refuses a depends entry that names no card of the draft and is not #<id>', () => {
    const root = scratch()
    const draft = { cards: [{ ...SLICED.cards[0], depends: ['somewhere-else'] }] }
    expect(detail(intake(draft, '1', path.join(root, 'parking')))).toEqual(['board-parking: \'somewhere-else\' names no card of this draft and is not \'#<id>\''])
  })

  it('refuses an unknown key rather than dropping it', () => {
    const root = scratch()
    const draft = { cards: [{ ...SLICED.cards[0], urgency: 600 }] }
    expect(detail(intake(draft, '1', path.join(root, 'parking')))).toEqual(['card 1: unknown key \'urgency\'; the keys are name, kind, milestone, size, task, contour, decision, branch, who, continue, whole, item, touches, witnesses, depends, blocks, creates, runs, imports, number, priority, unclear'])
  })

  it('keeps the priority a draft card gives in the parking text', () => {
    const root = scratch()
    const draft = { cards: [{ ...SLICED.cards[0], priority: 'p1' }, SLICED.cards[2]] }
    const [first, second] = cards(intake(draft, '1', path.join(root, 'parking')))
    expect(first!.text.split('\n\n')[0]!.split('\n')).toContain('priority: p1')
    expect(second!.text).not.toContain('priority:')
    const parked = parseParkingFile(first!.file, readFileSync(path.join(root, 'parking', first!.file), 'utf8'))
    expect(parked.kind === 'parked' ? parked.parked.priority : null).toBe('p1')
  })

  it('refuses a name given to two cards, since depends name cards by it', () => {
    const root = scratch()
    const draft = { cards: [SLICED.cards[0], SLICED.cards[0]] }
    expect(detail(intake(draft, '1', path.join(root, 'parking')))).toEqual(['the name \'board-parking\' is given to more than one card'])
  })
})

describe('printIntake', () => {
  it('names each card and its unclear count, and exits by the result', () => {
    const lines: string[] = []
    const ui = createUi(resolveTheme({ plain: true }), line => lines.push(line))
    const written = intake({ cards: [SLICED.cards[0]] }, '1', path.join(scratch(), 'parking'))
    expect(printIntake(ui, written)).toBe(INTAKE_EXIT.written)
    expect(lines.join('\n')).toContain('#2 board-parking [implement/runner/S/cheap/')
    const undecided = intake({ cards: [{ ...SLICED.cards[0], contour: undefined, decision: undefined }] }, '1', path.join(scratch(), 'parking'), { dryRun: true })
    expect(printIntake(ui, undecided)).toBe(INTAKE_EXIT.waiting)
    expect(lines.join('\n')).toContain('#2 board-parking [implement/runner/S/cheap/owner]')
    expect(lines.join('\n')).toContain('Nothing is admitted: 1 open choice to settle first.')
    expect(lines.join('\n')).not.toContain('it stays with who')
    expect(printIntake(createUi(resolveTheme({ plain: true }), silentWriter), { status: 'refused', refusal: 'noDraft', detail: [] })).toBe(INTAKE_EXIT.refused)
  })
})

function scriptedSource(steps: Array<string | NodeJS.ErrnoException>): (buffer: Buffer) => number {
  return (buffer) => {
    const step = steps.shift()
    if (step === undefined)
      return 0
    if (typeof step !== 'string')
      throw step
    return buffer.write(step)
  }
}

function errno(code: string): NodeJS.ErrnoException {
  return Object.assign(new Error(code), { code })
}

describe('readStdinToEnd', () => {
  it('waits out an EAGAIN from a producer slower than startup and returns what it then writes', () => {
    expect(readStdinToEnd(scriptedSource([errno('EAGAIN'), '1 2']))).toBe('1 2')
  })

  it('joins every chunk up to the end of the stream', () => {
    expect(readStdinToEnd(scriptedSource(['1 ', errno('EAGAIN'), '2 ', '3']))).toBe('1 2 3')
  })

  it('throws any other read error instead of retrying it', () => {
    expect(() => readStdinToEnd(scriptedSource([errno('EBADF')]))).toThrow('EBADF')
  })
})
