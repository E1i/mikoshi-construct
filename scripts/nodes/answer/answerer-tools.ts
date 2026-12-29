import type { SessionBeatBus } from '../../core/repositories/session-beat-repository.js'
import type { CardBodyReader } from '../../intake/parking-reads.js'
import type { ClientAdapter, SessionMeasures } from '../../ports/client/contract.js'
import type { ProcessTable } from '../../ports/process-table.js'
import type { AnswererBus } from './answer-bus.js'
import type { Lease } from './answer-source.js'
import type { AnswererTools } from './answerer-contract.js'
import { randomUUID } from 'node:crypto'
import { cardToolsOf } from '../../../src/card/parking.js'
import { busNameOf, machineGate, machineSessions } from '../../core/quality/machine-sessions.js'
import { sessionBeatsAt } from '../../core/repositories/session-beat-repository.js'
import { spendStopOf } from '../../core/session/eddies.js'
import { GhCiRuns } from '../../ports/ci-reading.js'
import { measuredOr } from '../../ports/client/contract.js'
import { execGh, stdoutOrThrow } from '../../ports/gh.js'
import { spawnedIdentity } from '../../ports/process-table.js'
import { pidAlive } from '../../quality/pid-alive.js'
import { busSessionPulseOn, measureCardSession } from '../../supervisor/heartbeat.js'
import { projectRoot } from '../../window/eddies-measure.js'
import { listWidenedOnPr, worktreeCoverage } from '../launch/tree-pr-widening.js'
import { publishTree, pushedWithThePathLine, pushPolicyOfTree } from './answer-publication.js'
import { contextWarnOfEddies, spendWarnOfEddies } from './answer-thresholds.js'
import { followedEvent } from './answer-tree-scope.js'
import { diffAgainstBase, git, localHead, pendingPathsOf, remoteHead, spawnClient } from './duties/index.js'
import { unselectedInTree } from './duties/tree.js'
import { gitProbeTree } from './stream-edits.js'

function busTouchesFollowed(bus: AnswererBus, busPath: string, clock: () => Date): (lease: Lease, paths: readonly string[]) => void {
  return (lease, paths) => {
    const db = bus.open(busPath)
    try {
      bus.assertHeld(db, lease)
      bus.appendEvent(db, followedEvent(lease, paths, clock().toISOString()))
    }
    finally {
      db.close()
    }
  }
}

function busLeaseHeld(bus: AnswererBus, busPath: string): (lease: Lease) => boolean {
  return (lease) => {
    const db = bus.open(busPath)
    try {
      bus.assertHeld(db, lease)
      return true
    }
    catch (error) {
      if (bus.isStaleLease(error))
        return false
      throw error
    }
    finally {
      db.close()
    }
  }
}

export function realAnswererTools(bus: AnswererBus & { heartbeats: SessionBeatBus }, client: ClientAdapter, busPath: string, cardText: CardBodyReader, env: NodeJS.ProcessEnv, table: ProcessTable, clock: () => Date): AnswererTools {
  const measuresOf = (session: string): SessionMeasures => client.measure({ session, cwd: projectRoot(env), env })
  return {
    client,
    env,
    underLoad: bus,
    machine: machineGate(busNameOf(busPath), 'answer', { machine: machineSessions(pidAlive) }),
    held: busLeaseHeld(bus, busPath),
    pulse: busSessionPulseOn(sessionBeatsAt(bus.heartbeats), busPath, clock, measureCardSession(client, env)),
    cardText,
    cardTools: (cardId, cardBody) => cardToolsOf(`${cardId}.md`, cardBody),
    available: card => client.transcripts.exists({ env, cwd: card.worktree, session: card.session }),
    remoteHead,
    localHead,
    spawn: spawnClient,
    newSession: randomUUID,
    now: () => clock().getTime(),
    publish: (card, commitMessage, lease) => pushedWithThePathLine(card, lease, cardText, () => publishTree(card, commitMessage)),
    unselected: (card, cardBody) => unselectedInTree(card.worktree, cardBody),
    pushPolicy: pushPolicyOfTree,
    pending: pendingPathsOf,
    coverage: card => worktreeCoverage(git, card.worktree),
    followed: busTouchesFollowed(bus, busPath, clock),
    listWidened: (pr, widened) => listWidenedOnPr(stdoutOrThrow(execGh), String(pr), widened),
    context: session => measuredOr(measuresOf(session).context, null),
    contextWarn: size => contextWarnOfEddies(env, size),
    spent: session => measuredOr(measuresOf(session).spend, null),
    spendWarn: () => spendWarnOfEddies(env),
    overspent: card => spendStopOf(card.worktree, card.session) !== null,
    startOverhead: card => client.transcripts.startOverhead(client.transcripts.text({ env, cwd: card.worktree, session: card.session })),
    diff: diffAgainstBase,
    ciLog: (card, head) => new GhCiRuns().failureLogOn(head, card.worktree),
    probeTree: card => gitProbeTree(card.worktree),
    children: bus.childLog(busPath, spawnedIdentity(table, 'joins-the-spawner', clock), env),
  }
}
