import type { PullOfTail, SurvivorRow, TailsParts } from './tails-to-records.js'
import { existsSync, readFileSync, realpathSync } from 'node:fs'
import path from 'node:path'
import process from 'node:process'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'
import { fromArchivedCardRows } from '../core/archive.js'
import { PR_OBSERVED } from '../core/events/events.js'
import { defaultBusPath } from '../core/layout/bus-path.js'
import { MODULE_FILES } from '../core/layout/declarations.js'
import { messageOf } from '../core/layout/errors.js'
import { generatorOf } from '../core/layout/generated-files.js'
import { ofCard } from '../core/pr/pr-readings.js'
import { mutationRowsOf } from '../core/quality/mutation-rows.js'
import { cardBodyReadsOf } from '../core/repositories/card-body-repository.js'
import { mutationRepositoryOf } from '../core/repositories/mutation-repository.js'
import { hasLeftTheQueue } from '../core/repositories/review-repository.js'
import { moduleOfFile } from '../nodes/merge/mutation-survivors.js'
import { SUPERSEDED_TARGET } from '../nodes/review/bus-tail-intake.js'
import { isTest } from '../policy/touch-scope.js'
import { processGit } from '../ports/git.js'
import { ownerOfPull } from '../supervisor/composition-merge.js'
import { busContract, SESSION_BUS } from '../supervisor/composition.js'
import { movedLines, moveTails, pullLeftBy, rowsOf } from './tails-to-records.js'

const PREFIX = '[bus:tails-to-records] '
const CODE_FILE = /\.[cm]?[jt]sx?$/

function filesAt(root: string): TailsParts['files'] {
  const code = processGit.read(root, ['ls-files']).split('\n').filter(file => CODE_FILE.test(file) && !isTest(file) && generatorOf(file) === null)
  const texts = new Map<string, string | null>()
  const read = (file: string): string | null => existsSync(path.join(root, file)) ? readFileSync(path.join(root, file), 'utf8') : null
  return {
    code: () => code,
    textOf: (file) => {
      if (!texts.has(file))
        texts.set(file, read(file))
      return texts.get(file) ?? null
    },
  }
}

function pullInRowsOf(db: Parameters<typeof ofCard>[0], card: number): PullOfTail | null {
  return pullLeftBy(ofCard(db, card), () => busContract().slicesOf(db).where({ card }).slice(PR_OBSERVED, []))
}

function partsOf(db: ReturnType<typeof SESSION_BUS.openBus>, root: string): TailsParts {
  const bus = busContract()
  const registry = JSON.parse(readFileSync(path.join(root, MODULE_FILES), 'utf8')) as Record<string, string[]>
  return {
    bodies: cardBodyReadsOf(db),
    hasStarted: card => hasLeftTheQueue(bus.slicesOf(db).where({ card })),
    pullOf: card => pullInRowsOf(db, card) ?? fromArchivedCardRows(db, archive => pullInRowsOf(archive, card), null),
    ownerOf: pr => ownerOfPull(db, pr),
    moduleOf: file => moduleOfFile(registry, file),
    mutations: mutationRepositoryOf(db, { appendEvent: bus.appendEvent, rows: mutationRowsOf }),
    append: event => bus.appendEvent(db, event),
    together: work => bus.inTransaction(db, work),
    files: filesAt(root),
    closedAs: SUPERSEDED_TARGET,
    clock: () => new Date(),
  }
}

function run(write: boolean, rows: readonly SurvivorRow[]): number {
  const busPath = defaultBusPath()
  if (!existsSync(busPath)) {
    console.error(`${PREFIX}no bus at ${busPath}`)
    return 1
  }
  const db = write ? SESSION_BUS.openBus(busPath) : busContract().openReadOnly(busPath)
  try {
    for (const line of movedLines(moveTails(partsOf(db, process.cwd()), { write, rows }), write))
      console.log(`${PREFIX}${line}`)
    return 0
  }
  finally {
    db.close()
  }
}

function main(): number {
  try {
    const { values } = parseArgs({ options: { write: { type: 'boolean', default: false }, rows: { type: 'string' } } })
    return run(values.write, values.rows === undefined ? [] : rowsOf(readFileSync(values.rows, 'utf8')))
  }
  catch (error) {
    console.error(`${PREFIX}${messageOf(error)}`)
    return 1
  }
}

if (process.argv[1] !== undefined && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url))
  process.exitCode = main()
