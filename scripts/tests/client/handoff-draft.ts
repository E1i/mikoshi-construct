import { HANDOFF_FIELDS } from '../../core/session/handoff-fields.js'

const WRITTEN_BY_THE_BUS: readonly string[] = ['stop reason', 'current card', 'queue']

export function handoffDraft(card: number): string {
  const values: Record<string, string> = { 'decisions': 'none', 'owner waits': 'none', 'next task': `#${card} go on` }
  const fields = HANDOFF_FIELDS.map(({ label }) => label).filter(label => !WRITTEN_BY_THE_BUS.includes(label)).map(label => `${label}: ${values[label] ?? `the ${label}`}`)
  return `# Handoff\n\nrole: window\nsession: 2\n${fields.join('\n')}\n\nSTATUS: CONTINUE\n`
}
