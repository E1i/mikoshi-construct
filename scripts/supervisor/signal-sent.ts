import type { BeatRecorder } from '../core/repositories/session-beat-repository.js'
import type { WorkerRepository } from '../core/repositories/worker-repository.js'
import type { ProcessList, RunningProcess } from './bg.js'
import process from 'node:process'
import { SIGNAL_SENT } from '../core/events.js'
import { QUEUE_ACTOR } from '../core/stored-event.js'

const STOP_WAIT_MS = 10_000
const STOP_POLL_MS = 100

export const RESTART_WHY = 'restart'

export type SignalSent = (pid: number, name: NodeJS.Signals) => void

export const NOTHING_RECORDED: SignalSent = () => {}

export interface SignalledChild {
  instance: string
  generation: string
  pid: number
  pgid: number
  lstart: string
  mode: string
  kind: string
  taskKey: string
  tree: string | null
}

export interface SentSignal {
  child: SignalledChild
  signal: NodeJS.Signals
  why: string
}

export function recordSignalSent(beats: Pick<BeatRecorder, 'append'>, ts: string, sent: SentSignal): boolean {
  const { child, signal, why } = sent
  return beats.append({ ts, type: SIGNAL_SENT, actor: QUEUE_ACTOR, cardId: null, pr: null, head: null, dedupeKey: `${SIGNAL_SENT}:${child.instance}:${child.pid}:${child.lstart}:${signal}`, payload: { pid: child.pid, lstart: child.lstart, signal, why, instance: child.instance, task_key: child.taskKey }, legacy: false })
}

export function childrenSignalledWith(workers: Pick<WorkerRepository, 'childrenNotEnded'>, group: number): SignalledChild[] {
  return workers.childrenNotEnded().filter(child => child.pgid === group || child.pid === group)
}

export function signalLog(workers: Pick<WorkerRepository, 'childrenNotEnded'>, beats: Pick<BeatRecorder, 'append'>, why: string, clock: () => Date = () => new Date()): SignalSent {
  return (pid, name) => {
    try {
      for (const child of childrenSignalledWith(workers, pid))
        recordSignalSent(beats, clock().toISOString(), { child, signal: name, why })
    }
    catch {}
  }
}

export function recordedThenSent(recorded: SignalSent, send: SignalSent): SignalSent {
  return (pid, name) => {
    recorded(pid, name)
    send(pid, name)
  }
}

export function signal(pid: number, name: NodeJS.Signals): void {
  try {
    process.kill(-pid, name)
  }
  catch {
    try {
      process.kill(pid, name)
    }
    catch {}
  }
}

export async function stopSending(running: RunningProcess, processes: ProcessList, pause: (ms: number) => Promise<unknown>, send: SignalSent): Promise<void> {
  send(running.pid, 'SIGTERM')
  for (let waited = 0; waited < STOP_WAIT_MS; waited += STOP_POLL_MS) {
    if (!processes().some(candidate => candidate.pid === running.pid))
      return
    await pause(STOP_POLL_MS)
  }
  if (processes().some(candidate => candidate.pid === running.pid))
    send(running.pid, 'SIGKILL')
  await pause(STOP_POLL_MS)
}
