import type { AgentCost, CostReport } from './source.js'
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { labelledAgentCost, labelledAgentTokens, labelledTranscripts } from './source.js'

export interface DaemonStepCost extends AgentCost {
  step: string
}

export interface DaemonObjectCost {
  run: string
  object: string
  verdict: string
  agent: string | null
  tokens: number | null
  steps: DaemonStepCost[]
}

export type DaemonCostReport = CostReport & { daemon?: DaemonObjectCost[] }

const DAEMON_HOME = path.join('.construct', 'daemon')
const DAEMON_EVIDENCE_FILE = 'evidence.json'

function directoriesIn(directory: string): string[] {
  return existsSync(directory) ? readdirSync(directory, { withFileTypes: true }).filter(entry => entry.isDirectory()).map(entry => entry.name).sort() : []
}

function evidenceIn(file: string): { verdict: string, agent: string | null } | null {
  if (!existsSync(file))
    return null
  try {
    const evidence = JSON.parse(readFileSync(file, 'utf8')) as { verdict?: unknown, agent?: unknown }
    return typeof evidence.verdict === 'string' ? { verdict: evidence.verdict, agent: typeof evidence.agent === 'string' ? evidence.agent : null } : null
  }
  catch {
    return null
  }
}

function stepLabels(run: string, object: string, agent: string | null): { step: string, label: string }[] {
  const labelled = (step: string): { step: string, label: string } => ({ step, label: `${step}:${run}:${object}` })
  return [
    labelled('prepare'),
    ...(agent == null ? [] : [{ step: 'observe', label: agent }]),
    labelled('verdict'),
    labelled('unobserved'),
    labelled('triage'),
  ]
}

function stepsOfObject(index: Map<string, string[]>, run: string, object: string, agent: string | null): DaemonStepCost[] {
  return stepLabels(run, object, agent).flatMap(({ step, label }) => {
    const cost = labelledAgentCost(index, label)
    return cost == null ? [] : [{ step, ...cost }]
  })
}

export function readDaemonObjects(cwd: string, projectsDir: string): DaemonObjectCost[] {
  const home = path.join(cwd, DAEMON_HOME)
  const index = labelledTranscripts(cwd, projectsDir)
  return directoriesIn(home).flatMap(run => directoriesIn(path.join(home, run)).flatMap((object) => {
    const evidence = evidenceIn(path.join(home, run, object, DAEMON_EVIDENCE_FILE))
    if (evidence == null)
      return []
    return [{ run, object, verdict: evidence.verdict, agent: evidence.agent, tokens: evidence.agent == null ? null : labelledAgentTokens(index, evidence.agent), steps: stepsOfObject(index, run, object, evidence.agent) }]
  }))
}
