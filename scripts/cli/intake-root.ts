import type { DatabaseSync } from 'node:sqlite'
import type { PastCard } from '../../src/card/complexity.js'
import type { CardAdmissionsPort, CardEventPort } from '../../src/commands/intake/index.js'
import type { CardsOfTheBus } from '../../src/commands/intake/numbers.js'
import type { BusPorts } from '../../src/program.js'
import type { IntakeAdmission } from '../intake/bus-intake.js'
import type { LimitEvent } from '../window/requests/limit.js'
import type { SessionOwner } from '../window/window-heartbeat.js'
import { existsSync, realpathSync } from 'node:fs'
import process from 'node:process'
import { runMain } from 'citty'
import { WINDOW_SHARD_VARIABLE } from '../../src/commands/intake/confirm.js'
import { printExport, runExport } from '../../src/commands/intake/export.js'
import { createMain } from '../../src/program.js'
import { createUi } from '../../src/ui/console.js'
import { resolveTheme } from '../../src/ui/theme.js'
import { BUS_CONTRACT } from '../core/bus-adapter.js'
import { BUS_DB_VARIABLE, defaultBusPath, ForeignBusRefused } from '../core/bus-path.js'
import { busCardReads } from '../core/bus-readings.js'
import { cardReadsOf } from '../core/card-reads.js'
import { cardIdsInEvents, unendedWindowShardRows } from '../core/events-query.js'
import { machineDir } from '../core/machine-sessions.js'
import { constructCommand } from '../core/owner-commands.js'
import { INTAKE_ACTOR_PREFIX } from '../intake/admissions.js'
import * as intake from '../intake/bus-intake.js'
import { busHeldCards, OPEN_A_RELEASE, RELEASE_FLAG } from '../intake/bus-intake.js'
import * as run from '../intake/intake.js'
import { launchWaitsOf } from '../nodes/launch/lane-assign.js'
import { BusDecisions } from '../policy/decisions/index.js'
import { claudeAdapterWith } from '../ports/client/claude/adapter.js'
import { settingsFlag, shiftSettings } from '../ports/shift-settings.js'
import { LAUNCH_BUS } from '../supervisor/composition.js'
import { limitEventKey, limitPortOf } from '../window/requests/limit.js'
import { tabWindowOf } from '../window/tab.js'
import { windowSessionOf } from '../window/window-heartbeat.js'

const INTAKE_SUBCOMMAND = 'intake'
const RUN_RECORD_SUBCOMMAND = 'run-record'
const LIMIT_SUBCOMMAND = 'limit'
const LIMIT_ACTOR = `${INTAKE_ACTOR_PREFIX}${LIMIT_SUBCOMMAND}`
const EXPORT_FLAG = '--export'
const PLAIN_FLAG = '--plain'
const JOHNNY_FLAG = '--johnny'

export const busLadderRun = run.busLadderRun(BUS_CONTRACT)

export function intakeAdmissions(db: DatabaseSync): IntakeAdmission[] {
  return intake.intakeAdmissions(BUS_CONTRACT, db)
}

export function busIntakeAdmissions(busPath: string): IntakeAdmission[] {
  return intake.busIntakeAdmissions(BUS_CONTRACT, busPath)
}

export function busCardAdmissions(db: DatabaseSync): CardAdmissionsPort {
  return intake.busCardAdmissions(BUS_CONTRACT, db)
}

export function busCardEvents(db: DatabaseSync, session?: string, release?: string, declarationsRoot?: string): CardEventPort {
  return intake.busCardEvents(BUS_CONTRACT, db, session, release, declarationsRoot)
}

export function busCardHistory(db: DatabaseSync): PastCard[] {
  return intake.busCardHistory(BUS_CONTRACT, db)
}

export function windowShardOfRun(client: SessionOwner, db: DatabaseSync, env: NodeJS.ProcessEnv, now: Date): string | null {
  return run.windowShardOfRun({ unendedWindowShardRows }, client, db, env, now)
}

function heldCardsOf(db: DatabaseSync): CardsOfTheBus {
  return busHeldCards(db, { cards: cardReadsOf(db, busCardReads(db)), cardIdsInEvents: () => cardIdsInEvents(db), slicesOf: BUS_CONTRACT.slicesOf })
}

export function busIntakePorts(db: DatabaseSync, session?: string, release?: string, declarationsRoot?: string): BusPorts {
  return { cardEvents: busCardEvents(db, session, release, declarationsRoot), cardStates: () => heldCardsOf(db), cardHistory: () => busCardHistory(db), cardAdmissions: busCardAdmissions(db), decisions: new BusDecisions(db), cardWaits: launchWaitsOf(LAUNCH_BUS, db) }
}

export async function runBusIntake(db: DatabaseSync, argv: readonly string[], session?: string, declarationsRoot?: string): Promise<void> {
  const exportAt = argv.indexOf(EXPORT_FLAG)
  if (exportAt !== -1) {
    const ui = createUi(resolveTheme({ plain: argv.includes(PLAIN_FLAG), johnny: argv.includes(JOHNNY_FLAG) }))
    process.exitCode = printExport(ui, runExport({ card: argv[exportAt + 1] ?? '', admissions: busCardAdmissions(db) }), text => process.stdout.write(text))
    return
  }
  const releaseAt = argv.indexOf(RELEASE_FLAG)
  const release = releaseAt === -1 ? undefined : argv[releaseAt + 1] ?? ''
  if (release !== undefined && !intake.isOpenRelease(BUS_CONTRACT, db, release)) {
    process.stderr.write(`Refused: ${RELEASE_FLAG} ${release} names no open release in the bus; open it with ${OPEN_A_RELEASE} first. Nothing was admitted.\n`)
    process.exitCode = 1
    return
  }
  const rest = releaseAt === -1 ? argv : [...argv.slice(0, releaseAt), ...argv.slice(releaseAt + 2)]
  await runMain(createMain(busIntakePorts(db, session, release, declarationsRoot)), { rawArgs: [INTAKE_SUBCOMMAND, ...rest] })
}

function refused(message: string): null {
  process.stderr.write(`${message}\n`)
  process.exitCode = 1
  return null
}

function namesItsBus(): boolean {
  return (process.env[BUS_DB_VARIABLE] ?? '') !== ''
}

function intakeBusPath(): string | null {
  try {
    const busPath = defaultBusPath()
    if (namesItsBus() || existsSync(busPath))
      return busPath
    return refused(`Refused: no bus at ${busPath}, and a card number comes only from the bus; run construct-factory or ${constructCommand('attach')} in this repository first, or name the bus in ${BUS_DB_VARIABLE}. No bus was created and no number assigned.`)
  }
  catch (error) {
    if (!(error instanceof ForeignBusRefused))
      throw error
    return refused(error.message)
  }
}

async function runRunRecord(argv: readonly string[]): Promise<void> {
  await runMain(createMain({ ladderRun: busLadderRun }), { rawArgs: [...argv] })
}

function limitEventOn(db: DatabaseSync): (event: LimitEvent) => void {
  return (event) => {
    BUS_CONTRACT.appendEvent(db, { ts: event.ts, type: event.type, actor: LIMIT_ACTOR, cardId: null, pr: null, head: null, dedupeKey: limitEventKey(event), payload: event.payload, legacy: false })
  }
}

export async function runLimitOn(db: DatabaseSync, argv: readonly string[], env: NodeJS.ProcessEnv = process.env): Promise<void> {
  const client = claudeAdapterWith({ shiftSettings, settingsFlag })
  const inSession = windowSessionOf(client, env) !== null || tabWindowOf(client, env) !== null
  const machineLimit = limitPortOf({ dir: machineDir(env), inSession, now: () => new Date(), record: limitEventOn(db) })
  await runMain(createMain({ machineLimit }), { rawArgs: [...argv] })
}

async function runLimit(argv: readonly string[]): Promise<void> {
  const busPath = intakeBusPath()
  if (busPath === null)
    return
  const db = BUS_CONTRACT.open(busPath)
  try {
    await runLimitOn(db, argv)
  }
  finally {
    db.close()
  }
}

export async function intakeMain(argv: readonly string[]): Promise<void> {
  if (argv[0] === RUN_RECORD_SUBCOMMAND) {
    await runRunRecord(argv)
    return
  }
  if (argv[0] === LIMIT_SUBCOMMAND) {
    await runLimit(argv)
    return
  }
  const busPath = intakeBusPath()
  if (busPath === null)
    return
  const db = BUS_CONTRACT.open(busPath)
  const client = claudeAdapterWith({ shiftSettings, settingsFlag })
  try {
    const shard = windowShardOfRun(client, db, process.env, new Date())
    if (shard !== null)
      process.env[WINDOW_SHARD_VARIABLE] = shard
    await runBusIntake(db, argv, client.ownSession(process.env) ?? undefined, process.cwd())
  }
  finally {
    db.close()
  }
}

if (process.argv[1] !== undefined && realpathSync(process.argv[1]) === import.meta.filename)
  await intakeMain(process.argv.slice(2))
