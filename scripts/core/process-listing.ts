export const LISTING_PROGRAM = 'ps'
export const LISTING_COLUMNS: readonly string[] = ['-Ao', 'pid=,ppid=,pgid=,lstart=,args=']
export const LISTING_COMMAND = [LISTING_PROGRAM, ...LISTING_COLUMNS].join(' ')

export const SAME_START_MS = 2_000

export function sameStart(recorded: string, running: string): boolean {
  return Math.abs(Date.parse(recorded) - Date.parse(running)) < SAME_START_MS
}
