import type { ShiftTask } from '../../../src/card/task-file.js'
import type { ShiftGate } from '../../../src/manifest.js'
import type { RoleTexts } from '../../ports/client/contract.js'
import { CONTINUE_PROMPT, EDIT_MAP_HEADING, HANDOFF_FIELDS } from '../../core/session/handoff-fields.js'
import { roleTextPath } from '../../ports/client/contract.js'

const DECLARED_SECTION = /\{\{\?(\w+)\}\}\n([\s\S]*?)\{\{\/\1\}\}\n/g

export interface PromptPlaces {
  worktree: string
  report: string
  gate: ShiftGate
  client: RoleTexts
}

function backticked(entries: readonly string[]): string {
  return entries.map(entry => `\`${entry}\``).join(', ')
}

function declaredSections(gate: ShiftGate): Record<string, boolean> {
  return { matrix: gate.codeMatrix !== null, handoff: gate.handoffWrite !== null }
}

export function renderPrompt(header: string, task: ShiftTask, places: PromptPlaces): string {
  const { gate } = places
  const values: Record<string, string> = {
    task: task.id,
    card: task.card.line,
    branch: task.branch,
    touches: backticked(task.touches),
    worktree: places.worktree,
    report: places.report,
    prepush: backticked(gate.prepush),
    handoffFields: backticked(HANDOFF_FIELDS.map(field => field.label)),
    codeMatrix: gate.codeMatrix ?? '',
    handoffWrite: gate.handoffWrite ?? '',
  }
  const sections = declaredSections(gate)
  const kept = header.replaceAll(DECLARED_SECTION, (_, name: string, text: string) => {
    const declared = sections[name]
    if (declared === undefined)
      throw new Error(`header names an unknown section {{?${name}}}`)
    return declared ? text : ''
  })
  const rendered = kept.replaceAll(/\{\{(\w+)\}\}/g, (_, name: string) => {
    const value = values[name]
    if (value === undefined)
      throw new Error(`header names an unknown variable {{${name}}}`)
    return value
  })
  return `${rendered}${bodyOf(task, places.client)}\n`
}

export function continuationBody(task: ShiftTask, places: PromptPlaces): string {
  return [
    `${CONTINUE_PROMPT}: the shift report \`${places.report}\`, the handoff and the commits on \`${task.branch}\` say where the last session stopped.`,
    `Where the handoff holds places under \`${EDIT_MAP_HEADING}\`, open only the places the map names, do not read again whole a file the map covers, and mark each place \`done\` in the map as you go.`,
    'Where it holds none, open first the code the nearest step changes, and edit it; open the tests of the card when that code is written.',
  ].join('\n')
}

function bodyOf(task: ShiftTask, client: RoleTexts): string {
  if (task.card.kind !== 'probe')
    return task.body
  const skill = roleTextPath(client, 'probe-skill')
  return task.body.includes(skill) ? task.body : `Прочитай ${skill} целиком и работай по нему\n\n${task.body}`
}
