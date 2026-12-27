const OWNER_KINDS_HEADER = '| kind |'
const OWNER_BY_RISK_HEADER = '| by risk |'
const BACKTICKED = /`([^`]+)`/g

export interface OwnerByRisk {
  level: string
  globs: string[]
}

export interface OwnerPaths {
  globs: string[]
  byRisk: OwnerByRisk[]
}

function tableCells(text: string, headerStart: string): string[][] {
  const lines = text.split('\n').map(line => line.trim())
  const header = lines.findIndex(line => line.startsWith(headerStart))
  if (header === -1)
    return []
  const rows = lines.slice(header + 2)
  const end = rows.findIndex(line => !line.startsWith('|'))
  return (end === -1 ? rows : rows.slice(0, end)).map(row => row.split('|').slice(1, -1).map(cell => cell.trim()))
}

function globsIn(cell: string | undefined): string[] {
  return [...(cell ?? '').matchAll(BACKTICKED)].map(match => match[1]!)
}

export function ownerPathsOf(ownerMergesText: string): OwnerPaths {
  return {
    globs: tableCells(ownerMergesText, OWNER_KINDS_HEADER).flatMap(cells => globsIn(cells[1])),
    byRisk: tableCells(ownerMergesText, OWNER_BY_RISK_HEADER).map(cells => ({ level: cells[0] ?? '', globs: globsIn(cells[1]) })),
  }
}
