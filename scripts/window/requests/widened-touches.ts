const EDIT_SEPARATOR = /,|\s+(?=[+-])/
const ADD = '+'
const REMOVE = '-'

export interface CarriedTouches {
  touches: string | undefined
  carried: string[]
  narrowed: string[]
}

interface TouchEdit {
  sign: string
  path: string
}

function editsIn(touches: string | undefined): TouchEdit[] {
  return (touches ?? '').split(EDIT_SEPARATOR).map(entry => entry.trim()).filter(entry => entry !== '').map(entry => ({ sign: entry[0]!, path: entry.slice(1).trim() }))
}

export function carriedTouches(widened: readonly string[], body: readonly string[], touches: string | undefined): CarriedTouches {
  const beyondTheBody = [...new Set(widened)].filter(file => !body.includes(file))
  const edits = editsIn(touches)
  const named = (sign: string, file: string): boolean => edits.some(edit => edit.sign === sign && edit.path === file)
  const narrowed = beyondTheBody.filter(file => named(REMOVE, file))
  const carried = beyondTheBody.filter(file => !named(REMOVE, file) && !named(ADD, file))
  if (narrowed.length + carried.length === 0)
    return { touches, carried, narrowed }
  const kept = edits.filter(edit => !narrowed.includes(edit.path))
  return { touches: [...kept, ...carried.map(file => ({ sign: ADD, path: file }))].map(({ sign, path }) => `${sign}${path}`).join(','), carried, narrowed }
}
