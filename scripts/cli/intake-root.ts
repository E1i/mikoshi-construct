import type { BusPorts } from '../../src/command-tree.js'
import type { IntakeRepository, IntakeWrites } from '../intake/intake-repository.js'
import type { LimitEvent } from '../window/requests/limit.js'
import { existsSync, realpathSync } from 'node:fs'
import process from 'node:process'
import { runMain } from 'citty'
import { INTAKE_ACTOR_PREFIX } from '../../src/card/grammar.js'
import { createMain } from '../../src/command-tree.js'
import { WINDOW_SHARD_VARIABLE } from '../../src/commands/intake/confirm.js'
import { printExport, runExport } from '../../src/commands/intake/export.js'
import { createUi } from '../../src/ui/console.js'
import { resolveTheme } from '../../src/ui/theme.js'
import { BUS_CONTRACT } from '../core/bus-adapter.js'
import { cardBodyText } from '../core/card/card-bodies.js'
import { asksForHelp } from '../core/command-registry/consumer-commands.js'
import { constructCommand } from '../core/command-registry/owner-commands.js'
import { unendedWindowShardRows } from '../core/events-query.js'
import { builtEntry } from '../core/layout/built-entry.js'
import { BUS_DB_VARIABLE, defaultBusPath, ForeignBusRefused } from '../core/layout/bus-path.js'
import * as prs from '../core/pr/pr-readings.js'
import { machineDir } from '../core/quality/machine-sessions.js'
import { decisionReadsOf } from '../core/repositories/decision-repository.js'
import { windowShardRulesOf } from '../core/repositories/rule-repository.js'
import { busCardAdmissions, isOpenRelease, OPEN_A_RELEASE, RELEASE_FLAG } from '../intake/bus-intake.js'
import * as ports from '../intake/intake-ports.js'
import { intakeOpenedBy, intakeRepositoryOf, intakeWritesOf } from '../intake/intake-repository.js'
import * as run from '../intake/intake.js'
import { launchWaitsOf } from '../nodes/launch/lane-assign.js'
import { pathsClosedToSessions } from '../nodes/launch/launch-starter.js'
import { claudeAdapterWith } from '../ports/client/claude/adapter.js'
import { settingsFlag, shiftSettings } from '../ports/shift-settings.js'
import { cardHeadOf } from '../ports/witnesses.js'
import { signal } from '../supervisor/signal-sent.js'
import { limitEventKey, limitPortOf } from '../window/requests/limit.js'
import { tabWindowOf } from '../window/tab.js'
import { windowSessionOf } from '../window/window-heartbeat.js'
import { BOARD_BUS, launchesOf } from './board-page/board-bus.js'

const INTAKE_SUBCOMMAND = 'intake'
const RUN_RECORD_SUBCOMMAND = 'run-record'
const LIMIT_SUBCOMMAND = 'limit'
const MCP_SUBCOMMAND = 'mcp'
const OWN_SUBCOMMANDS: readonly (string | undefined)[] = [RUN_RECORD_SUBCOMMAND, LIMIT_SUBCOMMAND, MCP_SUBCOMMAND]
const LIMIT_ACTOR = `${INTAKE_ACTOR_PREFIX}${LIMIT_SUBCOMMAND}`
const EXPORT_FLAG = '--export'
const PLAIN_FLAG = '--plain'
const JOHNNY_FLAG = '--johnny'

type BusConnection = ReturnType<typeof BUS_CONTRACT.open>

export const busLadderRun = run.busLadderRun(intakeOpenedBy(BUS_CONTRACT))

function intakeOf(db: BusConnection): IntakeRepository {
  return intakeRepositoryOf(db, ports.INTAKE_BUS)
}

export function busIntakePorts(db: BusConnection, session?: string, release?: string, declarationsRoot?: string, intake: IntakeRepository = intakeOf(db)): BusPorts {
  const intakePorts = ports.busIntakePorts({ intake, decisions: decisionReadsOf(db) }, session, release, declarationsRoot)
  const baseWitnesses = ports.baseWitnessesOn({ stopGroup: signal, log: line => process.stderr.write(`${line}\n`) })
  return { ...intakePorts, cardAdmissions: Object.assign(intakePorts.cardAdmissions, { baseWitnesses, closedPaths: pathsClosedToSessions }), cardWaits: launchWaitsOf(launchesOf(db), Date.now), cardHead: cardHeadOf(process.cwd(), { prHead: card => prs.ofCard(db, card).filter(row => row.state === 'open').at(-1)?.head ?? null, body: card => cardBodyText(db, card) }) }
}

export function windowShardOfRun(client: Parameters<typeof windowSessionOf>[0], db: BusConnection, env: NodeJS.ProcessEnv, now: Date): string | null {
  return run.windowShardOfRun(windowShardRulesOf(db, { unendedWindowShardRows }), client, env, now)
}

export async function runBusIntake(db: BusConnection, argv: readonly string[], session?: string, declarationsRoot?: string): Promise<void> {
  const intake = intakeOf(db)
  const exportAt = argv.indexOf(EXPORT_FLAG)
  if (exportAt !== -1) {
    const ui = createUi(resolveTheme({ plain: argv.includes(PLAIN_FLAG), johnny: argv.includes(JOHNNY_FLAG) }))
    process.exitCode = printExport(ui, runExport({ card: argv[exportAt + 1] ?? '', admissions: busCardAdmissions(intake) }), text => process.stdout.write(text))
    return
  }
  const releaseAt = argv.indexOf(RELEASE_FLAG)
  const release = releaseAt === -1 ? undefined : argv[releaseAt + 1] ?? ''
  if (release !== undefined && !isOpenRelease(intake, release)) {
    process.stderr.write(`Refused: ${RELEASE_FLAG} ${release} names no open release in the bus; open it with ${OPEN_A_RELEASE} first. Nothing was admitted.\n`)
    process.exitCode = 1
    return
  }
  const rest = releaseAt === -1 ? argv : [...argv.slice(0, releaseAt), ...argv.slice(releaseAt + 2)]
  await runMain(createMain(() => BOARD_BUS, busIntakePorts(db, session, release, declarationsRoot, intake)), { rawArgs: [INTAKE_SUBCOMMAND, ...rest] })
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
  await runMain(createMain(() => BOARD_BUS, { ladderRun: busLadderRun }), { rawArgs: [...argv] })
}

function limitEventOn(intake: IntakeWrites): (event: LimitEvent) => void {
  return (event) => {
    intake.append({ ts: event.ts, type: event.type, actor: LIMIT_ACTOR, cardId: null, pr: null, head: null, dedupeKey: limitEventKey(event), payload: event.payload, legacy: false })
  }
}

export async function runLimitOn(intake: IntakeWrites, argv: readonly string[], env: NodeJS.ProcessEnv = process.env): Promise<void> {
  const client = claudeAdapterWith({ shiftSettings, settingsFlag })
  const inSession = windowSessionOf(client, env) !== null || tabWindowOf(client, env) !== null
  const machineLimit = limitPortOf({ dir: machineDir(env), inSession, now: () => new Date(), record: limitEventOn(intake) })
  await runMain(createMain(() => BOARD_BUS, { machineLimit }), { rawArgs: [...argv] })
}

async function runLimit(argv: readonly string[]): Promise<void> {
  const busPath = intakeBusPath()
  if (busPath === null)
    return
  const db = BUS_CONTRACT.open(busPath)
  try {
    await runLimitOn(intakeWritesOf(db, BUS_CONTRACT), argv)
  }
  finally {
    db.close()
  }
}

interface McpRoot {
  mcpPortsAt: (checkout: string, busPath: string, client: ReturnType<typeof claudeAdapterWith>) => BusPorts['mcp'] | null
}

async function runMcp(argv: readonly string[]): Promise<void> {
  const busPath = intakeBusPath()
  if (busPath === null)
    return
  const { mcpPortsAt } = await import(builtEntry(new URL('../supervisor/mcp-root.ts', import.meta.url), import.meta.url).url.href) as McpRoot
  const mcp = mcpPortsAt(process.cwd(), busPath, claudeAdapterWith({ shiftSettings, settingsFlag }))
  if (mcp === null) {
    refused(`Refused: ${process.cwd()} is not a checkout of the factory, and the check and the pull request of a card start from one; run construct-intake ${MCP_SUBCOMMAND} in the root of that checkout. Nothing was served.`)
    return
  }
  await runMain(createMain(() => BOARD_BUS, { mcp }), { rawArgs: [...argv] })
}

async function printHelp(argv: readonly string[]): Promise<void> {
  await runMain(createMain(() => BOARD_BUS), { rawArgs: OWN_SUBCOMMANDS.includes(argv[0]) ? [...argv] : [INTAKE_SUBCOMMAND, ...argv] })
}

export async function intakeMain(argv: readonly string[]): Promise<void> {
  if (asksForHelp(argv)) {
    await printHelp(argv)
    return
  }
  if (argv[0] === RUN_RECORD_SUBCOMMAND) {
    await runRunRecord(argv)
    return
  }
  if (argv[0] === LIMIT_SUBCOMMAND) {
    await runLimit(argv)
    return
  }
  if (argv[0] === MCP_SUBCOMMAND) {
    await runMcp(argv)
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
