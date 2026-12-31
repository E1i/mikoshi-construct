import type { McpPorts } from '../../src/commands/mcp/index.js'
import type { McpCalls, McpWindowCalls } from '../cli/mcp-ports.js'
import type { PrOpenedBus, TreePrCliPorts } from '../nodes/launch/tree-pr-process.js'
import type { ClientAdapter } from '../ports/client/contract.js'
import { existsSync } from 'node:fs'
import process from 'node:process'
import { busCheckCatalog } from '../ci/card-runs.js'
import { greenGateOfCard } from '../ci/prepush.js'
import { printBoard } from '../cli/board-page.js'
import { BOARD_PAGE_BUS } from '../cli/board-page/board-bus.js'
import { BoardMemory } from '../cli/board-page/board-memory.js'
import { runCard } from '../cli/card-root.js'
import { checkOfTree } from '../cli/mcp-check.js'
import { mcpPortsOf } from '../cli/mcp-ports.js'
import { TASK_START_FLAGS } from '../cli/task-start-root.js'
import { startTask } from '../cli/task-start.js'
import { BUS_CONTRACT } from '../core/bus-adapter.js'
import { busAdmittedBodies } from '../core/card/card-bodies.js'
import { cardHoldOn } from '../core/card/card-hold.js'
import { checkCatalogsOf } from '../core/repositories/check-catalog-repository.js'
import { treePullRequestsOf } from '../core/repositories/tree-pull-request-repository.js'
import { pushPolicyOf } from '../core/rules/push-policy.js'
import { busAllowances, busAtContextLine, busCardReturned, busCardStopped, busCardText, busCardWaited, busClosedWaitTexts, busLastRefusal, busOwnerWait, busPrOpened, busScopeWidened, busTouchesFollowed, runTreePr } from '../nodes/launch/tree-pr-process.js'
import { execGh, stdoutOrThrow } from '../ports/gh.js'
import { pnpmRerun, processGit } from '../ports/git.js'
import { systemPrograms, thisSystem } from '../ports/process/index.js'
import { cardTree } from '../ports/worktree-home.js'
import { writeWindowHandoffHere } from '../window/handoff-write-root.js'
import { requestFromWindow, requestRepositoryOver, requestSession, requestThroughATool, signerOfTheLoopIn } from '../window/window-requests.js'
import { cardAllowances, cardBusOfTheBus, LAUNCH_BUS, windowRequestBus } from './composition.js'
import { storedMachineTable } from './machine-table.js'

const RULES_CONTRACT = 'intake'
const GUEST_HAS_NO_SESSION: TreePrCliPorts['resume'] = () => false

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

function windowCallsOn(busPath: string, client: ClientAdapter, signer: string): McpWindowCalls {
  return {
    request: (words, say) => onTheBus(busPath, db => requestThroughATool(requestRepositoryOver(windowRequestBus())(db), words, new Date(), signer, say)),
    writeHandoff: (draft, say) => writeWindowHandoffHere(draft, client, { session: signer, out: say, err: say }),
    readBoard: say => printBoard(BOARD_PAGE_BUS, new BoardMemory(storedMachineTable()), busPath, new Date(), say),
  }
}

function callsOn(busPath: string, client: ClientAdapter): McpCalls {
  const signer = signerOfTheLoopIn(process.env)
  return {
    window: signer === null ? null : windowCallsOn(busPath, client, signer),
    cardText: busAdmittedBodies(BUS_CONTRACT, busPath),
    holdOf: card => onTheBus(busPath, db => cardHoldOn(cardBusOfTheBus(db), card)),
    startTask: (branch, line) => startTask({ ...BUS_CONTRACT, cardTree }, TASK_START_FLAGS, client, [branch, TASK_START_FLAGS.card, line]),
    cardContract: (card, say) => runCard([String(card), '--contract', RULES_CONTRACT], { bus: busPath, out: say, err: say }),
    treeOf: card => cardTree(process.env, busPath, String(card)),
    hasTree: existsSync,
    checkOf: checkOfTree(systemPrograms, thisSystem.commandShell),
    treePr: (card, tree, say) => runTreePr([String(card), tree], treePrPorts(busPath), say),
    ownerWait: (question, card) => {
      const bus = windowRequestBus()
      return onTheBus(busPath, db => requestFromWindow(requestRepositoryOver(bus)(db), new Date().toISOString(), signer ?? requestSession(client, process.env), { kind: 'owner.wait', need: 'decision', text: question, ...(card === null ? {} : { card }) }))
    },
  }
}

export function mcpPortsAt(busPath: string, client: ClientAdapter): McpPorts {
  return mcpPortsOf(callsOn(busPath, client))
}
