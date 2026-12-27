import process from 'node:process'

export const PID_ALIVE = 'scripts/quality/pid-alive.ts'

export type PidAlive = (pid: number) => boolean

export function pidAlive(pid: number): boolean {
  try {
    process.kill(pid, 0)
    return true
  }
  catch (error) {
    return (error as NodeJS.ErrnoException).code === 'EPERM'
  }
}
