export const RATCHET_ONLY_FALLS = 'D-1019'
export const GATE_BUS_ONLY_SHRINKS = 'D-1002'
export const DERIVED_REFUSAL_MARK = 'the bus answers this itself from the decisions in force, and no owner wait opens'

const GATE_BUS_ROW = 'gate:bus'
const BOUNDARY_ROW = 'boundary:'
const LINES_ROW = 'lines'
const COMPOSITION_ROOT_HOLDER = 'composition-root'

function boundaryRoute(row: string): string {
  const [from, to] = row.slice(BOUNDARY_ROW.length).split('->')
  const rootHome = to === COMPOSITION_ROOT_HOLDER ? `, for an import of a composition root a non-root module of the same owner as that root` : ''
  return `${row} only falls (${RATCHET_ONLY_FALLS}): cut the edge from ${from} to ${to}, placing what it imports in the nearest allowed home the module model gives — ${from} itself or a module ${from} may use${rootHome} — or move the constant to a leaf`
}

export function ratchetRowRoute(row: string): string {
  if (row === GATE_BUS_ROW)
    return `${row} only shrinks (${GATE_BUS_ONLY_SHRINKS}, ${RATCHET_ONLY_FALLS}): a new test file that reaches the bus core is red CI, so cut the test's edge to the bus core or run the witness on the bus fake`
  if (row.startsWith(BOUNDARY_ROW))
    return boundaryRoute(row)
  if (row.startsWith(LINES_ROW))
    return `${row} only falls (${RATCHET_ONLY_FALLS}): move code out into a new file of the owning module`
  return `${row} only falls (${RATCHET_ONLY_FALLS}): cut the edge or move the code to its owner`
}

export function ratchetRefusal(cardId: number, rows: readonly string[], question: string): string {
  return `${DERIVED_REFUSAL_MARK}: card #${cardId} asks to grow ${rows.join(', ')} of contract/ratchet.json, and every row of it only falls (${RATCHET_ONLY_FALLS}), so the growth is refused. ${rows.map(ratchetRowRoute).join('; ')}. Continue the card inside the recorded rows. The question was: ${question}`
}

export const REFUSED_GROWTH_REPEATED = 'refused-growth-repeated'

export function refusedAgain(refused: readonly string[], rows: readonly string[]): boolean {
  return rows.length > 0 && rows.every(row => refused.includes(row))
}

export function refusalRepeatedLine(cardId: number, rows: readonly string[], question: string): string {
  return `${REFUSED_GROWTH_REPEATED}: card #${cardId} asks again to grow ${rows.join(', ')} after the bus refused it under ${RATCHET_ONLY_FALLS}; no further answer round runs and no owner wait opens, so the window re-places the card inside the recorded rows or drops it. The question was: ${question}`
}
