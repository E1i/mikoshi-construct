export const CONTINUE_PROMPT = 'Прочитай handoff задачи целиком и продолжай с места остановки'

export interface HandoffField {
  id: string
  label: string
  group: 'where we are' | 'what continuing needs' | 'how to verify' | 'what must not be lost'
}

export const HANDOFF_FIELDS: readonly HandoffField[] = [
  { id: 'current-card', label: 'current card', group: 'where we are' },
  { id: 'queue', label: 'queue', group: 'where we are' },
  { id: 'done', label: 'done', group: 'where we are' },
  { id: 'not-done', label: 'not done', group: 'where we are' },
  { id: 'delegation', label: 'delegation', group: 'what continuing needs' },
  { id: 'next-task', label: 'next task', group: 'what continuing needs' },
  { id: 'local-decisions', label: 'local decisions', group: 'what continuing needs' },
  { id: 'owner-waits', label: 'owner waits', group: 'how to verify' },
  { id: 'decisions', label: 'decisions', group: 'what must not be lost' },
  { id: 'intake-tokens', label: 'intake tokens', group: 'what must not be lost' },
  { id: 'stop-reason', label: 'stop reason', group: 'what must not be lost' },
  { id: 'continue-when', label: 'continue when', group: 'what must not be lost' },
]

export const EDIT_MAP_FIELD: HandoffField = { id: 'edit-map', label: 'edit map', group: 'what continuing needs' }
export const EDIT_MAP_HEADING = `## ${EDIT_MAP_FIELD.label}`
export const EDIT_MAP_FORM = '- <file> · <symbol or lines> · <what to do there> · <todo or done>'

const PLACE_MARKER = '- '
const PLACE_SEPARATOR = ' · '
const PLACE_PARTS = EDIT_MAP_FORM.split(PLACE_SEPARATOR).length
const PLACE_STATES: ReadonlySet<string> = new Set(['todo', 'done'])

export interface EditMapSection {
  from: number
  to: number
  valid: boolean
}

function isPlace(line: string): boolean {
  const parts = line.slice(PLACE_MARKER.length).split(PLACE_SEPARATOR).map(part => part.trim())
  return parts.length >= PLACE_PARTS && parts.every(part => part !== '') && PLACE_STATES.has(parts.at(-1)!)
}

export function editMapSection(lines: readonly string[]): EditMapSection | null {
  const from = lines.findIndex(line => line.trimEnd() === EDIT_MAP_HEADING)
  if (from < 0)
    return null
  const isOutside = (line: string): boolean => line.trim() !== '' && !line.startsWith(PLACE_MARKER)
  const after = lines.findIndex((line, at) => at > from && isOutside(line))
  const section = lines.slice(from + 1, after < 0 ? lines.length : after)
  const places = section.filter(line => line.trim() !== '')
  const to = places.length === 0 ? from + 1 : from + 1 + section.lastIndexOf(places.at(-1)!) + 1
  return { from, to, valid: places.length > 0 && places.every(isPlace) }
}
