import type { PackOutcomes, SurvivorsOfRun } from '../../../ci/mutants/survivors.js'
import type { Survivor } from '../../../core/repositories/mutation-repository.js'
import type { SlotFiller } from '../../../nodes/launch/filler.js'
import type { CardStart, CardStarter, QueuedCard } from '../../../nodes/launch/launch-executor.js'
import type { ThermalLevel } from '../../../ports/host-thermal.js'
import type { MergeBench } from '../../bus/merge-bench.js'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { textSha } from '../../../../src/card/text-sha.js'
import { parseMutationLine } from '../../../../src/commands/mutate/lines.js'
import { BOARD_ALARM, CARD_ADMITTED, CARD_HELD, CARD_PLANNED, CARD_STARTED, MUTATION_GONE, MUTATION_KILLED, PLAN_OPENED } from '../../../core/events/events.js'
import { Rejection } from '../../../core/events/stored-event.js'
import { idleLoad, MachineSessions, setMachineLimit } from '../../../core/quality/machine-sessions.js'
import { mutationIdOf } from '../../../core/quality/mutation-record.js'
import { mutationRowsOf } from '../../../core/quality/mutation-rows.js'
import { packEditsIn, packEditsText } from '../../../core/quality/pack-edits.js'
import { mutationRepositoryOf } from '../../../core/repositories/mutation-repository.js'
import { FILLER_ACTOR, FILLER_SOURCE, fillerAdmission, fillerCardText, modulePackedIn, mutationsPackedIn, packedMutationOf, packsIn } from '../../../nodes/launch/filler-card.js'
import { FILLER_FAILED, MutationFiller, PACK_SIZE } from '../../../nodes/launch/filler.js'
import { LaunchDuty } from '../../../nodes/launch/launch-worker.js'
import { MUTATION_SURVIVORS_ACTOR, MutationSurvivorsWatch } from '../../../nodes/merge/mutation-survivors.js'
import { PACK_LEFT_OPEN, packIsJudged, PackVerdicts, STAYS_GREEN } from '../../../nodes/merge/pack-verdicts.js'
import { DISK_FLOOR_BYTES } from '../../../ports/disk.js'
import { SILENT_MS } from '../../../supervisor/liveness-sites.js'
import { busOnFakeStore, LaunchNodeOnFakeStore, nodeSupplyOnFakeStore } from '../../bus/bus-fake.js'
import { INTAKE_ON_THE_FAKE } from '../../bus/intake-on-fake.js'
import { cardTransitionsOnTheFake, eventsOf, LAUNCH_BUS, mergeBench } from '../../bus/merge-bench.js'

const LAUNCH_ON_THE_FAKE = { rejection: Rejection, bus: LAUNCH_BUS, duty: LaunchDuty }
const NODE_SUPPLY = nodeSupplyOnFakeStore(cardTransitionsOnTheFake())
const { appendEvent } = busOnFakeStore(DatabaseSync, Rejection)
const FIRST_PACK = 3301
const MAIN_HEAD = 'e'.repeat(40)
const PACK_HEAD = 'c'.repeat(40)
const PACK_PR = 4000
const NIGHT_RUN = 77
const UNREADABLE = 'the artifact was not downloaded'
const RELEASE = 'factory-filler'
const NIGHT = 'worker:merge:night'

const benches: MergeBench[] = []
const roots: string[] = []

beforeEach(() => {
  vi.spyOn(console, 'log').mockImplementation(() => {})
})

afterEach(() => {
  vi.restoreAllMocks()
  for (const made of benches.splice(0))
    made.close()
  for (const root of roots.splice(0))
    rmSync(root, { recursive: true, force: true })
})

function fileOf(module: string): string {
  return `scripts/${module}/code.ts`
}

function survivorOf(module: string, line: number, over: Partial<Survivor> = {}): Survivor {
  return { file: fileOf(module), line, operator: 'op', source: `  const v${line}_ = ${line}`, replacement: `  const v${line}_ = 0`, card: 3000, pr: 2000, release: null, module, ...over }
}

class World {
  readonly made = mergeBench()
  readonly launches = LAUNCH_BUS.launches(this.made.db)
  readonly mutations = mutationRepositoryOf(this.made.db, { appendEvent, rows: mutationRowsOf })
  readonly code = new Map<string, string>()
  readonly modules: Record<string, string[]> = {}
  readonly filler = new MutationFiller({
    launches: this.launches,
    mutations: this.mutations,
    archivedPacks: () => [],
    isJudged: card => packIsJudged(this.launches, card),
    main: { modules: head => head === MAIN_HEAD ? this.modules : {}, head: () => MAIN_HEAD, textAt: (head, file) => head === MAIN_HEAD ? this.code.get(file) ?? null : null },
    admit: (textOf, after) => {
      const card = FIRST_PACK + this.packs().length
      INTAKE_ON_THE_FAKE.repositoryOf(this.made.db).appendCard(FILLER_ACTOR, fillerAdmission(card, this.admittedText(textOf(card)), after, this.made.clock.now(), textSha))
      return card
    },
    clock: this.made.clock.now,
  })

  beforeEditsFiles = false

  private readonly artifacts = new Map<number, SurvivorsOfRun>()
  private readonly watch = new MutationSurvivorsWatch({
    packs: new PackVerdicts({ packs: () => packsIn(this.launches), reads: this.launches, append: event => this.launches.append(event), mutations: this.mutations, together: work => this.launches.inTransaction(work), clock: this.made.clock.now }),
    on: () => true,
    merged: () => this.launches.pullRequests().flatMap(({ pr, card_id: card, head, state }) => state === 'merged' && card !== null && head !== null ? [{ pr, card, head }] : []),
    runOn: () => ({ kind: 'ended', run: this.launches.pullRequests().at(-1)!.pr }),
    artifactOf: run => this.artifacts.get(run)!,
    mutations: this.mutations,
    together: work => this.launches.inTransaction(work),
    releaseOf: () => null,
    modules: () => this.modules,
    alarms: { told: () => new Set(), tell: () => {} },
    nights: { finished: () => ({ kind: 'read', value: [] }), reportOf: () => ({ kind: 'later', why: 'no night here' }), read: () => new Set(), markRead: () => {}, ownerOf: () => null },
    clock: this.made.clock.now,
  })

  constructor() {
    benches.push(this.made)
  }

  survive(survivor: Survivor, run?: number): string {
    const { file, module } = survivor
    this.code.set(file, `${this.code.get(file) ?? ''}${survivor.source}\n`)
    if (module !== null)
      this.modules[module] = [...new Set([...this.modules[module] ?? [], file])]
    this.mutations.survived(this.ts(), NIGHT, 'f'.repeat(40), survivor, run)
    return mutationIdOf(survivor)
  }

  append(type: string, cardId: number | null, payload: Record<string, unknown>, actor = 'policy'): void {
    appendEvent(this.made.db, { ts: this.ts(), type, actor, cardId, pr: null, head: null, dedupeKey: `${type}:${cardId}:${JSON.stringify(payload).slice(0, 200)}`, payload, legacy: false })
  }

  admitCard(cardId: number, touches: string, depends: number[] = []): void {
    const after = depends.length === 0 ? '—' : depends.map(each => `#${each}`).join(', ')
    const card = `#${cardId} card-${cardId} [implement/netwatch/S/cheap/auto] · depends ${after} · blocks —`
    const text = `card: ${card}\nbranch: feat/card-${cardId}\ntouches: ${touches}\ncontinue: stop\nwho: shift\n\nDo the thing.\n`
    this.append(CARD_ADMITTED, cardId, { card, depends, decision: 'auto', contour: 'cheap', admission: `admission-${cardId}`, text, textSha: textSha(text) }, 'worker:intake:window')
  }

  packs(): { text: string, module: string, ids: string[] }[] {
    return eventsOf(this.made.db, CARD_ADMITTED).filter(({ source }) => source === FILLER_SOURCE).map(({ text }) => ({ text: String(text), module: modulePackedIn(String(text)), ids: mutationsPackedIn(String(text)) }))
  }

  readTheVerdicts(): void {
    this.watch.watch()
  }

  mergeThePack(card: number, outcomes: Partial<PackOutcomes> | null = {}): void {
    this.artifacts.set(PACK_PR + card, outcomes === null ? { kind: 'unread', why: UNREADABLE } : { kind: 'read', survivors: [], unchecked: [], unnamed: 0, packs: { killed: [], survived: [], gone: [], unchecked: [], ...outcomes } })
    this.made.gitHub.open({ number: PACK_PR + card, head: PACK_HEAD, ref: `feat/pack-${card}`, body: `#${card} a-pack [implement/construct/M/cheap/auto] · depends — · blocks —` })
    this.made.tick()
    this.made.gitHub.close(PACK_PR + card, true)
    this.made.tick()
    this.made.tick()
  }

  stateOf(id: string): string | undefined {
    return this.mutations.record(id)?.state
  }

  private admittedText(text: string): string {
    return this.beforeEditsFiles ? text.replace(/^(creates: \S+), .+$/m, '$1') : text
  }

  private ts(): string {
    return this.made.clock.now().toISOString()
  }
}

class FakeStarter implements CardStarter {
  readonly starts: number[] = []

  start(card: QueuedCard): CardStart {
    this.starts.push(card.cardId)
    return { kind: 'started', card: { session: `s-${card.cardId}`, worktree: `/trees/mc-${card.cardId}`, branch: `feat/card-${card.cardId}`, base: 'f'.repeat(40), pid: 4242, pgid: 4242 } }
  }

  stop(): void {}
}

class DerivingNode extends LaunchNodeOnFakeStore {
  derived(): ReturnType<LaunchDuty['derivedCandidates']> {
    return this.derivedCandidates()
  }
}

function nodeOver(world: World, filler: SlotFiller, level: ThermalLevel = 'nominal'): { node: DerivingNode, starter: FakeStarter } {
  const dir = mkdtempSync(path.join(tmpdir(), 'launch-filler-'))
  roots.push(dir)
  setMachineLimit(dir, 1)
  const starter = new FakeStarter()
  const { made } = world
  const node = new DerivingNode(LAUNCH_ON_THE_FAKE, {
    silentMs: SILENT_MS,
    db: made.db,
    starter,
    clock: made.clock.now,
    session: 'node-1',
    mode: 'live',
    env: { CONSTRUCT_BUS_SLOTS_LAUNCH: '4' },
    processes: { commandLine: () => null, signalGroup: () => {} },
    resulted: () => true,
    committed: () => true,
    publish: () => {},
    disk: () => ({ bavail: 1, bsize: DISK_FLOOR_BYTES }),
    isolation: () => ({ level: 'full', mechanism: 'claude-code-sandbox', gaps: [] }),
    machine: new MachineSessions(dir, () => true, 16, made.clock.now, idleLoad(16)),
    thermal: { level: () => level },
    lanes: () => 8,
    filler,
  })
  return { node, starter }
}

async function once(node: LaunchNodeOnFakeStore): Promise<void> {
  const controller = new AbortController()
  await node.run({ pause: async () => controller.abort(), signal: controller.signal, supply: NODE_SUPPLY })
}

describe('tails fill an empty slot (D-1199)', () => {
  it('a free slot with no release card to start admits one pack of one module and no second pack while it is open', async () => {
    const world = new World()
    const merge = Array.from({ length: PACK_SIZE + 1 }, (_, at) => world.survive(survivorOf('node-merge', at + 1)))
    world.survive(survivorOf('node-review', 1))
    world.append(PLAN_OPENED, null, { id: RELEASE, title: RELEASE, goal: 'ship the release', plan_file: `/plans/${RELEASE}.md` }, 'owner')
    world.admitCard(3100, 'src/a.ts', [9999])
    world.append(CARD_PLANNED, 3100, { release: RELEASE }, 'owner')
    world.made.tick()
    const { node, starter } = nodeOver(world, world.filler)

    await once(node)
    expect(starter.starts).toEqual([])
    expect(world.packs()).toHaveLength(1)
    const [pack] = world.packs()
    expect(pack!.module).toBe('node-merge')
    expect(pack!.ids).toEqual(merge.slice(0, PACK_SIZE))

    for (let turn = 0; turn < 3; turn += 1) {
      world.made.tick()
      await once(node)
    }
    expect(starter.starts).toEqual([FIRST_PACK])
    expect(world.packs()).toHaveLength(1)
    expect(eventsOf(world.made.db, BOARD_ALARM).filter(({ reason }) => reason === FILLER_FAILED)).toEqual([])
  })

  it('no pack takes the slot of a card whose launch is queued and not started, and a held one leaves it free', () => {
    const world = new World()
    world.survive(survivorOf('node-merge', 1))
    world.admitCard(3100, 'src/a.ts')
    world.made.tick()
    expect(world.launches.tasksOfQueue('launch').map(({ card_id, state }) => [card_id, state])).toEqual([[3100, 'queued']])

    const { node } = nodeOver(world, world.filler)
    expect(node.candidates()).toEqual([])
    expect(world.packs()).toEqual([])

    world.append(CARD_HELD, 3100, { reason: 'the owner waits' }, 'owner')
    world.made.tick()
    node.candidates()
    expect(world.packs()).toHaveLength(1)
  })

  it('with no slot left by the thermal rule no pack is made', async () => {
    const world = new World()
    world.survive(survivorOf('node-merge', 1))
    world.made.tick()
    await once(nodeOver(world, world.filler, 'moderate').node)
    expect(world.packs()).toEqual([])

    await once(nodeOver(world, world.filler, 'heavy').node)
    expect(world.packs()).toEqual([])

    await once(nodeOver(world, world.filler).node)
    expect(world.packs()).toHaveLength(1)
  })

  it('a filler that fails is recorded and stops no launch', async () => {
    const world = new World()
    world.made.tick()
    const failing: SlotFiller = {
      fill: () => {
        throw new Error('fill broke')
      },
    }
    const { node, starter } = nodeOver(world, failing)
    await once(node)
    expect(eventsOf(world.made.db, BOARD_ALARM).map(({ reason, cause }) => [reason, cause])).toEqual([[FILLER_FAILED, 'fill']])

    world.admitCard(3100, 'src/a.ts')
    world.made.tick()
    await once(node)
    expect(starter.starts).toEqual([3100])
  })

  it('the derived candidates never call the filler', () => {
    const world = new World()
    world.made.tick()
    const calls: string[] = []
    const { node } = nodeOver(world, { fill: () => calls.push('fill') })
    expect(node.derived()).toEqual([])
    expect(calls).toEqual([])
  })

  it('the modules go merge, witness, review, rules, quality, then the rest, and a module a live card touches is skipped', () => {
    const world = new World()
    const named = ['zebra', 'quality', 'atlas', 'rules', 'node-review', 'node-witness', 'node-merge']
    for (const module of named)
      world.survive(survivorOf(module, 1))
    const ofAFile = world.survive(survivorOf('node-merge', 2, { module: null }))
    const ofNone = world.survive(survivorOf('nowhere', 1, { module: null }))
    world.admitCard(3100, `${fileOf('node-witness')}, ${fileOf('atlas')}`)
    world.append(CARD_STARTED, 3100, {})
    world.made.tick()

    const taken: string[] = []
    for (let turn = 0; turn < named.length; turn += 1) {
      const card = world.filler.fill()
      if (card === null)
        break
      const pack = world.packs().at(-1)!
      taken.push(pack.module)
      world.made.tick()
      world.mergeThePack(card, { killed: pack.ids })
      world.readTheVerdicts()
      world.made.tick()
      expect(pack.ids.map(id => world.stateOf(id))).toEqual(pack.ids.map(() => 'killed'))
    }
    expect(taken).toEqual(['node-merge', 'node-review', 'rules', 'quality', 'zebra', 'no-module'])
    expect(world.packs()[0]!.ids).toContain(ofAFile)
    expect(world.packs().at(-1)!.ids).toEqual([ofNone])
    expect(world.mutations.openRecords().map(({ module }) => module).sort()).toEqual(['atlas', 'node-witness'])
  })

  it('a record whose source text left its file is closed as gone and enters no pack', () => {
    const world = new World()
    const gone = world.survive(survivorOf('node-merge', 1), NIGHT_RUN)
    const goneToo = world.survive(survivorOf('node-witness', 1), NIGHT_RUN)
    const kept = world.survive(survivorOf('node-witness', 2), NIGHT_RUN)
    world.code.delete(fileOf('node-merge'))
    world.code.set(fileOf('node-witness'), `${survivorOf('node-witness', 2).source}\n`)
    world.made.tick()

    expect(world.filler.fill()).toBe(FIRST_PACK)
    world.made.tick()
    expect(world.packs().map(({ module, ids }) => ({ module, ids }))).toEqual([{ module: 'node-witness', ids: [kept] }])
    expect([gone, goneToo, kept].map(id => world.stateOf(id))).toEqual(['gone', 'gone', 'open'])
    expect(eventsOf(world.made.db, MUTATION_GONE)).toEqual([{ id: gone, run: NIGHT_RUN }, { id: goneToo, run: NIGHT_RUN }])
    expect(world.made.db.prepare('SELECT DISTINCT head FROM events WHERE type = ?').all(MUTATION_GONE).map(({ head }) => head)).toEqual([MAIN_HEAD])
  })

  it('a merged pack closes as killed only the records CI judged killed', () => {
    const world = new World()
    const [red, green, unjudged, closedByTheNight] = [1, 2, 3, 4].map(line => world.survive(survivorOf('node-merge', line), NIGHT_RUN)) as [string, string, string, string]
    world.made.tick()
    const card = world.filler.fill()!
    world.made.tick()
    world.mutations.killed(world.made.clock.now().toISOString(), NIGHT, 'd'.repeat(40), closedByTheNight, NIGHT_RUN + 1)
    world.made.tick()

    world.mergeThePack(card, { killed: [red, closedByTheNight], survived: [green] })
    expect(world.filler.fill()).toBeNull()
    world.readTheVerdicts()
    world.made.tick()
    expect([red, green, unjudged, closedByTheNight].map(id => world.stateOf(id))).toEqual(['killed', 'open', 'open', 'killed'])
    const killedByTheMerge = (): unknown[] => world.made.db.prepare('SELECT head, payload FROM events WHERE type = ? AND actor = ?').all(MUTATION_KILLED, MUTATION_SURVIVORS_ACTOR).map(({ head, payload }) => [head, JSON.parse(String(payload)) as unknown])
    expect(killedByTheMerge()).toEqual([[PACK_HEAD, { id: red, run: PACK_PR + card }]])
    world.readTheVerdicts()
    expect(killedByTheMerge()).toHaveLength(1)

    const late = world.survive(survivorOf('node-merge', 5), NIGHT_RUN)
    world.made.tick()
    expect(world.filler.fill()).toBe(card + 1)
    expect(world.packs().at(-1)!.ids).toEqual([late])
  })

  it('a record a merged pack left open raises an alarm and enters no later pack', () => {
    const world = new World()
    const [red, green, unjudged] = [1, 2, 3].map(line => world.survive(survivorOf('node-merge', line), NIGHT_RUN)) as [string, string, string]
    world.made.tick()
    const card = world.filler.fill()!
    world.made.tick()
    world.mergeThePack(card, { killed: [red], survived: [green], unchecked: [{ id: unjudged, reason: 'its process ended' }] })
    world.readTheVerdicts()
    world.made.tick()

    const alarms = eventsOf(world.made.db, BOARD_ALARM).filter(({ reason }) => reason === PACK_LEFT_OPEN)
    expect(alarms).toHaveLength(1)
    expect(alarms[0]!.detail).toContain(`M${green} — ${STAYS_GREEN}; M${unjudged} — its process ended`)
    expect(alarms[0]!.detail).not.toContain(red)
    expect(world.filler.fill()).toBeNull()

    world.mutations.survived(world.made.clock.now().toISOString(), NIGHT, 'd'.repeat(40), survivorOf('node-merge', 2), PACK_PR * 2)
    const others = ['node-merge', 'node-review'].map(module => world.survive(survivorOf(module, 7), NIGHT_RUN))
    for (const other of others) {
      world.made.tick()
      const next = world.filler.fill()!
      expect(world.packs().at(-1)!.ids).toEqual([other])
      world.made.tick()
      world.mergeThePack(next, { killed: [other] })
      world.readTheVerdicts()
    }
    world.made.tick()
    expect(world.filler.fill()).toBeNull()
    expect(world.mutations.openRecords().map(mutationIdOf)).toEqual([green, unjudged])
  })

  it('a merged pack with no edits file holds no record', () => {
    const world = new World()
    const left = world.survive(survivorOf('node-merge', 1), NIGHT_RUN)
    world.made.tick()
    world.beforeEditsFiles = true
    const old = world.filler.fill()!
    world.made.tick()
    expect(packsIn(world.launches)).toMatchObject([{ card: old, mutations: [left], testFile: `scripts/tests/mutations/node-merge-${old}.test.ts`, editsFile: null }])
    world.code.set(`scripts/tests/mutations/node-merge-${old}.test.ts`, `it('M${left}', () => {})\n`)
    world.mergeThePack(old, { unchecked: [{ id: left, reason: 'no file makes it' }] })
    world.readTheVerdicts()
    world.made.tick()

    world.beforeEditsFiles = false
    const next = world.filler.fill()!
    expect(world.packs().at(-1)!.ids).toEqual([left])
    expect(world.packs().at(-1)!.text).toContain(`- M${left} in scripts/tests/mutations/node-merge-${old}.test.ts\n`)
    world.made.tick()
    world.mergeThePack(next, { unchecked: [{ id: left, reason: 'its process ended' }] })
    world.readTheVerdicts()
    world.made.tick()
    expect(world.filler.fill()).toBeNull()
    expect(world.stateOf(left)).toBe('open')
  })

  it('a pack whose artifact cannot be read stops no later pack, and its own mutations enter none', () => {
    const world = new World()
    const held = world.survive(survivorOf('node-merge', 1), NIGHT_RUN)
    world.made.tick()
    const card = world.filler.fill()!
    const other = world.survive(survivorOf('node-merge', 2), NIGHT_RUN)
    world.made.tick()
    world.mergeThePack(card, null)
    expect(world.filler.fill()).toBeNull()
    world.readTheVerdicts()

    expect(eventsOf(world.made.db, BOARD_ALARM).find(({ reason }) => reason === PACK_LEFT_OPEN)?.detail).toContain(`M${held} — ${UNREADABLE}`)
    expect(world.filler.fill()).toBe(card + 1)
    expect(world.packs().at(-1)!.ids).toEqual([other])
  })

  it('a mutation a merged pack held is closed as gone once its text left its file', () => {
    const world = new World()
    const held = world.survive(survivorOf('node-merge', 1), NIGHT_RUN)
    world.made.tick()
    const card = world.filler.fill()!
    world.made.tick()
    world.mergeThePack(card, { survived: [held] })
    world.readTheVerdicts()
    world.code.set(fileOf('node-merge'), 'rewritten\n')

    expect(world.filler.fill()).toBeNull()
    world.made.tick()
    expect(world.stateOf(held)).toBe('gone')
    expect(world.packs()).toHaveLength(1)
  })

  it('the turn after the verdict of a pack packs none of the records it just closed, with no fold in between', () => {
    const world = new World()
    const red = [1, 2].map(line => world.survive(survivorOf('node-merge', line), NIGHT_RUN))
    world.made.tick()
    const card = world.filler.fill()!
    world.made.tick()
    world.mergeThePack(card, { killed: red })
    world.readTheVerdicts()
    const { node } = nodeOver(world, world.filler)

    expect(node.candidates()).toEqual([])
    expect(red.map(id => world.stateOf(id))).toEqual(['open', 'open'])
    expect(eventsOf(world.made.db, MUTATION_KILLED).map(({ id }) => id)).toEqual(red)
    expect(world.packs()).toHaveLength(1)

    world.made.tick()
    expect(red.map(id => world.stateOf(id))).toEqual(['killed', 'killed'])
    node.candidates()
    expect(world.packs()).toHaveLength(1)
    expect(eventsOf(world.made.db, BOARD_ALARM).filter(({ reason }) => reason === FILLER_FAILED)).toEqual([])
  })

  it('the turn after the verdict of a pack packs neither the record closed nor the one left open', () => {
    const world = new World()
    const [red, green] = [1, 2].map(line => world.survive(survivorOf('node-merge', line), NIGHT_RUN)) as [string, string]
    world.made.tick()
    const card = world.filler.fill()!
    world.made.tick()
    world.mergeThePack(card, { killed: [red], survived: [green] })
    world.readTheVerdicts()

    nodeOver(world, world.filler).node.candidates()
    expect(world.packs().map(({ ids }) => ids)).toEqual([[red, green]])
  })

  it.each([[NIGHT_RUN, PACK_PR * 2], [undefined, PACK_PR * 2]])('a record closed by its pack in run %s and seen again in run %s is packed again, and its old test goes', (first, again) => {
    const world = new World()
    const survivor = survivorOf('node-merge', 1)
    const id = world.survive(survivor, first)
    world.made.tick()
    const card = world.filler.fill()!
    world.made.tick()
    const oldTest = `scripts/tests/mutations/node-merge-${card}.test.ts`
    const oldEdits = `scripts/tests/mutations/node-merge-${card}.json`
    world.code.set(oldTest, `it('M${id}', () => {})\n`)
    world.code.set(oldEdits, packEditsText([{ id, ...survivor }]))
    world.mergeThePack(card, { killed: [id] })
    world.readTheVerdicts()
    const { node } = nodeOver(world, world.filler)
    node.candidates()
    world.made.tick()
    expect(world.stateOf(id)).toBe('killed')
    node.candidates()
    world.mutations.survived(world.made.clock.now().toISOString(), NIGHT, 'd'.repeat(40), survivor, again)
    world.made.tick()

    expect(world.stateOf(id)).toBe('open')
    expect(world.packs()).toHaveLength(1)
    node.candidates()
    expect(world.packs()).toHaveLength(2)
    const { ids, text } = world.packs().at(-1)!
    expect(ids).toEqual([id])
    expect(text).toContain(`touches: scripts/tests/mutations/node-merge-${card + 1}.test.ts, scripts/tests/mutations/node-merge-${card + 1}.json, ${oldTest}, ${oldEdits}, contract/module-files.json\n`)
    expect(text).toContain(`- M${id} in ${oldTest} and ${oldEdits}\n`)
  })

  it('the files of the modules are read at the head of main the texts come from', () => {
    const world = new World()
    world.survive(survivorOf('node-merge', 1, { module: null }))
    world.modules['node-merge'] = [fileOf('node-merge'), 'scripts/node-merge/added.ts']
    world.admitCard(3100, 'scripts/node-merge/added.ts')
    world.append(CARD_STARTED, 3100, {})
    world.made.tick()
    expect(world.filler.fill()).toBeNull()
    expect(world.packs()).toEqual([])
  })
})

describe('the card of a pack', () => {
  const recorded = { file: 'src/a.ts', operator: 'review:prose', source: '  return "c"', replacement: '' }
  const several = { edit: { id: mutationIdOf(recorded), ...recorded }, find: 'if (a | b)\n  return "c"', replacement: '' }

  it('its text gives the exact content of the edits file in the form of the record, and names it in touches and creates', () => {
    const text = fillerCardText(FIRST_PACK, 'node-merge', [several])
    const written = /```json\n(.+?\n)```/s.exec(text)![1]!

    expect(written).toBe(packEditsText([several.edit]))
    expect(JSON.parse(written)).toEqual([{ id: several.edit.id, ...recorded }])
    expect(packEditsIn(written)(several.edit.id)).toEqual({ edit: several.edit })
    expect(text).toContain(`creates: scripts/tests/mutations/node-merge-${FIRST_PACK}.test.ts, scripts/tests/mutations/node-merge-${FIRST_PACK}.json\n`)
    expect(modulePackedIn(text)).toBe('node-merge')
  })

  it('its text parses, declares one new test file and carries lines mutate apply reads', () => {
    const text = fillerCardText(FIRST_PACK, 'node-merge', [several])
    expect(() => fillerAdmission(FIRST_PACK, text, null, new Date(0), textSha)).not.toThrow()
    const testFile = `scripts/tests/mutations/node-merge-${FIRST_PACK}.test.ts`
    expect(text).toContain(`#${FIRST_PACK} kill-mutations-node-merge-${FIRST_PACK} [implement/construct/M/cheap/auto]`)
    expect(text).toContain(`touches: ${testFile}, scripts/tests/mutations/node-merge-${FIRST_PACK}.json, contract/module-files.json\n`)
    expect(text).toContain('who: shift')
    expect(text).toContain('priority: p2')
    expect(text).toContain('Only tests change')
    expect(text).not.toMatch(/mutate judge|baseline|table|old test/)
    expect(text).toContain('CI judges the pack after the push')
    expect(text).toContain('`git restore -- <file>`')
    expect(text).toContain('`git status --short`: it names no file outside the touches')
    const title = `M${several.edit.id}`
    const line = text.split('\n').find(each => each.startsWith(title))!
    expect(parseMutationLine(line)).toMatchObject({ line: { id: title, change: { find: several.find, replace: '' }, prediction: { kind: 'test', file: testFile, titles: [title] } } })
  })

  it('a text the parking grammar refuses is not admitted', () => {
    expect(() => fillerAdmission(FIRST_PACK, 'no card here\n', null, new Date(0), textSha)).toThrow(`#${FIRST_PACK} does not parse`)
  })

  it('a source text that stands twice is widened to the place nearest its line, and an absent one is null', () => {
    const text = 'first\nsame\nmiddle\nsame\nlast\n'
    const edit = { id: 'x', file: 'src/a.ts', operator: 'op', source: 'same', replacement: 'other' }
    expect(packedMutationOf(edit, 4, text)).toEqual({ edit, find: 'middle\nsame\nlast', replacement: 'middle\nother\nlast' })
    expect(packedMutationOf({ ...edit, source: 'absent' }, 4, text)).toBeNull()
  })
})
