export const CI_RERUN_ACTION = 'ci-rerun'

export interface OnAHead {
  pr: number | null
  head: string | null
}

export function withTheRerunsMarked<Row extends OnAHead>(rows: readonly Row[], rerunDue: readonly OnAHead[]): (Row & { action?: string })[] {
  return rows.map(row => rerunDue.some(due => due.pr === row.pr && due.head === row.head) ? { ...row, action: CI_RERUN_ACTION } : row)
}
