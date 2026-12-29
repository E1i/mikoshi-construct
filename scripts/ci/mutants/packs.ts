import type { EditOf, PackEdit } from '../../core/quality/pack-edits.js'
import type { MutantProcess } from '../../ports/mutant-process.js'
import type { Git } from '../select.js'
import type { Mutant, MutantGenerator } from './generate.js'
import type { MutatedProject } from './project.js'
import type { ChildAnswer, ChildOrder } from './run.js'
import type { PackOutcomes } from './survivors.js'
import { existsSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { MODULE_FILES } from '../../core/layout/declarations.js'
import { messageOf } from '../../core/layout/errors.js'
import { mutationIdOf } from '../../core/quality/mutation-record.js'
import { editedTexts, editsFileOf, packEditsIn } from '../../core/quality/pack-edits.js'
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
  editOf: EditOf
}

interface Place {
  file: string
  code: string
}

interface OpenPack {
  process: MutantProcess
  deadlineMs: number
}

type Verdict = { outcome: 'killed' | 'survived' | 'gone' } | { outcome: 'unchecked', reason: string }

const KILLED: Verdict = { outcome: 'killed' }
const GONE: Verdict = { outcome: 'gone' }

function unchecked(reason: string): Verdict {
  return { outcome: 'unchecked', reason }
}

export function mutationIdsIn(text: string): string[] {
  return [...new Set([...text.matchAll(TITLE_OF_AN_ID)].map(([, , , id]) => id!))]
}

function textIn(root: string, file: string): string | null {
  const at = path.join(root, file)
  return statSync(at, { throwIfNoEntry: false })?.isFile() === true ? readFileSync(at, 'utf8') : null
}

export function packTestsIn(root: string, changed: readonly string[]): PackTest[] {
  return changed.flatMap((file) => {
    const module = PACK_TEST.exec(file)?.[1]
    const text = module === undefined ? null : textIn(root, file)
    return module === undefined || text === null ? [] : [{ file, module, ids: mutationIdsIn(text), editOf: packEditsIn(textIn(root, editsFileOf(file))) }]
  })
}

function fileByIdOfAnEdit(packs: readonly PackTest[]): Map<string, string> {
  return new Map(packs.flatMap(({ ids, editOf }) => ids.flatMap((id) => {
    const read = editOf(id)
    return read !== null && 'edit' in read ? [[id, read.edit.file] as const] : []
  })))
}

function placesOfEdit(root: string, edit: PackEdit): Place[] {
  const text = textIn(root, edit.file)
  return text === null ? [] : editedTexts(edit, text).map(code => ({ file: edit.file, code }))
}

class MutantsById {
  private readonly places = new Map<string, Place[]>()
  private readonly scanned = new Set<string>()
  private readonly sought: Set<string>

  constructor(private readonly host: PackHost, private readonly wanted: ReadonlySet<string>) {
    this.sought = new Set(wanted)
  }

  find(packs: readonly PackTest[]): ReadonlyMap<string, readonly Place[]> {
    const { read, project: { root } } = this.host
    const onlyHome = fileByIdOfAnEdit(packs)
    this.scan([...onlyHome.values()])
    for (const id of onlyHome.keys())
      this.sought.delete(id)
    const registry = path.join(root, MODULE_FILES)
    const modules = existsSync(registry) ? JSON.parse(readFileSync(registry, 'utf8')) as Record<string, string[]> : {}
    this.scan(packs.flatMap(({ module }) => modules[module] ?? []))
    if (this.sought.size > 0)
      this.scan(read(['ls-files', '-z']).split('\0'))
    return this.places
  }

  private scan(files: readonly string[]): void {
    for (const file of files) {
      if (this.sought.size === 0 || Date.now() >= this.host.until)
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
    if (!this.wanted.has(id))
      return
    this.places.set(id, [...this.places.get(id) ?? [], { file, code: applied(text, mutant) }])
    this.sought.delete(id)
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
  const outcomes: PackOutcomes = { killed: [], survived: [], gone: [], unchecked: [] }
  for (const [id, verdict] of verdicts) {
    if (verdict.outcome === 'unchecked')
      outcomes.unchecked.push({ id, reason: verdict.reason })
    else
      outcomes[verdict.outcome].push(id)
  }
  return outcomes
}

function linesOf({ killed, survived, gone, unchecked: left }: PackOutcomes, tests: number): string[] {
  return [
    `the pack tests: ${tests} changed files, ${killed.length} mutations killed, ${survived.length} survived, ${gone.length} gone, ${left.length} unchecked`,
    ...survived.map(id => `survived its pack test: ${TITLE}${id}`),
    ...gone.map(id => `gone, for its text left its file: ${TITLE}${id}`),
    ...left.map(({ id, reason }) => `unchecked by its pack test: ${TITLE}${id} — ${reason}`),
  ]
}

async function verdictIn({ editOf }: PackTest, id: string, made: readonly Place[] | undefined, judge: PackJudge, { until, project }: PackHost): Promise<Verdict> {
  const read = editOf(id)
  if (read !== null && 'refused' in read)
    return unchecked(read.refused)
  if (made !== undefined)
    return judge.verdictOf(id, made)
  if (until <= Date.now())
    return unchecked(TIME_RAN_OUT)
  if (read === null)
    return unchecked(NO_FILE_MAKES_IT)
  const places = placesOfEdit(project.root, read.edit)
  return places.length === 0 ? GONE : judge.verdictOf(id, places)
}

export async function judgePacks(changed: readonly string[], host: PackHost): Promise<PackOutcomes | null> {
  const packs = packTestsIn(host.project.root, changed)
  if (packs.length === 0)
    return null
  const places = new MutantsById(host, new Set(packs.flatMap(({ ids }) => ids))).find(packs)
  const verdicts = new Map<string, Verdict>()
  for (const pack of packs) {
    const judge = new PackJudge(host, pack.file)
    for (const id of pack.ids.filter(each => verdicts.get(each)?.outcome !== 'killed'))
      verdicts.set(id, await verdictIn(pack, id, places.get(id), judge, host))
    await judge.close()
  }
  const outcomes = sortedOut(verdicts)
  linesOf(outcomes, packs.length).forEach(line => host.log(line))
  return outcomes
}
