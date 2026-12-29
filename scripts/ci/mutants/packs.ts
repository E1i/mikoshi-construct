import type { MutantProcess } from '../../ports/mutant-process.js'
import type { Git } from '../select.js'
import type { Mutant, MutantGenerator } from './generate.js'
import type { MutatedProject } from './project.js'
import type { ChildAnswer, ChildOrder } from './run.js'
import type { PackOutcomes } from './survivors.js'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { MODULE_FILES } from '../../core/layout/declarations.js'
import { messageOf } from '../../core/layout/errors.js'
import { mutationIdOf } from '../../core/quality/mutation-record.js'
import { TIME_RAN_OUT } from '../gate-mutations.js'
import { applied, everyLine } from './generate.js'
import { CLOSE_MS, HANGS_AFTER_CLEAN_RUNS } from './run.js'
import { survivorOf } from './survivors.js'

export const NO_FILE_MAKES_IT = 'no file of this commit makes a mutation of its id'
export const LEAST_PACK_DEADLINE_MS = 90_000

const PACK_TEST = /^scripts\/tests\/mutations\/(.+)-\d+\.test\.ts$/
const TITLE_OF_AN_ID = /(['"`])(M([0-9a-f]{64}))\1/g
const TITLE = 'M'

export interface PackHost {
  read: Git
  project: Pick<MutatedProject, 'root' | 'isMutated'>
  generator: Pick<MutantGenerator, 'mutantsOf'>
  start: () => MutantProcess
  until: number
  log: (line: string) => void
  leastDeadlineMs?: number
}

export interface PackTest {
  file: string
  module: string
  ids: string[]
}

interface Place {
  file: string
  code: string
}

interface OpenPack {
  process: MutantProcess
  deadlineMs: number
}

type Verdict = { outcome: 'killed' | 'survived' } | { outcome: 'unchecked', reason: string }

const KILLED: Verdict = { outcome: 'killed' }

function unchecked(reason: string): Verdict {
  return { outcome: 'unchecked', reason }
}

export function mutationIdsIn(text: string): string[] {
  return [...new Set([...text.matchAll(TITLE_OF_AN_ID)].map(([, , , id]) => id!))]
}

export function packTestsIn(root: string, changed: readonly string[]): PackTest[] {
  return changed.flatMap((file) => {
    const module = PACK_TEST.exec(file)?.[1]
    const at = path.join(root, file)
    return module === undefined || !existsSync(at) ? [] : [{ file, module, ids: mutationIdsIn(readFileSync(at, 'utf8')) }]
  })
}

class MutantsById {
  private readonly places = new Map<string, Place[]>()
  private readonly scanned = new Set<string>()

  constructor(private readonly host: PackHost, private readonly wanted: ReadonlySet<string>) {}

  find(packs: readonly PackTest[]): ReadonlyMap<string, readonly Place[]> {
    const { read, project: { root } } = this.host
    const registry = path.join(root, MODULE_FILES)
    const modules = existsSync(registry) ? JSON.parse(readFileSync(registry, 'utf8')) as Record<string, string[]> : {}
    this.scan(packs.flatMap(({ module }) => modules[module] ?? []))
    if (!this.foundAll())
      this.scan(read(['ls-files', '-z']).split('\0'))
    return this.places
  }

  private foundAll(): boolean {
    return this.places.size === this.wanted.size
  }

  private scan(files: readonly string[]): void {
    for (const file of files) {
      if (this.foundAll() || Date.now() >= this.host.until)
        return
      if (!this.scanned.has(file) && this.host.project.isMutated(file))
        this.scanOne(file)
      this.scanned.add(file)
    }
  }

  private scanOne(file: string): void {
    const at = path.join(this.host.project.root, file)
    if (!existsSync(at))
      return
    const text = readFileSync(at, 'utf8')
    for (const mutant of this.host.generator.mutantsOf(text, everyLine(text), file))
      this.keep(file, text, mutant)
  }

  private keep(file: string, text: string, mutant: Mutant): void {
    const id = mutationIdOf(survivorOf(file, text, mutant))
    if (this.wanted.has(id))
      this.places.set(id, [...this.places.get(id) ?? [], { file, code: applied(text, mutant) }])
  }
}

class PackJudge {
  private open: OpenPack | null = null

  constructor(private readonly host: PackHost, private readonly test: string) {}

  async verdictOf(id: string, places: readonly Place[]): Promise<Verdict> {
    for (const place of places) {
      const verdict = await this.verdictAt(id, place)
      if (verdict.outcome !== 'killed')
        return verdict
    }
    return KILLED
  }

  async close(): Promise<void> {
    const open = this.open
    this.open = null
    await open?.process.stop({ order: 'close' } satisfies ChildOrder, CLOSE_MS)
  }

  private left(): number {
    return this.host.until - Date.now()
  }

  private async verdictAt(id: string, place: Place): Promise<Verdict> {
    if (this.left() <= 0)
      return unchecked(TIME_RAN_OUT)
    try {
      return await this.opened() ?? await this.judge(this.open!, id, place)
    }
    catch (error) {
      await this.close()
      return unchecked(`its run fell: ${messageOf(error)}`)
    }
  }

  private async opened(): Promise<Verdict | null> {
    if (this.open !== null)
      return null
    const process = this.host.start()
    const reply = await process.ask({ order: 'open', tests: [this.test], skipping: null, toTheEnd: true } satisfies ChildOrder, this.left())
    if (reply.kind === 'late')
      return unchecked(TIME_RAN_OUT)
    const answer = reply.kind === 'answer' ? reply.answer as ChildAnswer : { outcome: reply.kind, why: reply.why, ms: 0 }
    this.open = { process, deadlineMs: Math.max(this.host.leastDeadlineMs ?? LEAST_PACK_DEADLINE_MS, HANGS_AFTER_CLEAN_RUNS * answer.ms) }
    if (answer.outcome === 'survived')
      return null
    await this.close()
    return unchecked(`its pack test is not green on the unmutated code: ${answer.why}`)
  }

  private async judge({ process, deadlineMs }: OpenPack, id: string, { file, code }: Place): Promise<Verdict> {
    const left = this.left()
    const at = path.join(this.host.project.root, file)
    const unmutated = readFileSync(at)
    try {
      writeFileSync(at, code)
      const reply = await process.ask({ order: 'on-disk', file, title: `${TITLE}${id}` } satisfies ChildOrder, Math.min(deadlineMs, left))
      if (reply.kind === 'answer') {
        const { outcome, why } = reply.answer as ChildAnswer
        return outcome === 'killed' || outcome === 'survived' ? { outcome } : unchecked(why ?? outcome)
      }
      this.open = null
      if (reply.kind === 'ended')
        return unchecked(`its process ended: ${reply.why}`)
      return unchecked(left < deadlineMs ? TIME_RAN_OUT : `its pack test ran past the deadline of ${Math.round(deadlineMs / 1000)} seconds`)
    }
    finally {
      writeFileSync(at, unmutated)
    }
  }
}

function sortedOut(verdicts: ReadonlyMap<string, Verdict>): PackOutcomes {
  const outcomes: PackOutcomes = { killed: [], survived: [], unchecked: [] }
  for (const [id, verdict] of verdicts) {
    if (verdict.outcome === 'unchecked')
      outcomes.unchecked.push({ id, reason: verdict.reason })
    else
      outcomes[verdict.outcome].push(id)
  }
  return outcomes
}

function linesOf({ killed, survived, unchecked: left }: PackOutcomes, tests: number): string[] {
  return [
    `the pack tests: ${tests} changed files, ${killed.length} mutations killed, ${survived.length} survived, ${left.length} unchecked`,
    ...survived.map(id => `survived its pack test: ${TITLE}${id}`),
    ...left.map(({ id, reason }) => `unchecked by its pack test: ${TITLE}${id} — ${reason}`),
  ]
}

export async function judgePacks(changed: readonly string[], host: PackHost): Promise<PackOutcomes | null> {
  const packs = packTestsIn(host.project.root, changed)
  if (packs.length === 0)
    return null
  const places = new MutantsById(host, new Set(packs.flatMap(({ ids }) => ids))).find(packs)
  const verdicts = new Map<string, Verdict>()
  for (const { file, ids } of packs) {
    const judge = new PackJudge(host, file)
    for (const id of ids.filter(each => verdicts.get(each)?.outcome !== 'killed')) {
      const found = places.get(id)
      verdicts.set(id, found === undefined ? unchecked(host.until <= Date.now() ? TIME_RAN_OUT : NO_FILE_MAKES_IT) : await judge.verdictOf(id, found))
    }
    await judge.close()
  }
  const outcomes = sortedOut(verdicts)
  linesOf(outcomes, packs.length).forEach(line => host.log(line))
  return outcomes
}
