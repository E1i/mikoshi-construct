import type { Status } from '../../core/session/handoff-status.js'
import type { ProgramAnswer } from '../../ports/child-process.js'
import type { SessionReading } from '../../ports/client/contract.js'
import type { TreeKnown } from '../../ports/process/index.js'
import type { ExitReadings } from '../../window/eddies-measure.js'
import type { StopTurn, TurnAsk, TurnLoopDeps, TurnOutcome, TurnParts, TurnStart } from '../../window/turn.js'
import type { BusEvent, PendingWake, WatchDeps } from '../../window/watch.js'
import { linkSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import process from 'node:process'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { CARD_STOPPED } from '../../core/events/events.js'
import { InMemoryPrograms, processPrograms } from '../../ports/child-process.js'
import { codexAdapter } from '../../ports/client/codex/adapter.js'
import { UNREAD } from '../../window/eddies-measure.js'
import { PACKAGE_COMMANDS } from '../../window/loop.js'
import { moveAfterTurn } from '../../window/turn-watch.js'
import { coreTextFrom, coreTextIn, ENDED_WITH_NO_HANDOFF, LOOP_STARTED, NO_CORE, NO_NEW_HANDOFF, ownCardReason, ownerLineReason, RESTS, runTurn, TurnLoop, turnPrompt, WAITS_FOR_THE_OWNER, wakeReason } from '../../window/turn.js'
import { ONCE_STORE, ownerFile } from '../../window/watch-cursor-repository.js'
import { legacyCursor, readWokenSignals, readWokenStalls, rememberSignals, rememberStalls } from '../../window/watch-store.js'
import { isWatchRefusal, openOnceStore, pendingWake, stuckAlready, WOKEN_SIGNALS, WOKEN_STALLS } from '../../window/watch.js'
import { handoffReader, streamsFolderOutside } from '../../window/window-fence.js'
import { CORE_FILE } from '../../window/window-start-set.js'

const CORE = '# Window core\n\nwindow-core v8\n'
const UNRELATED = 'netwatch.tick'
const LINE = 1000
const LIMIT_TEXT = 'You have hit your usage limit.'

const roots: string[] = []

beforeEach(() => {
  vi.spyOn(console, 'error').mockImplementation(() => {})
})

afterEach(() => {
  vi.restoreAllMocks()
  for (const root of roots.splice(0))
    rmSync(root, { recursive: true, force: true })
})

function scratch(): string {
  const root = mkdtempSync(path.join(tmpdir(), 'loop-turn-'))
  roots.push(root)
  return root
}

function readingOf(over: Partial<SessionReading> = {}): SessionReading {
  return { end: 'completed', failure: null, usage: null, costUsd: null, turns: null, durationMs: null, model: null, denials: null, toolUses: [], journal: 'unreadable', lastSteps: null, contextTokens: null, clientSession: null, resultText: null, reportedUsage: null, ...over }
}

function under(over: Partial<ExitReadings> = {}): ExitReadings {
  return { ...UNREAD, context: 10, contextWarn: LINE, budgetWarned: false, ...over }
}

interface Step {
  handoff?: Status
  acts?: true
  event?: string
  types?: string
  presses?: 1 | 2
  starts?: false
  removesHandoff?: true
  cutBeforeItsName?: true
  refuses?: string
  reading?: Partial<SessionReading>
  session?: string
  core?: string
}

class World {
  readonly asked: TurnAsk[] = []
  readonly said: string[] = []
  readonly events: BusEvent[] = []
  readonly typed: string[] = []
  status: Status | null | undefined = 'CONTINUE'
  handoff = 'next task: #7 the seed\nSTATUS: CONTINUE\n'
  mtime: number | undefined = 1
  core: string | null = CORE
  role = 'role-1'
  readings: ExitReadings = under()
  ownCard: number | null = null
  acts = 0
  over = false
  exitAsked = false
  resumes = true
  now = new Date('2026-12-31T00:00:00.000Z')
  idlePolls = 0
  whileLimited: () => void = () => {}
  readonly store
  private readonly known: Set<string>
  private readonly watch: WatchDeps

  constructor(private readonly steps: Step[], private readonly whenIdle: ((world: World) => void)[] = [], readonly dir = scratch()) {
    this.watch = this.watchDeps()
    this.store = openOnceStore(dir, this.watch, Date.now)
    this.known = stuckAlready(this.watch)
  }

  publish(type: string, payload: object = { reason: 'fault' }): void {
    this.events.push({ id: this.events.length + 1, type, cardId: 7, pr: null, head: null, payload: JSON.stringify(payload), ts: this.now.toISOString() })
  }

  cursor(): number {
    return this.store.cursor().busId
  }

  async run(): Promise<number> {
    try {
      return await new TurnLoop(this.deps()).run()
    }
    finally {
      this.store.close()
    }
  }

  reasonsOf(turn: number): string {
    return /# Why this turn started\n\n([\s\S]*?)\n\n# The handoff/.exec(this.asked[turn]!.prompt)![1]!
  }

  watchDeps(): WatchDeps {
    return {
      bus: path.join(this.dir, 'bus.db'),
      heldQueues: [],
      openStore: file => new DatabaseSync(file),
      lastBusId: () => this.events.length,
      busEventsAfter: id => this.events.filter(event => event.id > id),
      observedUpTo: () => [],
      witnessedUpTo: () => [],
      deniedUpTo: () => [],
      releasedUpTo: () => [],
      windowPrs: () => new Set(),
      ownRequest: () => false,
      observedHeads: () => [],
      stalls: () => [],
      stuck: () => [],
      wokenStalls: () => new Map(),
      rememberStalls: () => {},
      wokenSignals: () => new Map(),
      rememberSignals: () => {},
      emit: async () => {},
      beforeCommit: async () => {},
      beat: () => {},
    }
  }

  private idle(): void {
    this.idlePolls++
    if (this.idlePolls < 3 || this.typed.length > 0)
      return
    this.idlePolls = 0
    const act = this.whenIdle.shift()
    if (act === undefined)
      this.over = true
    else
      act(this)
  }

  private deps(): TurnLoopDeps {
    return {
      status: () => this.status,
      handoffMtime: () => this.mtime,
      handoffText: () => this.handoff,
      handoffFile: '/h/miko.md',
      commands: PACKAGE_COMMANDS,
      coreText: () => this.core,
      roleText: () => this.role,
      roles: () => [],
      resumes: this.resumes,
      subagents: false,
      misaddressed: () => null,
      recordTurn: () => {},
      readings: () => this.readings,
      nextMove: () => moveAfterTurn(() => this.ownCard),
      busMark: () => this.acts,
      actedSince: mark => this.acts > mark,
      wake: (unsettled) => {
        const wake = pendingWake(this.store, this.watch, this.known, Date.now, undefined, unsettled)
        if (wake === undefined)
          this.idle()
        return wake
      },
      beat: () => {
        if (this.said.some(line => line.includes('the same turn starts again at')) && this.asked.length === 1)
          this.whileLimited()
      },
      ownerLines: () => this.typed.splice(0),
      exitAsked: () => this.exitAsked,
      turn: async (ask, named) => this.turn(ask, named),
      doubleCtrlC: () => this.over,
      now: () => this.now,
      say: line => void this.said.push(line),
      ended: () => {},
      pollMs: 1,
    }
  }

  private async turn(ask: TurnAsk, named: (session: string) => Promise<void>): Promise<TurnOutcome> {
    const step = this.steps[this.asked.length] ?? {}
    this.asked.push(ask)
    if (step.refuses !== undefined)
      return { kind: 'refused', reason: step.refuses }
    if (step.starts === false)
      return { kind: 'ended', session: null, cut: null, reading: readingOf({ end: 'failed', failure: 'boot error' }) }
    if (step.cutBeforeItsName)
      return { kind: 'ended', session: null, cut: 'ctrl-c', reading: readingOf({ end: 'missing' }) }
    const session = ask.session ?? step.session ?? `thread-${this.asked.length}`
    await named(session)
    if (step.handoff !== undefined) {
      this.status = step.handoff
      this.mtime = (this.mtime ?? 0) + 1
      this.handoff = `written by turn ${this.asked.length}\nSTATUS: ${step.handoff}\n`
    }
    if (step.removesHandoff)
      this.mtime = undefined
    if (step.acts)
      this.acts++
    if (step.event !== undefined)
      this.publish(step.event)
    if (step.types !== undefined)
      this.typed.push(step.types)
    if (step.core !== undefined)
      this.core = step.core
    if (step.presses === 2)
      this.over = true
    if (this.asked.length >= this.steps.length && this.whenIdle.length === 0 && this.ownCard !== null)
      this.ownCard = null
    return { kind: 'ended', session, cut: step.presses === undefined ? null : 'ctrl-c', reading: readingOf(step.reading) }
  }
}

describe('what starts a turn of a client with no hook and no wake', () => {
  it('a waking event starts the next turn and carries its line; any other event starts none', async () => {
    const world = new World([{ handoff: 'CONTINUE' }, { handoff: 'CONTINUE' }], [world => world.publish(UNRELATED), world => world.publish(CARD_STOPPED)])
    await world.run()
    expect(world.asked).toHaveLength(2)
    expect(world.reasonsOf(0)).toBe(`- ${LOOP_STARTED}`)
    expect(world.reasonsOf(1)).toContain(wakeReason(`bus ${CARD_STOPPED} card 7`))

    const unwoken = new World([{ handoff: 'CONTINUE' }, {}], [world => world.publish(UNRELATED)])
    await unwoken.run()
    expect(unwoken.asked).toHaveLength(1)
  })

  it('a typed line starts a turn, and one typed while a turn runs joins the next', async () => {
    const world = new World([{ handoff: 'CONTINUE', types: 'while it ran' }, { handoff: 'CONTINUE' }, { handoff: 'CONTINUE' }], [world => world.typed.push('while it waited')])
    await world.run()
    expect([1, 2].map(turn => world.reasonsOf(turn))).toEqual([`- ${ownerLineReason('while it ran')}`, `- ${ownerLineReason('while it waited')}`])
  })

  it('with no handoff, or one that is done or asks the owner, the loop waits before its first turn', async () => {
    for (const status of [undefined, 'DONE', 'OWNER'] as const) {
      const world = new World([{ handoff: 'DONE' }], [world => world.typed.push('go')])
      world.status = status
      await world.run()
      expect(world.reasonsOf(0), String(status)).toBe(`- ${ownerLineReason('go')}`)
    }
  })

  it('an own card with no pull request starts the next turn at once', async () => {
    const world = new World([{ handoff: 'OWNER' }, { handoff: 'CONTINUE' }])
    world.ownCard = 12
    await world.run()
    expect(world.asked).toHaveLength(2)
    expect(world.reasonsOf(1)).toBe(`- ${ownCardReason(12)}`)
  })
})

describe('the cursor of the wake', () => {
  it('a start that fails keeps the cursor, and the next loop gets the same event', async () => {
    const world = new World([{ handoff: 'CONTINUE' }, { starts: false }, { starts: false }], [world => world.publish(CARD_STOPPED)])
    expect(await world.run()).toBe(1)
    expect(world.asked.map(({ session }) => session)).toEqual([null, 'thread-1', null])
    expect(world.said.join('\n')).toContain('the turn did not start: boot error')

    const again = new World([{ handoff: 'DONE' }], [], world.dir)
    again.events.push(...world.events)
    again.status = 'OWNER'
    expect(again.cursor()).toBe(0)
    expect(await again.run()).toBe(0)
    expect(again.reasonsOf(0)).toContain(CARD_STOPPED)
  })

  it('moves once the turn that carries the event has started', async () => {
    const seen: number[] = []
    const world = new World([{ handoff: 'CONTINUE' }, { handoff: 'DONE' }], [world => world.publish(CARD_STOPPED)])
    const write = world.store.write.bind(world.store)
    vi.spyOn(world.store, 'write').mockImplementation((cursor) => {
      seen.push(world.asked.length)
      write(cursor)
    })
    await world.run()
    expect(seen).toEqual([2])
  })
})

describe('which session a turn runs in', () => {
  const twoTurns = (over: Step = {}): World => new World([{ handoff: 'CONTINUE', ...over }, { handoff: 'DONE' }], [world => world.typed.push('go on')])

  it('resumes the session under the lines with the core and the role unchanged', async () => {
    const world = twoTurns()
    await world.run()
    expect(world.asked.map(({ session }) => session)).toEqual([null, 'thread-1'])
  })

  it.each<[string, (world: World) => void, string]>([
    ['the context line crossed', world => (world.readings = under({ context: LINE })), 'context line'],
    ['the spend line crossed', world => (world.readings = under({ spent: 9, spendWarn: 9 })), 'spend line'],
    ['a context the client cannot measure', world => (world.readings = under({ context: 'unknown' })), 'unmeasured'],
    ['a changed role text', world => (world.role = 'role-2'), 'role text changed'],
    ['a changed core', world => (world.core = `${CORE}changed`), 'core'],
  ])('%s starts a new session from the handoff', async (_name, change, why) => {
    const world = new World([{ handoff: 'CONTINUE' }, { handoff: 'DONE' }], [(world) => {
      change(world)
      world.typed.push('go on')
    }])
    await world.run()
    expect(world.asked.map(({ session }) => session)).toEqual([null, null])
    expect(world.asked[1]!.prompt).toContain('written by turn 1')
    expect(world.said.join('\n')).toContain(why)
  })

  it('names an unmeasured spend as unmeasured, and the context line holds beside it', async () => {
    const world = twoTurns()
    await world.run()
    expect(world.said.join('\n')).toContain(`context 10, line ${LINE}; spend unmeasured, line unmeasured`)
  })

  it('an exit the window asked for, and a client with no resume, start a new session', async () => {
    const asked = twoTurns()
    asked.exitAsked = true
    await asked.run()
    const without = twoTurns()
    without.resumes = false
    await without.run()
    for (const world of [asked, without])
      expect(world.asked.map(({ session }) => session)).toEqual([null, null])
  })

  it('a refused resume starts a new session with the same reason, and the event is settled once', async () => {
    const world = new World([{ handoff: 'CONTINUE' }, { refuses: 'no such thread' }, { handoff: 'DONE' }], [world => world.publish(CARD_STOPPED)])
    expect(await world.run()).toBe(0)
    expect(world.asked.map(({ session }) => session)).toEqual([null, 'thread-1', null])
    expect(world.reasonsOf(2)).toBe(world.reasonsOf(1))
  })
})

describe('how the loop goes on and ends', () => {
  it('dONE ends it, OWNER waits and says so', async () => {
    const done = new World([{ handoff: 'DONE' }, {}])
    expect(await done.run()).toBe(0)
    expect(done.asked).toHaveLength(1)
    const owner = new World([{ handoff: 'OWNER' }, { handoff: 'DONE' }], [world => world.typed.push('the answer')])
    await owner.run()
    expect(owner.asked).toHaveLength(2)
    expect(owner.said).toContain(WAITS_FOR_THE_OWNER)
  })

  it('a turn without a new handoff is told so in the next one, and a second one ends the loop', async () => {
    const world = new World([{ acts: true }, { acts: true }, {}])
    world.ownCard = 12
    expect(await world.run()).toBe(0)
    expect(world.asked).toHaveLength(2)
    expect(world.reasonsOf(0)).not.toContain(NO_NEW_HANDOFF)
    expect(world.reasonsOf(1)).toContain(NO_NEW_HANDOFF)
    expect(world.said.at(-1)).toBe(ENDED_WITH_NO_HANDOFF)
  })

  it('two turns that changed nothing end the repetition over an own card, and the loop waits', async () => {
    const world = new World([{}, {}, { handoff: 'DONE' }], [world => world.typed.push('go on')])
    world.ownCard = 12
    await world.run()
    expect(world.said.filter(line => line === RESTS)).toHaveLength(1)
    expect(world.asked).toHaveLength(3)
    expect(world.reasonsOf(2)).toContain(ownerLineReason('go on'))
  })

  it('one Ctrl+C ends the turn and starts none over the own card, two end the loop', async () => {
    const one = new World([{ presses: 1 }, { handoff: 'DONE' }], [world => world.typed.push('go on')])
    one.ownCard = 12
    await one.run()
    expect(one.reasonsOf(1)).toBe(`- ${ownerLineReason('go on')}`)
    const two = new World([{ presses: 2 }, {}])
    two.ownCard = 12
    expect(await two.run()).toBe(0)
    expect(two.asked).toHaveLength(1)
  })

  it('one Ctrl+C before the client names its session ends the turn: the same event starts no turn again, and its line joins the next', async () => {
    const world = new World([{ handoff: 'CONTINUE' }, { cutBeforeItsName: true }, { handoff: 'DONE' }], [world => world.publish(CARD_STOPPED), world => world.typed.push('go on')])
    const askedWhenTyped: number[] = []
    const settled = vi.spyOn(world.store, 'write').mockName('the cursor')
    const push = world.typed.push.bind(world.typed)
    vi.spyOn(world.typed, 'push').mockImplementation((...lines) => {
      askedWhenTyped.push(world.asked.length)
      return push(...lines)
    })
    expect(await world.run()).toBe(0)
    expect(askedWhenTyped).toEqual([2])
    expect(settled).toHaveBeenCalledTimes(1)
    expect(world.asked).toHaveLength(3)
    expect(world.reasonsOf(2)).toBe(`- ${ownerLineReason('go on')}\n${world.reasonsOf(1)}`)
  })

  it('a loop that ends after a Ctrl+C before the name and before the next turn loses no event', async () => {
    const world = new World([{ handoff: 'CONTINUE' }, { cutBeforeItsName: true }], [world => world.publish(CARD_STOPPED), world => (world.over = true)])
    await world.run()
    expect(world.asked).toHaveLength(2)

    const again = new World([{ handoff: 'DONE' }], [], world.dir)
    again.events.push(...world.events)
    again.status = 'OWNER'
    expect(again.cursor()).toBe(0)
    await again.run()
    expect(again.reasonsOf(0)).toContain(CARD_STOPPED)
  })

  it('a later event still wakes the loop past an unsettled one, and both settle when their turn is named', async () => {
    const cursors: number[] = []
    const world = new World([{ handoff: 'CONTINUE' }, { cutBeforeItsName: true }, { handoff: 'CONTINUE' }], [
      world => world.publish(CARD_STOPPED),
      (world) => {
        world.publish(UNRELATED)
        world.publish(CARD_STOPPED, { reason: 'a later one' })
      },
      (world) => {
        cursors.push(world.cursor())
        world.over = true
      },
    ])
    await world.run()
    expect(world.asked).toHaveLength(3)
    expect(world.reasonsOf(2).split('\n')).toHaveLength(2)
    expect(world.reasonsOf(2)).toContain(world.reasonsOf(1))
    expect(cursors).toEqual([3])
  })

  it('what an unsettled wake told is not told again, and a new stall is', () => {
    const world = new World([])
    const stall = (cardId: number) => ({ cardId, lastEventId: cardId, lastType: CARD_STOPPED, lastTs: world.now.toISOString() })
    const stalled = [stall(7)]
    const signal = { kind: 'down', subject: 'bus', facts: 'since noon', line: 'down since noon' }
    const stuck = { pr: 5, cardId: 9 } as ReturnType<WatchDeps['stuck']>[number]
    const deps: WatchDeps = { ...world.watchDeps(), stalls: () => stalled, signals: () => [signal], stuck: () => [stuck] }
    const poll = (unsettled: PendingWake[]): PendingWake | undefined => pendingWake(world.store, deps, new Set(), Date.now, undefined, unsettled)
    const first = poll([])!
    expect(first.line.split('\n')).toHaveLength(3)
    expect(poll([first])).toBeUndefined()
    stalled.push(stall(8))
    expect(poll([first])!.line).toMatch(/^stall card 8:[^\n]*$/)
    world.store.close()
  })

  it('cONTINUE with no own card waits for the bus or a typed line, also after an exit the window asked for', async () => {
    const world = new World([{ handoff: 'CONTINUE' }, {}])
    world.exitAsked = true
    await world.run()
    expect(world.asked).toHaveLength(1)
    expect(world.asked[0]!.prompt).toContain('CONTINUE starts the next turn at once only while a window card of yours has no pull request and no open owner wait, and otherwise waits for the bus or a typed line')
  })

  it('a handoff that is gone after the turn is no new handoff', async () => {
    const world = new World([{ acts: true, removesHandoff: true }, { handoff: 'DONE' }])
    world.ownCard = 12
    await world.run()
    expect(world.reasonsOf(1)).toContain(NO_NEW_HANDOFF)
  })

  it('a usage limit is no turn without a handoff: the same reasons start again after the reset', async () => {
    const reset = new Date('2026-12-31T01:00:00.000Z')
    const world = new World([{ reading: { end: 'failed', failure: LIMIT_TEXT, usageLimit: { kind: 'reached', resetsAt: reset.toISOString() } } }, { handoff: 'DONE' }])
    const turnsBeforeTheReset: number[] = []
    world.whileLimited = () => {
      turnsBeforeTheReset.push(world.asked.length)
      if (turnsBeforeTheReset.length === 3)
        world.now = reset
    }
    await world.run()
    expect(turnsBeforeTheReset).toEqual([1, 1, 1])
    expect(world.reasonsOf(1)).toBe(world.reasonsOf(0))
  })

  it('no turn starts when the core text cannot be read', async () => {
    const world = new World([{}])
    world.core = coreTextFrom([() => null, () => {
      throw new Error('EACCES')
    }])
    expect(await world.run()).toBe(1)
    expect(world.asked).toEqual([])
    expect(world.said).toEqual([NO_CORE])
    expect(coreTextFrom([() => null, () => CORE])).toBe(CORE)
  })
})

describe('the first prompt of a turn', () => {
  it('holds the text of the core, the reason and the handoff', () => {
    const prompt = turnPrompt({ core: CORE, handoff: 'the handoff text', handoffFile: '/h/miko.md', reasons: ['why one', 'why two'], commands: PACKAGE_COMMANDS, roles: [], subagents: false })
    expect(prompt.startsWith(CORE.trimEnd())).toBe(true)
    for (const part of ['- why one\n- why two', 'the handoff text', '/h/miko.md', PACKAGE_COMMANDS.write])
      expect(prompt).toContain(part)
    expect(turnPrompt({ core: CORE, handoff: null, handoffFile: '/h/miko.md', reasons: [], commands: PACKAGE_COMMANDS, roles: [], subagents: false })).toContain('There is no handoff yet.')
  })
})

describe('a link the fenced turn planted', () => {
  const SECRET = 'a key the fence hides\nSTATUS: DONE\n'

  function planted(plant: (secret: string, place: string) => void, name: string): { root: string, place: string, secret: string } {
    const root = realpathSync(scratch())
    const secret = path.join(root, 'secret')
    writeFileSync(secret, SECRET)
    const folder = path.join(root, 'writable')
    const place = path.join(folder, name)
    mkdirSync(path.dirname(place), { recursive: true })
    plant(secret, place)
    return { root: folder, place, secret }
  }

  it.each([['a symlink', symlinkSync], ['a hard link', linkSync]] as const)('%s in the place of the handoff or of the core text is not read', (_name, plant) => {
    const handoff = handoffReader(planted(plant, 'miko.md').place)
    expect([handoff.status(), handoff.mtime()]).toEqual([undefined, undefined])
    expect(handoff.text()).toContain('is a link or no regular file')
    expect(handoff.text()).not.toContain('a key the fence hides')
    expect(coreTextIn(planted(plant, CORE_FILE).root)).toBeNull()
  })

  const PLANTS = [['a symlink', symlinkSync], ['a hard link', linkSync]] as const

  it.each(PLANTS)('%s in the place of a file the watch writes leaves its target untouched', (_name, plant) => {
    const { root, secret } = planted(plant, ownerFile(ONCE_STORE))
    const [stalls, signals] = [WOKEN_STALLS, WOKEN_SIGNALS].map(name => path.join(root, name)) as [string, string]
    plant(secret, `${stalls}.draft`)
    plant(secret, `${signals}.draft`)
    openOnceStore(root, new World([]).watchDeps(), Date.now).close()
    rememberStalls(stalls, [{ cardId: 7, lastEventId: 3 }])
    rememberSignals(signals, [{ kind: 'down', subject: 'bus', facts: 'noon' }])
    expect(readFileSync(secret, 'utf8')).toBe(SECRET)
    expect([lstatSync(stalls).isFile(), readWokenStalls(stalls).get(7), readWokenSignals(signals).size]).toEqual([true, 3, 1])
  })

  it.each(PLANTS)('%s in the place of a file the watch reads is refused, and its text is copied nowhere', (_name, plant) => {
    const { root, place, secret } = planted(plant, WOKEN_SIGNALS)
    writeFileSync(secret, '{"token":"hidden"}')
    for (const read of [readWokenSignals, readWokenStalls, legacyCursor, (file: string) => rememberSignals(file, [])])
      expect(() => read(place)).toThrow('is a link or no regular file')
    expect(lstatSync(path.join(root, `${WOKEN_SIGNALS}.draft`), { throwIfNoEntry: false })).toBeUndefined()
  })

  it.each(['', '-journal', '-wal', '-shm'])('a symlink in the place of the cursor store%s refuses the start with its reason', (suffix) => {
    const { root, secret } = planted((target, place) => {
      writeFileSync(target, '')
      symlinkSync(target, place)
    }, `${ONCE_STORE}${suffix}`)
    let refusal: unknown
    try {
      openOnceStore(root, new World([]).watchDeps(), Date.now).close()
    }
    catch (error) {
      refusal = error
    }
    expect(isWatchRefusal(refusal)).toBe(true)
    expect(String(refusal)).toContain('is a link or no regular file')
    expect(readFileSync(secret, 'utf8')).toBe('')
  })

  it('a folder swapped for a link while the loop runs gives no handoff', () => {
    const root = realpathSync(scratch())
    const [own, foreign] = ['own', 'foreign'].map(name => path.join(root, name)) as [string, string]
    for (const folder of [own, foreign]) {
      mkdirSync(folder)
      writeFileSync(path.join(folder, 'miko.md'), SECRET)
    }
    const handoff = handoffReader(path.join(own, 'miko.md'))
    expect([handoff.status(), handoff.text()]).toEqual(['DONE', SECRET])
    rmSync(own, { recursive: true })
    symlinkSync(foreign, own)
    expect(handoff.status()).toBeUndefined()
    expect(handoff.text()).not.toContain('a key the fence hides')
  })

  it('a handoff that is not there is no refusal', () => {
    const handoff = handoffReader(path.join(scratch(), 'miko.md'))
    expect([handoff.status(), handoff.mtime(), handoff.text()]).toEqual([undefined, undefined, null])
  })

  it('the streams of a turn stand outside every root the fence writes, and a place inside one is refused', () => {
    const root = realpathSync(scratch())
    const places = { checkout: path.join(root, 'checkout'), handoffDir: path.join(root, 'handoff'), busPath: path.join(root, 'bus.db'), cardTrees: [path.join(root, 'trees')] }
    mkdirSync(places.handoffDir)
    expect(path.dirname(streamsFolderOutside(places, root))).toBe(root)
    expect(() => streamsFolderOutside(places, places.handoffDir)).toThrow('which the fence lets the turn write')
  })
})

describe('one turn', () => {
  const THREAD = '{"type":"thread.started","thread_id":"thread-9"}'
  const DONE = '{"type":"turn.completed","usage":{}}'

  interface Ran {
    outcome: TurnOutcome
    named: string[]
    ends: TreeKnown[]
    stdin: string
  }

  async function ran(script: string, over: { plantedOn?: string, limitMs?: number, stopOnName?: true, answer?: ProgramAnswer } = {}): Promise<Ran> {
    const root = scratch()
    const heard = path.join(root, 'stdin')
    const program = path.join(root, 'client.cjs')
    writeFileSync(program, `const heard = require('node:fs').readFileSync(0, 'utf8')\nrequire('node:fs').writeFileSync(${JSON.stringify(heard)}, heard)\n${script}\n`)
    const ends: TreeKnown[] = []
    const named: string[] = []
    let stop: StopTurn | null = null
    const parts: TurnParts = {
      programs: over.answer === undefined ? processPrograms : new InMemoryPrograms(() => over.answer!),
      read: place => codexAdapter.reading({ session: '', ...place }),
      follow: leader => ({ marks: () => [{ pid: leader, started: 'then' }], stop: () => {} }),
      endTree: (leader, known) => {
        ends.push(known)
        if (known.leaderExited !== true)
          process.kill(leader, 'SIGKILL')
      },
      lookMs: 5,
    }
    const start: TurnStart = { invocation: { command: process.execPath, args: [program], env: {}, stdin: 'the prompt' }, cwd: root, env: process.env, stream: path.join(root, 'stream'), errors: path.join(root, 'errors'), limitMs: over.limitMs ?? 20_000 }
    for (const stream of over.plantedOn === undefined ? [] : [start.stream, start.errors])
      symlinkSync(over.plantedOn!, stream)
    const outcome = await runTurn(start, parts, async (session) => {
      named.push(session)
      if (over.stopOnName)
        stop?.('ctrl-c')
    }, (given) => {
      stop = given ?? stop
    })
    return { outcome, named, ends, stdin: over.answer === undefined ? readFileSync(heard, 'utf8') : '' }
  }

  it('gives the prompt by stdin, names its session from the stream and ends the whole tree after a normal end', async () => {
    const { outcome, named, ends, stdin } = await ran(`console.log(${JSON.stringify(`${THREAD}\n${DONE}`)})`)
    expect(outcome).toMatchObject({ kind: 'ended', session: 'thread-9', cut: null, reading: { end: 'completed' } })
    expect([stdin, named]).toEqual(['the prompt', ['thread-9']])
    expect(ends).toEqual([{ marks: [expect.objectContaining({ started: 'then' })], leaderExited: true }])
  })

  it('writes its streams into files of its own and never through a link', async () => {
    const victim = path.join(scratch(), 'a-file-of-the-user')
    writeFileSync(victim, 'untouched')
    const { outcome } = await ran(`console.log(${JSON.stringify(`${THREAD}\n${DONE}`)})`, { plantedOn: victim })
    expect(outcome).toMatchObject({ kind: 'ended', session: 'thread-9' })
    expect(readFileSync(victim, 'utf8')).toBe('untouched')
  })

  it('a turn past its limit and one stopped by the owner are ended with their tree', async () => {
    const hangs = `console.log(${JSON.stringify(THREAD)}); setInterval(() => {}, 1000)`
    expect((await ran(hangs, { limitMs: 1500 })).outcome).toMatchObject({ cut: 'limit' })
    const stopped = await ran(hangs, { stopOnName: true })
    expect(stopped.outcome).toMatchObject({ session: 'thread-9', cut: 'ctrl-c' })
    expect(stopped.ends.map(({ leaderExited }) => leaderExited)).toEqual([false, true])
  })

  it('a client that names no session has not started, and one that is missing is refused', async () => {
    expect((await ran('process.exit(3)')).outcome).toMatchObject({ kind: 'ended', session: null, reading: { end: 'failed' } })
    expect((await ran('', { answer: { startError: { code: 'ENOENT', message: 'spawn ENOENT' } } })).outcome).toEqual({ kind: 'refused', reason: 'spawn ENOENT' })
  })
})
