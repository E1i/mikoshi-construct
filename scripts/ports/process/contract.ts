import process from 'node:process'

export const MACOS = 'darwin'
export const LINUX = 'linux'
export const WINDOWS = 'win32'

export const PLATFORM_NAMES = ['aix', 'android', MACOS, 'freebsd', LINUX, 'linuxmusl', 'netbsd', 'openbsd', 'openharmony', 'sunos', WINDOWS] as const

export const THIS_PLATFORM: string = process.platform

export interface ProcessMark {
  pid: number
  started: string
}

export type EndSignal = 'SIGTERM' | 'SIGKILL'

export type TreeEnd
  = | { kind: 'ended', marks: readonly ProcessMark[], refused: readonly number[] }
    | { kind: 'gone' }
    | { kind: 'unread', reason: string }

export interface TreeKnown {
  marks?: readonly ProcessMark[]
  leaderExited?: boolean
}

export type ProcessState
  = | { kind: 'running', mark: ProcessMark }
    | { kind: 'gone' }
    | { kind: 'unread', reason: string }

export type WorkingFolder
  = | { kind: 'folder', folder: string }
    | { kind: 'unread', reason: string }

export interface SystemCommand {
  program: string
  args: string[]
}

export interface KeepAliveJob {
  label: string
  program: readonly string[]
  folder: string
  home: string
  environment: Readonly<Record<string, string>>
  log: string
  startedMark: string
  raisedWithinS: number
}

export interface KeepAliveFile {
  file: string
  text: string
}

export interface KeepAliveRemoval {
  beforeItsFilesGo: SystemCommand[]
  afterItsFilesGo: SystemCommand[]
}

export interface KeepAlive {
  keeper: string
  fileOf: (label: string, home: string) => string
  files: (job: KeepAliveJob) => KeepAliveFile[]
  load: (label: string, home: string, uid: number) => SystemCommand[]
  loaded: (label: string, uid: number) => SystemCommand
  removal: (label: string, uid: number) => KeepAliveRemoval
  valueIn: (text: string, name: string) => string | null
}

export interface SystemProcesses {
  platform: string
  shell: string
  commandShell: string
  sandboxProgram: string | null
  outliving: (argv: readonly string[]) => string[]
  limitedByNode: (command: string, limitMs: number) => string[]
  endTree: (leader: number, signal: EndSignal, known?: TreeKnown) => TreeEnd
  signalGroup: (leader: number, signal: NodeJS.Signals) => void
  stateOf: (pid: number, started?: string) => ProcessState
  workingFolder: (pid: number) => WorkingFolder
  keepAlive: KeepAlive
}

const CONTROL_CHARACTER = /\p{Cc}/u

export function onOneLine(value: string): string {
  if (CONTROL_CHARACTER.test(value))
    throw new Error(`the keep-alive takes no value with a control character: ${JSON.stringify(value)}`)
  return value
}
