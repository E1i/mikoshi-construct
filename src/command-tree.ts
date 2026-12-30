import type { ArgsDef, CommandDef, CommandMeta } from 'citty'
import type { BoardPort, BoardReading } from './commands/board/index.js'
import type { QuestionLines } from './commands/board/screens.js'
import type { AdmitOptions } from './commands/intake/admit.js'
import type { CardAdmissionsPort, CardEventPort, CardHistoryPort, CardStatesPort } from './commands/intake/index.js'
import type { MutationJudgedPort } from './commands/mutate/journal.js'
import { homedir } from 'node:os'
import path from 'node:path'
import process from 'node:process'
import { isTTY } from '@clack/prompts'
import { defineCommand, showUsage } from 'citty'
import { constructCommand, pnpmCommand } from '../scripts/core/command-registry/owner-commands.js'
import { busExpected, busPathOf } from '../scripts/core/layout/bus-path.js'
import { invokerOf, OWNER_CHANNEL_HOME, ownerChannelOfBus, refuseWithoutOwnerIdentity, sayToOwnerChannel } from '../scripts/owner/channel.js'
import { printAtlas, runAtlas } from './atlas/index.js'
import { attachExitOf, printEntryProtocol, readAttachRecord, runAttach, runAttachUpgrade } from './commands/attach/index.js'
import { busReaderAt } from './commands/board/bus.js'
import { BOARD_EXIT, boardJson, exitOnceYielded, printBoard, PRS_FROM_STDIN, rawSectionsAsked, readBoard, runLiveBoard, STALE_HOURS } from './commands/board/index.js'
import { inAWindowOrCardSession, servesLiveBoard } from './commands/board/server.js'
import { CLIENT_EXIT, CLIENT_ROLE_NAMES, printClient, runClient } from './commands/client.js'
import { COST_EXIT, costExpect, costJson, costReport, expectLines, expectRefusal, printCost } from './commands/cost/index.js'
import { askDetach, DETACH_EXIT } from './commands/detach/index.js'
import { DOCTOR_EXIT, doctorJson, factoryChecklist, factoryChecklistExit, factoryChecklistJson, printDoctor, printFactoryChecklist, runDoctor } from './commands/doctor/index.js'
import { modelPicture, printGraph } from './commands/graph.js'
import { INIT_EXIT, runInit } from './commands/init.js'
import { printAdmit, runAdmit } from './commands/intake/admit.js'
import { listFlagOf, runAmend } from './commands/intake/amend.js'
import { defaultParking, INTAKE_EXIT, printIntake, readStdinToEnd, runIntake } from './commands/intake/index.js'
import { printMove, runMove } from './commands/intake/move.js'
import { MACHINE_LIMIT_ARGS, runLimitCommand } from './commands/limit.js'
import { MCP_EXIT, runMcp } from './commands/mcp/index.js'
import { applyExit, applyJson, applyMutation, judgeExit, judgeJson, printApply, printJudge, REPORT_FORMATS, runJudge } from './commands/mutate/index.js'
import { printRunRecord, runRecord } from './commands/run-record.js'
import { printDetectReport, SOULKILL_EXIT, soulkillJson } from './commands/soulkill.js'
import { applySync, printSync, printSyncApply, runSync, SYNC_NO_MANIFEST_JSON, syncApplyExit, syncApplyJson, syncExit, syncJson } from './commands/sync/index.js'
import { DEFAULT_ROW_LIMIT_S, runVerifyClient, VERIFY_CLIENT_EXIT } from './commands/verify-client.js'
import { detect } from './detect/index.js'
import { FAILED_EXIT, flatlineFor, reported } from './failure.js'
import { typedSpellings, unknownFlags } from './known-flags.js'
import { AI_TARGETS, DEFAULT_REVIEW_MODEL, MUTATIONS_RUNS, PRESET_IDS, REVIEW_PROVIDERS } from './presets/index.js'
import { createUi, stderrWriter, stdoutWriter } from './ui/console.js'
import { LORE, PLAIN_LORE } from './ui/lore/index.js'

import { createClackPrompter } from './ui/prompts.js'
import { resolveTheme } from './ui/theme.js'
import { VERSION } from './version.js'

export type BoardBusOfTheRoot = () => BoardPort

const commonArgs = {
  dir: { type: 'string', description: 'Target directory', default: '.' },
  plain: { type: 'boolean', description: 'No colors, no lore (CI-friendly)', default: false },
  johnny: { type: 'boolean', description: 'Wake up, Netrunner.', default: false },
} as const

const CLIENT_FLAG = { type: 'string', description: 'The client of this checkout, written to clients.json of this machine' } as const

function ui(args: { plain: boolean, johnny: boolean }, write = stdoutWriter) {
  return createUi(resolveTheme({ plain: args.plain, johnny: args.johnny }), write)
}

const ROOT_META = {
  name: 'construct',
  version: VERSION,
  description: 'mikoshi-construct — bootstrap for AI-native software projects',
}

const MUTATE_META = { name: 'mutate', description: 'Apply a named wrong implementation and judge it from the report the runner hands over; runs no test itself' }

function withKnownFlags<T extends ArgsDef>(def: CommandDef<T>, parentMeta: CommandMeta): CommandDef<T> {
  const { run, args } = def
  if (run == null || args == null || typeof args !== 'object')
    return def
  const argsDef = args as T
  const wrapped: CommandDef<T> = {
    ...def,
    run: async (context) => {
      const unknown = unknownFlags(argsDef, context.args as unknown as Record<string, unknown>)
      if (unknown.length === 0)
        return run(context)
      const plain = resolveTheme({ plain: context.args.plain as boolean | undefined, johnny: context.args.johnny as boolean | undefined }).name === 'plain'
      await showUsage(wrapped as CommandDef, { meta: parentMeta })
      console.error((plain ? PLAIN_LORE : LORE).unknownFlag(typedSpellings(unknown, context.rawArgs)))
      process.exitCode = FAILED_EXIT
    },
  }
  return wrapped
}

const init = withKnownFlags(defineCommand({
  meta: { name: 'init', description: 'Materialize the construct: architecture, contracts, harness, AI instructions' },
  args: {
    ...commonArgs,
    preset: { type: 'enum', options: PRESET_IDS, description: `Preset: ${PRESET_IDS.join(' | ')}` },
    ai: { type: 'enum', options: AI_TARGETS, description: 'AI target: claude | cursor | both (default: claude)' },
    name: { type: 'string', description: 'Project name (defaults to the directory name)' },
    review: { type: 'enum', options: REVIEW_PROVIDERS, description: 'AI code review on pull requests: claude | none (default: none)' },
    reviewModel: { type: 'string', description: `Model for the review workflow (default: ${DEFAULT_REVIEW_MODEL})` },
    harness: { type: 'string', description: 'The harness command the ladder verifies with; nothing is assumed' },
    lanes: { type: 'string', description: 'How many parallel lanes the bus runs, recorded in construct.json' },
    mutations: { type: 'enum', options: MUTATIONS_RUNS, description: 'Mutation testing in the CI: ci | off (default: ci in a new project)' },
    mutationMinutes: { type: 'string', description: 'How many minutes the mutations of a pull request may take (default: 15)' },
    mcp: { type: 'boolean', description: 'Register the construct MCP server with the selected agents (default: off)' },
    client: CLIENT_FLAG,
    yes: { type: 'boolean', alias: 'y', description: 'Non-interactive: take defaults and skip the confirmation', default: false },
    dryRun: { type: 'boolean', description: 'Print the plan, write nothing', default: false },
  },
  async run({ args }) {
    const console = ui(args)
    console.banner(VERSION, args.johnny)
    try {
      const prompter = isTTY(process.stdout) && process.stdin.isTTY === true ? createClackPrompter(console.lore) : undefined
      const result = await runInit(console, { dir: args.dir, preset: args.preset, ai: args.ai, name: args.name, review: args.review, reviewModel: args.reviewModel, harness: args.harness, lanes: args.lanes, mutations: args.mutations, mutationMinutes: args.mutationMinutes, mcp: args.mcp, client: args.client, yes: args.yes, dryRun: args.dryRun }, prompter)
      process.exitCode = INIT_EXIT[result.status]
    }
    catch (error) {
      flatlineFor(console, error)
      process.exitCode = FAILED_EXIT
    }
  },
}), ROOT_META)

const attach = withKnownFlags(defineCommand({
  meta: { name: 'attach', description: 'Attach the /plan and /implement carriers to a repository the construct did not write, hidden through .git/info/exclude (alias: jack-in)' },
  args: {
    ...commonArgs,
    harness: { type: 'string', description: 'The harness command the ladder verifies with; nothing is assumed' },
    requiredCheck: { type: 'string', description: 'The name of the CI check run the bus waits for; recorded in .construct/attach.json' },
    ai: { type: 'enum', options: AI_TARGETS, description: 'AI target: claude (cursor and both are refused)' },
    lanes: { type: 'string', description: 'How many parallel lanes the bus runs, recorded in .construct/attach.json' },
    serve: { type: 'string', description: 'The command that brings the server up for a browser witness; needs --serveUrl' },
    serveUrl: { type: 'string', description: 'The URL that answers once the server is up; needs --serve' },
    mutations: { type: 'enum', options: MUTATIONS_RUNS, description: 'Mutation testing in the CI: ci | off; ci writes one workflow a person commits (default: off)' },
    mutationMinutes: { type: 'string', description: 'How many minutes the mutations of a pull request may take (default: 15)' },
    mcp: { type: 'boolean', description: 'Register the MCP server construct-intake mcp in an untracked .mcp.json; your own servers stay; detach cuts the entry out', default: false },
    client: CLIENT_FLAG,
    yes: { type: 'boolean', alias: 'y', description: 'Non-interactive: skip the confirmation; needs --harness', default: false },
    entry: { type: 'boolean', description: 'Print the entry protocol the agent follows to propose one harness; reads and writes nothing', default: false },
    upgrade: { type: 'boolean', description: 'Rewrite the carriers to this version and add the browser lab exclusion to the local settings; data, handoff and bus stay', default: false },
  },
  async run({ args }) {
    const console = ui(args)
    console.banner(VERSION, args.johnny)
    try {
      if (args.entry) {
        printEntryProtocol(console)
        return
      }
      const prompter = isTTY(process.stdout) && process.stdin.isTTY === true ? createClackPrompter(console.lore) : undefined
      const options = { dir: args.dir, harness: args.harness, requiredCheck: args.requiredCheck, ai: args.ai, lanes: args.lanes, serve: args.serve, serveUrl: args.serveUrl, mutations: args.mutations, mutationMinutes: args.mutationMinutes, mcp: args.mcp, client: args.client, yes: args.yes }
      const result = args.upgrade ? await runAttachUpgrade(console, options, prompter) : await runAttach(console, options, prompter)
      process.exitCode = attachExitOf(result)
    }
    catch (error) {
      flatlineFor(console, error)
      process.exitCode = FAILED_EXIT
    }
  },
}), ROOT_META)

const detach = withKnownFlags(defineCommand({
  meta: { name: 'detach', description: 'Remove what attach wrote and nothing else: the recorded files, their empty directories, the exclude block and the record (alias: jack-out)' },
  args: {
    ...commonArgs,
    yes: { type: 'boolean', alias: 'y', description: 'Non-interactive: print what goes and remove it without asking', default: false },
  },
  async run({ args }) {
    const console = ui(args)
    console.banner(VERSION, args.johnny)
    try {
      const prompter = isTTY(process.stdout) && process.stdin.isTTY === true ? createClackPrompter(console.lore) : undefined
      const result = await askDetach(console, { dir: args.dir, yes: args.yes }, prompter)
      process.exitCode = DETACH_EXIT[result.status]
    }
    catch (error) {
      flatlineFor(console, error)
      process.exitCode = FAILED_EXIT
    }
  },
}), ROOT_META)

const soulkill = withKnownFlags(defineCommand({
  meta: { name: 'soulkill', description: 'Extract the facts about a repository without writing anything (alias: inspect, capture)' },
  args: {
    ...commonArgs,
    json: { type: 'boolean', description: 'Machine-readable report', default: false },
  },
  run({ args }) {
    const report = detect(args.dir)
    process.exitCode = SOULKILL_EXIT.reported
    if (args.json) {
      process.stdout.write(`${JSON.stringify(soulkillJson(report), null, 2)}\n`)
      return
    }
    const console = ui(args)
    console.banner(VERSION, args.johnny)
    console.soulkiller()
    console.line()
    printDetectReport(console, report)
  },
}), ROOT_META)

function doctorCommand(boardBus: BoardBusOfTheRoot) {
  return withKnownFlags(defineCommand({
    meta: { name: 'doctor', description: 'Check that the construct baseline and discovery are intact' },
    args: {
      ...commonArgs,
      json: { type: 'boolean', description: 'Machine-readable report', default: false },
      factory: { type: 'boolean', description: 'The factory start check: goes or does not go for every item, each red one with the command that turns it green', default: false },
    },
    run({ args }) {
      const console = ui(args, args.json ? stderrWriter : stdoutWriter)
      const failed = reported(console, () => {
        if (args.factory) {
          const checklist = factoryChecklist(path.resolve(args.dir), boardBus().readOnly)
          if (args.json)
            process.stdout.write(`${JSON.stringify(factoryChecklistJson(checklist), null, 2)}\n`)
          process.exitCode = args.json ? factoryChecklistExit(checklist) : printFactoryChecklist(console, checklist)
          return
        }
        const result = runDoctor(args.dir)
        if (args.json) {
          process.stdout.write(`${JSON.stringify(doctorJson(result), null, 2)}\n`)
          process.exitCode = result == null ? DOCTOR_EXIT.noManifest : ('state' in result ? DOCTOR_EXIT.ok : (result.ok ? DOCTOR_EXIT.ok : DOCTOR_EXIT.notOk))
          return
        }
        process.exitCode = printDoctor(console, result)
      })
      if (failed !== 0)
        process.exitCode = failed
    },
  }), ROOT_META)
}

const CLEAR_SCREEN = '\u001B[2J\u001B[3J\u001B[H'
const IN_A_SESSION = inAWindowOrCardSession(env => invokerOf(env, null))

async function serveBoard(args: { plain: boolean, johnny: boolean }): Promise<void> {
  const screen = ui(args)
  try {
    const opening = await runLiveBoard(screen, process.env, path.join(homedir(), OWNER_CHANNEL_HOME), IN_A_SESSION)
    if (opening.status === 'refused')
      return refuseWithoutOwnerIdentity(constructCommand('board'), invokerOf(process.env, null))
    await exitOnceYielded(screen, opening)
  }
  catch (error) {
    flatlineFor(screen, error)
    process.exitCode = FAILED_EXIT
  }
}

function boardCommand(boardBus: BoardBusOfTheRoot, questionLines?: QuestionLines) {
  return withKnownFlags(defineCommand({
    meta: {
      name: 'board',
      description: 'With no flag, outside a window or card session, serves the live board and the owner terminal on 127.0.0.1, prints its address and opens it in the browser. With a flag: where each task stands, from the ladder runs in .construct/runs.jsonl and the pull request list that gh pr list wrote and --prs hands over; the CLI runs no gh and writes no file. Rows that wait for you are red; a row older than 4 hours is stale (--stale); a run finished or a pull request merged more than 12 hours ago is hidden unless --all',
    },
    args: {
      ...commonArgs,
      prs: { type: 'string', description: 'JSON file written by gh pr list, or - for stdin' },
      all: { type: 'boolean', description: 'Also show what is older than 12 hours, superseded or closed', default: false },
      stale: { type: 'string', description: 'Hours after which an open row is stale', default: String(STALE_HOURS) },
      every: { type: 'string', description: 'Redraw every <seconds>' },
      json: { type: 'boolean', description: 'Machine-readable board (format user-board/1)', default: false },
      geek: { type: 'boolean', description: 'Show the raw ledger and pull request sections instead of Flow, Backlog and Services', default: false },
    },
    async run({ args }) {
      const console = ui(args, stderrWriter)
      const refuse = (message: string): void => {
        console.flatline(message)
        process.exitCode = FAILED_EXIT
      }
      const lore = console.lore
      if (servesLiveBoard(args, IN_A_SESSION(process.env), STALE_HOURS))
        return serveBoard(args)
      const staleHours = Number(args.stale)
      const everySeconds = args.every === undefined ? undefined : Number(args.every)
      if (!(staleHours > 0))
        return refuse(lore.boardStaleInvalid)
      if (everySeconds !== undefined && !(Number.isInteger(everySeconds) && everySeconds >= 1))
        return refuse(lore.boardEveryInvalid)
      if (everySeconds !== undefined && args.json)
        return refuse(lore.boardEveryWithJson)
      if (everySeconds !== undefined && args.prs === PRS_FROM_STDIN)
        return refuse(lore.boardEveryWithStdin)
      const dir = path.resolve(args.dir)
      const frame = (): BoardReading => readBoard(dir, boardBus(), { all: args.all, staleHours, prs: args.prs, readStdin: () => readStdinToEnd(), bus: args.json ? undefined : busReaderAt(busPathOf(process.env, homedir(), dir)), version: VERSION, mode: process.env.CONSTRUCT_MODE === 'hijack' ? 'hijack' : undefined, geek: rawSectionsAsked({ geek: args.geek, all: args.all, staleHours, prs: args.prs }) })
      try {
        if (args.json) {
          process.stdout.write(`${JSON.stringify(boardJson(frame()), null, 2)}\n`)
          process.exitCode = BOARD_EXIT.shown
          return
        }
        const screen = ui(args)
        let again = true
        do {
          again = everySeconds !== undefined
          if (everySeconds !== undefined && screen.theme.name !== 'plain')
            process.stdout.write(CLEAR_SCREEN)
          process.exitCode = printBoard(screen, frame(), questionLines)
          if (everySeconds !== undefined)
            await new Promise(resolve => setTimeout(resolve, everySeconds * 1000))
        } while (again)
      }
      catch (error) {
        flatlineFor(console, error)
        process.exitCode = FAILED_EXIT
      }
    },
  }), ROOT_META)
}

const COST_EXPECT_JSON_SCHEMA_VERSION = 1

function costCommand(boardBus: BoardBusOfTheRoot) {
  return withKnownFlags(defineCommand({
    meta: { name: 'cost', description: 'Token usage of the /implement runs recorded for this directory (from Claude Code session data)' },
    args: {
      ...commonArgs,
      last: { type: 'boolean', description: 'Only the most recent run', default: false },
      json: { type: 'boolean', description: 'Machine-readable report', default: false },
      expect: { type: 'boolean', description: 'Forecast the next run from the done runs in .construct/runs.jsonl', default: false },
      effort: { type: 'string', description: 'Effort the forecast is for: low, medium or high (needs --expect)' },
    },
    run({ args }) {
      const console = ui(args, args.json || args.expect || args.effort != null ? stderrWriter : stdoutWriter)
      const failed = reported(console, () => {
        const refusal = expectRefusal(args.expect, args.effort, console.lore)
        if (refusal !== null) {
          console.flatline(refusal)
          process.exitCode = FAILED_EXIT
          return
        }
        if (args.expect) {
          const warnings: string[] = []
          const result = costExpect(path.resolve(args.dir), { effort: args.effort, lore: console.lore, warnings })
          for (const warning of warnings)
            console.line(warning)
          const { line, head, sources, notes, steps } = result
          process.stdout.write(args.json ? `${JSON.stringify({ schemaVersion: COST_EXPECT_JSON_SCHEMA_VERSION, line, head, sources, notes, steps }, null, 2)}\n` : `${expectLines(result, console.lore).join('\n')}\n`)
          return
        }
        const report = costReport(path.resolve(args.dir), { bus: boardBus() })
        if (args.json) {
          process.stdout.write(`${JSON.stringify(costJson(report, args.last), null, 2)}\n`)
          process.exitCode = COST_EXIT[report.status]
          return
        }
        process.exitCode = printCost(console, report, args.last)
      })
      if (failed !== 0)
        process.exitCode = failed
    },
  }), ROOT_META)
}

const graph = withKnownFlags(defineCommand({
  meta: { name: 'graph', description: 'Draw what this repository claims, and the evidence under it, as a Mermaid diagram on stdout' },
  args: commonArgs,
  run({ args }) {
    const console = ui(args, stderrWriter)
    const failed = reported(console, () => {
      process.exitCode = printGraph(console, modelPicture(args.dir), stdoutWriter)
    })
    if (failed !== 0)
      process.exitCode = failed
  },
}), ROOT_META)

const atlas = withKnownFlags(defineCommand({
  meta: { name: 'atlas', description: 'Discover the code into the Engram and build the Atlas page from it: one self-contained HTML file, written into no tracked file' },
  args: {
    ...commonArgs,
    out: { type: 'string', description: 'Write the page here instead of .construct/atlas.html' },
  },
  run({ args }) {
    const console = ui(args)
    const failed = reported(console, () => {
      const attached = readAttachRecord(path.resolve(args.dir)) != null
      process.exitCode = printAtlas(console, runAtlas({ dir: args.dir, home: homedir(), attached, out: args.out }))
    })
    if (failed !== 0)
      process.exitCode = failed
  },
}), ROOT_META)

export const SAY_EXIT = { said: 0, noWords: 2 } as const

const say = withKnownFlags(defineCommand({
  meta: { name: 'say', description: 'Write the owner\'s words, with the time, as one unused answer in the owner channel of this repository\'s bus (~/.construct-owner/answers for the machine bus, ~/.construct-owner/answers/<repo-id> for a repository bus), the channel an owner decision is accepted from' },
  args: {
    plain: commonArgs.plain,
    johnny: commonArgs.johnny,
  },
  run({ args }) {
    const console = ui(args)
    const refused = reported(console, () => refuseWithoutOwnerIdentity(constructCommand('say'), invokerOf(process.env, null)))
    if (refused !== 0) {
      process.exitCode = refused
      return
    }
    const words = args._.join(' ').trim()
    if (words === '') {
      console.flatline(console.lore.sayNeedsWords)
      process.exitCode = SAY_EXIT.noWords
      return
    }
    const failed = reported(console, () => {
      console.ok(console.lore.ownerSaid(sayToOwnerChannel(ownerChannelOfBus(homedir(), busPathOf(process.env, homedir(), process.cwd())), words, new Date())))
    })
    if (failed !== 0)
      process.exitCode = failed
  },
}), ROOT_META)

function limitCommand(machineLimit: BusPorts['machineLimit']) {
  return withKnownFlags(defineCommand({
    meta: { name: 'limit', description: 'Set the machine-wide limits every bus on this machine reads from limit.json in the machine directory: --quiet on|off, and --sessions, --workers, --load-per-core and --review-model, each change an event on the bus' },
    args: {
      plain: commonArgs.plain,
      johnny: commonArgs.johnny,
      quiet: { type: 'string', description: 'on or off: whether the window wakes quietly; written as quiet true or false, a missing quiet reads as off' },
      ...MACHINE_LIMIT_ARGS,
    },
    run({ args }) {
      const console = ui(args)
      const failed = reported(console, () => {
        process.exitCode = runLimitCommand(console, args, { machineLimit, env: process.env, home: homedir() })
      })
      if (failed !== 0)
        process.exitCode = failed
    },
  }), ROOT_META)
}

const client = withKnownFlags(defineCommand({
  meta: { name: 'client', description: 'Show which client, provider and model this checkout runs on and where each comes from, and name what is missing on this machine; with a flag, write it to clients.json in the machine directory, never to the repository' },
  args: {
    ...commonArgs,
    id: { type: 'string', description: 'The client of this checkout' },
    provider: { type: 'string', description: 'The provider of the model, by its name under providers in clients.json' },
    model: { type: 'string', description: 'The model of this checkout; auto leaves the choice to the client' },
    role: { type: 'string', description: `A client for one role, <role>=<client>; several comma-separated. Roles: ${CLIENT_ROLE_NAMES}` },
    home: { type: 'string', description: 'The absolute home folder of the client on this machine, for every checkout' },
    carryOver: { type: 'boolean', description: 'Copy the client branch of construct.json into clients.json for this checkout, once; construct.json stays as it is', default: false },
  },
  run({ args, rawArgs }) {
    const console = ui(args)
    const failed = reported(console, () => {
      const given = { id: args.id, provider: args.provider, model: args.model, roles: listFlagOf(rawArgs, 'role'), home: args.home, carryOver: args.carryOver }
      process.exitCode = printClient(console, runClient(path.resolve(args.dir), given, { env: process.env, home: homedir() }))
    })
    if (failed !== 0)
      process.exitCode = failed
  },
}), ROOT_META)

function verifyClientCommand(port: BusPorts['verifyClient']) {
  return withKnownFlags(defineCommand({
    meta: { name: 'verify-client', description: 'Prove one described client on this machine, named by its id: real sessions inside the fence, judged by the tree, the processes and the log of the proxy. It costs tokens of your own account. Run by construct-intake verify-client, refused where the fence is not wired in' },
    args: {
      ...commonArgs,
      model: { type: 'string', description: 'The model of the sessions; the client\'s own choice when not given' },
      provider: { type: 'string', description: 'The provider of the model, for a client whose description has a place for it' },
      rowLimit: { type: 'string', description: 'The longest each session may run, in whole seconds', default: String(DEFAULT_ROW_LIMIT_S) },
      keep: { type: 'boolean', description: 'Leave the folders of the run, with its streams, instead of removing them', default: false },
    },
    async run({ args }) {
      const console = ui(args)
      try {
        process.exitCode = await runVerifyClient(console, { words: args._, dir: path.resolve(args.dir), model: args.model, provider: args.provider, rowLimit: args.rowLimit, keep: args.keep }, port)
      }
      catch (error) {
        flatlineFor(console, error)
        process.exitCode = FAILED_EXIT
      }
    },
  }), ROOT_META)
}

const RUN_RECORD_FROM_STDIN = '-'

function runRecordCommand(ladderRun: BusPorts['ladderRun']) {
  return withKnownFlags(defineCommand({
    meta: { name: 'run-record', description: 'Record one /implement ladder run: one line in .construct/runs.jsonl where no bus is wired, a bus ladder event through construct-intake run-record where one is; the record is the JSON argument, or stdin with -' },
    args: commonArgs,
    run({ args }) {
      const console = ui(args)
      const given = args._.join(' ').trim()
      const failed = reported(console, () => {
        const text = given === RUN_RECORD_FROM_STDIN ? readStdinToEnd() : given
        process.exitCode = printRunRecord(console, runRecord(text, { dir: args.dir, env: process.env, home: homedir(), now: () => new Date() }, ladderRun))
      })
      if (failed !== 0)
        process.exitCode = failed
    },
  }), ROOT_META)
}

export { CLIENT_EXIT, MCP_EXIT, VERIFY_CLIENT_EXIT }

function mcpCommand(ports: BusPorts['mcp']) {
  return withKnownFlags(defineCommand({
    meta: { name: 'mcp', description: 'Serve five tools to an MCP client over stdio: take a card, read its rules, run the check, hand in the evidence, ask a question; served by construct-intake mcp in any repository that has a bus, refused where no bus port is wired in' },
    args: {
      plain: commonArgs.plain,
      johnny: commonArgs.johnny,
    },
    async run({ args }) {
      const console = ui(args, stderrWriter)
      try {
        process.exitCode = await runMcp(console, ports, VERSION, { input: process.stdin, output: process.stdout, errors: process.stderr })
      }
      catch (error) {
        flatlineFor(console, error)
        process.exitCode = FAILED_EXIT
      }
    },
  }), ROOT_META)
}

const sync = withKnownFlags(defineCommand({
  meta: { name: 'sync', description: 'Classify what today\'s construct would change in this repository; --apply writes what it owns' },
  args: {
    ...commonArgs,
    json: { type: 'boolean', description: 'Machine-readable report', default: false },
    apply: { type: 'boolean', description: 'Write the paths the construct owns and the browser lab exclusion in the local settings \u2014 the only way sync writes; never a conflict, a removal or a merged file', default: false },
  },
  run({ args }) {
    const console = ui(args)
    if (args.apply) {
      try {
        const result = applySync(args.dir, VERSION)
        if (args.json) {
          process.stdout.write(`${JSON.stringify(result == null ? SYNC_NO_MANIFEST_JSON : syncApplyJson(result), null, 2)}\n`)
          process.exitCode = syncApplyExit(result)
          return
        }
        process.exitCode = printSyncApply(console, result)
      }
      catch (error) {
        flatlineFor(console, error)
        process.exitCode = FAILED_EXIT
      }
      return
    }

    const failed = reported(console, () => {
      const report = runSync(args.dir, VERSION)
      if (args.json) {
        process.stdout.write(`${JSON.stringify(report == null ? SYNC_NO_MANIFEST_JSON : syncJson(report), null, 2)}\n`)
        process.exitCode = syncExit(report)
        return
      }
      process.exitCode = printSync(console, report)
    })
    if (failed !== 0)
      process.exitCode = failed
  },
}), ROOT_META)

function intakeCommand(bus: Partial<BusPorts> | undefined) {
  const { cardEvents: events, cardStates, cardHistory, cardAdmissions: admissions, decisions, cardWaits: blockingCards, cardHead } = bus ?? {}
  return withKnownFlags(defineCommand({
    meta: { name: 'intake', description: 'Turn a draft of sliced cards into parking cards: assigns the next numbers free in the parking and among the pull requests and issues --taken lists, marks what the retelling left unclear, and checks every card with the parking grammar before writing; the CLI runs no gh and no model' },
    args: {
      plain: commonArgs.plain,
      johnny: commonArgs.johnny,
      draft: { type: 'string', description: 'JSON file of the sliced cards and the choices they rest on ({ "choices": [ … ], "choicesChecked": "…", "cards": [ … ] }), or - for stdin' },
      taken: { type: 'string', description: 'File of the pull request and issue numbers already taken, whitespace-separated, or - for stdin' },
      admit: { type: 'string', description: 'A card already parked (<parking>/<id>.md): check it by facts and record it in the bus a caller wires in; no new number' },
      amend: { type: 'string', description: 'An admitted card (#<id>) to edit in the bus by the flags below: the checks of --admit, then a card.admitted with source amend; no file' },
      touches: { type: 'string', description: 'With --amend: +<path> adds a touch, -<path> removes one; several comma-separated' },
      creates: { type: 'string', description: 'With --amend: +<path> adds a creates entry, -<path> removes one; several comma-separated' },
      note: { type: 'string', description: 'With --amend: a line appended to the card body' },
      witness: { type: 'string', description: 'With --amend: <old witness>=<new witness>, replacing one witness; a weaker one waits for the owner as under --admit' },
      who: { type: 'string', description: 'With --amend: who takes the card, shift or window' },
      priority: { type: 'string', description: 'With --amend: the owner order of the card, p0, p1 or p2; none clears it, and an amend without it keeps the priority the card has' },
      move: { type: 'string', description: 'A parked card (#<id>) to move to the parking directory --to names: found in the parking root or a direct subdirectory, the file unchanged, the bus holds it' },
      to: { type: 'string', description: 'With --move: the target parking directory, a subdirectory of the parking root (created when missing) or . for the root' },
      parking: { type: 'string', description: 'The parking directory the cards are written to (default: ~/.construct/parking)' },
      dir: commonArgs.dir,
      dryRun: { type: 'boolean', description: 'Print the cards, write nothing', default: false },
      confirm: { type: 'string', description: 'Park cards whose corrections a person has seen: the token the run that held them printed' },
      autoConfirm: { type: 'boolean', description: 'Accept corrections in advance: park at once and record each card and its corrections in the bus a caller wires in', default: false },
    },
    run({ args, rawArgs }) {
      const console = ui(args)
      const failed = reported(console, () => {
        const dir = path.resolve(args.dir)
        if (args.move !== undefined || args.to !== undefined) {
          process.exitCode = printMove(console, runMove({ move: args.move, to: args.to, draft: args.draft, taken: args.taken, admit: args.admit, parking: path.resolve(args.parking ?? defaultParking()), dryRun: args.dryRun, events, admissions }))
          return
        }
        if (args.amend !== undefined) {
          const flags = { touches: listFlagOf(rawArgs, 'touches'), creates: listFlagOf(rawArgs, 'creates'), note: args.note, witness: args.witness, who: args.who, priority: args.priority }
          process.exitCode = printAdmit(console, runAmend({ card: args.amend, flags, dir, dryRun: args.dryRun, confirm: args.confirm, autoConfirm: args.autoConfirm, events, cardStates, admissions, decisions, cardWaits: blockingCards, cardHead }))
          return
        }
        if (args.admit !== undefined && args.draft === undefined && args.taken === undefined) {
          if (events === undefined && busExpected()) {
            console.flatline(console.lore.intakeAdmitNeedsBus)
            process.exitCode = INTAKE_EXIT.refused
            return
          }
          process.exitCode = printAdmit(console, runAdmit({ file: path.resolve(args.admit), dir, dryRun: args.dryRun, confirm: args.confirm, autoConfirm: args.autoConfirm, events, cardStates, admissions, decisions, cardWaits: blockingCards, cardHead }))
          return
        }
        if (events === undefined && busExpected()) {
          console.flatline(console.lore.intakeDraftNeedsBus)
          process.exitCode = INTAKE_EXIT.refused
          return
        }
        const result = runIntake({
          admit: args.admit,
          draft: args.draft,
          taken: args.taken,
          parking: path.resolve(args.parking ?? defaultParking()),
          dir,
          dryRun: args.dryRun,
          confirm: args.confirm,
          autoConfirm: args.autoConfirm,
          readStdin: () => readStdinToEnd(),
          events,
          cardStates,
          cardHistory,
          admissions,
        })
        process.exitCode = printIntake(console, result)
      })
      if (failed !== 0)
        process.exitCode = failed
    },
  }), ROOT_META)
}

const mutateApply = withKnownFlags(defineCommand({
  meta: { name: 'apply', description: 'Apply one named wrong implementation from a brief: one find → replace in one file, with a copy and a record in .construct/mutations/' },
  args: {
    ...commonArgs,
    from: { type: 'string', description: 'The file carrying the mutation lines (M<id> | file | find: `old` → `new` | red: <test> | `message`)' },
    id: { type: 'string', description: 'The id of the mutation line to apply' },
    json: { type: 'boolean', description: 'Machine-readable report', default: false },
  },
  run({ args }) {
    const console = ui(args, args.json ? stderrWriter : stdoutWriter)
    const failed = reported(console, () => {
      const result = applyMutation({ dir: args.dir, from: args.from ?? '', id: args.id ?? '' })
      if (args.json) {
        process.stdout.write(`${JSON.stringify(applyJson(result), null, 2)}\n`)
        process.exitCode = applyExit(result)
        return
      }
      process.exitCode = printApply(console, result)
    })
    if (failed !== 0)
      process.exitCode = failed
  },
}), MUTATE_META)

function mutateJudgeCommand(record: MutationJudgedPort | undefined) {
  return withKnownFlags(defineCommand({
    meta: { name: 'judge', description: 'Restore the mutated file from its copy and judge the outcome from a test report, or record a green report as the baseline' },
    args: {
      ...commonArgs,
      id: { type: 'string', description: 'The id of the applied mutation to restore and judge' },
      baseline: { type: 'boolean', description: 'Record a green report as the baseline apply requires', default: false },
      report: { type: 'string', description: 'The test report the runner wrote, in the format named by --format' },
      format: { type: 'enum', options: [...REPORT_FORMATS], description: 'The report format: vitest-json (the runner\'s json reporter) or junit-xml', default: 'vitest-json' },
      card: { type: 'string', description: `The card the mutation verifies (#<n> or <n>): after the verdict, record a mutation-judged line for it in the bus; ${pnpmCommand('mutate', 'judge')} wires the bus in` },
      json: { type: 'boolean', description: 'Machine-readable report', default: false },
    },
    run({ args }) {
      const console = ui(args, args.json ? stderrWriter : stdoutWriter)
      const failed = reported(console, () => {
        const result = runJudge({ dir: args.dir, report: args.report, id: args.id, baseline: args.baseline, format: args.format, card: args.card, record, shiftCard: process.env.CONSTRUCT_CARD })
        if (args.json) {
          process.stdout.write(`${JSON.stringify(judgeJson(result), null, 2)}\n`)
          process.exitCode = judgeExit(result)
          return
        }
        process.exitCode = printJudge(console, result)
      })
      if (failed !== 0)
        process.exitCode = failed
    },
  }), MUTATE_META)
}

function mutateCommand(bus: Partial<BusPorts> | undefined) {
  return defineCommand({
    meta: MUTATE_META,
    subCommands: {
      apply: mutateApply,
      judge: mutateJudgeCommand(bus?.mutationJudged),
    },
  })
}

export interface BusPorts {
  cardEvents: CardEventPort
  cardStates: CardStatesPort
  cardHistory?: CardHistoryPort
  cardAdmissions: CardAdmissionsPort
  mutationJudged?: MutationJudgedPort
  ladderRun?: Parameters<typeof runRecord>[2]
  mcp?: Parameters<typeof runMcp>[1]
  decisions?: AdmitOptions['decisions']
  cardWaits?: AdmitOptions['cardWaits']
  cardHead?: AdmitOptions['cardHead']
  machineLimit?: Parameters<typeof runLimitCommand>[2]['machineLimit']
  verifyClient?: Parameters<typeof runVerifyClient>[2]
  questionLines?: QuestionLines
}

export function createMain(boardBus: BoardBusOfTheRoot, bus?: Partial<BusPorts>) {
  const doctor = doctorCommand(boardBus)
  const cost = costCommand(boardBus)
  const board = boardCommand(boardBus, bus?.questionLines)
  const intake = intakeCommand(bus)
  const mutate = mutateCommand(bus)
  return defineCommand({
    meta: ROOT_META,
    subCommands: {
      init,
      attach,
      'jack-in': attach,
      detach,
      'jack-out': detach,
      soulkill,
      'inspect': soulkill,
      'capture': soulkill,
      doctor,
      sync,
      cost,
      board,
      graph,
      atlas,
      intake,
      mutate,
      say,
      client,
      'limit': limitCommand(bus?.machineLimit),
      'run-record': runRecordCommand(bus?.ladderRun),
      'mcp': mcpCommand(bus?.mcp),
      'verify-client': verifyClientCommand(bus?.verifyClient),
    },
  })
}
