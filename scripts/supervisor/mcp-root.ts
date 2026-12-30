import type { McpPorts } from '../../src/commands/mcp/index.js'
import type { CheckOfTree, McpCalls } from '../cli/mcp-ports.js'
import type { PrOpenedBus, TreePrCliPorts } from '../nodes/launch/tree-pr-process.js'
import type { ClientAdapter } from '../ports/client/contract.js'
import { existsSync } from 'node:fs'
import path from 'node:path'
import process from 'node:process'
import { NO_HARNESS, readAttachRecord } from '../../src/commands/attach/record.js'
import { ATTACH_RECORD_FILE, MANIFEST_FILE, readManifest } from '../../src/manifest.js'
import { busCheckCatalog } from '../ci/card-runs.js'
import { greenGateOfCard } from '../ci/prepush.js'
import { runCard } from '../cli/card-root.js'
import { mcpPortsOf } from '../cli/mcp-ports.js'
import { TASK_START_FLAGS } from '../cli/task-start-root.js'
import { startTask } from '../cli/task-start.js'
import { BUS_CONTRACT } from '../core/bus-adapter.js'
import { busAdmittedBodies } from '../core/card/card-bodies.js'
import { cardHoldOn } from '../core/card/card-hold.js'
import { constructCommand } from '../core/command-registry/owner-commands.js'
import { PACKAGE_SCRIPT_LAUNCHER } from '../core/layout/built-entry.js'
import { checkCatalogsOf } from '../core/repositories/check-catalog-repository.js'
import { treePullRequestsOf } from '../core/repositories/tree-pull-request-repository.js'
import { pushPolicyOf } from '../core/rules/push-policy.js'
import { busAllowances, busAtContextLine, busCardReturned, busCardStopped, busCardText, busCardWaited, busClosedWaitTexts, busLastRefusal, busOwnerWait, busPrOpened, busScopeWidened, busTouchesFollowed, runTreePr } from '../nodes/launch/tree-pr-process.js'
import { execGh, stdoutOrThrow } from '../ports/gh.js'
import { pnpmRerun, processGit } from '../ports/git.js'
import { systemPrograms, thisSystem } from '../ports/process/index.js'
import { attachedRoot } from '../ports/serve-record.js'
import { witnessEnv } from '../ports/session.js'
import { cardTree } from '../ports/worktree-home.js'
import { requestFromWindow, requestRepositoryOver, requestSession } from '../window/window-requests.js'
import { cardAllowances, cardBusOfTheBus, LAUNCH_BUS, windowRequestBus } from './composition.js'

const RULES_CONTRACT = 'intake'
const CHECK_OUTPUT_LIMIT = 64 * 1024 * 1024
const FACTORY_CHECK = 'scripts/ci/prepush-entry.ts'
const FACTORY_CHECK_ARGS = [...PACKAGE_SCRIPT_LAUNCHER.split(' ').slice(1), FACTORY_CHECK]
const GUEST_HAS_NO_SESSION: TreePrCliPorts['resume'] = () => false

function attachedCommand(root: string): string | undefined {
  const harness = readAttachRecord(root)?.harness
  return harness === NO_HARNESS ? undefined : harness?.command
}

function checkOf(tree: string): CheckOfTree {
  const place = { cwd: tree, outputLimit: CHECK_OUTPUT_LIMIT }
  if (existsSync(path.join(tree, FACTORY_CHECK)))
    return { run: () => systemPrograms.run(process.execPath, FACTORY_CHECK_ARGS, place) }
  const root = attachedRoot(tree)
  const command = (readManifest(tree)?.harness?.command ?? attachedCommand(root) ?? '').trim()
  return command === ''
    ? { missing: `no harness command is recorded for this repository: harness.command is named neither in ${path.join(tree, MANIFEST_FILE)} nor in ${path.join(root, ATTACH_RECORD_FILE)}; ${constructCommand('init')} and ${constructCommand('attach', '--harness')} record it` }
    : { run: () => systemPrograms.run(thisSystem.commandShell, ['-c', command], { ...place, env: witnessEnv() }) }
}

function treePrPorts(busPath: string): TreePrCliPorts {
  const trees = treePullRequestsOf({ ...LAUNCH_BUS, allowancesOf: cardAllowances })
  const catalogs = checkCatalogsOf(LAUNCH_BUS)
  const git: TreePrCliPorts['git'] = (cwd, args) => processGit.read(cwd, args)
  const bus: PrOpenedBus = { bus: trees, busPath, pid: process.pid, now: () => new Date(), err: line => process.stderr.write(`${line}\n`) }
  return {
    git,
    rebuild: pnpmRerun,
    ownerWait: busOwnerWait(bus),
    allowances: busAllowances(trees, busPath),
    closedWaitTexts: busClosedWaitTexts(trees, busPath),
    gh: stdoutOrThrow(execGh),
    pushPolicy: worktree => pushPolicyOf(git, worktree),
    card: busCardText(trees, busPath),
    opened: busPrOpened(bus),
    followed: busTouchesFollowed(bus),
    widened: busScopeWidened(bus),
    stopped: busCardStopped(bus),
    waited: busCardWaited(bus),
    lastRefusal: busLastRefusal(trees, busPath),
    returned: busCardReturned(bus),
    resume: GUEST_HAS_NO_SESSION,
    atContextLine: busAtContextLine(trees, busPath),
    greenGate: (cardId, worktree) => greenGateOfCard(worktree, cardId, catalogs, busPath),
    catalog: () => busCheckCatalog(catalogs, busPath),
  }
}

function onTheBus<Answer>(busPath: string, run: (db: ReturnType<typeof BUS_CONTRACT.open>) => Answer): Answer {
  const db = BUS_CONTRACT.open(busPath)
  try {
    return run(db)
  }
  finally {
    db.close()
  }
}

function callsOn(busPath: string, client: ClientAdapter): McpCalls {
  return {
    cardText: busAdmittedBodies(BUS_CONTRACT, busPath),
    holdOf: card => onTheBus(busPath, db => cardHoldOn(cardBusOfTheBus(db), card)),
    startTask: (branch, line) => startTask({ ...BUS_CONTRACT, cardTree }, TASK_START_FLAGS, client, [branch, TASK_START_FLAGS.card, line]),
    cardContract: (card, say) => runCard([String(card), '--contract', RULES_CONTRACT], { bus: busPath, out: say, err: say }),
    treeOf: card => cardTree(process.env, busPath, String(card)),
    hasTree: existsSync,
    checkOf,
    treePr: (card, tree, say) => runTreePr([String(card), tree], treePrPorts(busPath), say),
    ownerWait: (question, card) => {
      const bus = windowRequestBus()
      return onTheBus(busPath, db => requestFromWindow(requestRepositoryOver(bus)(db), new Date().toISOString(), requestSession(client, process.env), { kind: 'owner.wait', need: 'decision', text: question, ...(card === null ? {} : { card }) }))
    },
  }
}

export function mcpPortsAt(busPath: string, client: ClientAdapter): McpPorts {
  return mcpPortsOf(callsOn(busPath, client))
}
