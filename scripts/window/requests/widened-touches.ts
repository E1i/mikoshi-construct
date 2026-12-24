import { ADD, listEditsOf, REMOVE } from './reach.js'

export interface CarriedTouches {
  touches: string | undefined
  carried: string[]
  narrowed: string[]
}

export function carriedTouches(widened: readonly string[], body: readonly string[], touches: string | undefined): CarriedTouches {
  const beyondTheBody = [...new Set(widened)].filter(file => !body.includes(file))
  const edits = listEditsOf(touches ?? '')
  const named = (sign: string, file: string): boolean => edits.some(edit => edit.sign === sign && edit.value === file)
  const narrowed = beyondTheBody.filter(file => named(REMOVE, file))
  const carried = beyondTheBody.filter(file => !named(REMOVE, file) && !named(ADD, file))
  if (narrowed.length + carried.length === 0)
    return { touches, carried, narrowed }
  const kept = edits.filter(edit => !narrowed.includes(edit.value))
  return { touches: [...kept.map(({ sign, value }) => `${sign}${value}`), ...carried.map(file => `${ADD}${file}`)].join(','), carried, narrowed }
}

export function createsNoLongerCarried(everWidened: readonly string[], creates: readonly string[], touches: string | undefined): string[] {
  const lastSign = new Map(listEditsOf(touches ?? '').map(({ sign, value }) => [value, sign]))
  return creates.filter(file => everWidened.includes(file) && lastSign.get(file) === REMOVE)
}
