import { accessSync, constants, statSync } from 'node:fs'
import { commandWordMissingFrom } from '../card/command-word.js'

export function isExecutableFile(file: string): boolean {
  try {
    accessSync(file, constants.X_OK)
    return statSync(file).isFile()
  }
  catch {
    return false
  }
}

export function unresolvedCommandWord(command: string, searchPath: string): string | null {
  return commandWordMissingFrom(command, searchPath, isExecutableFile)
}
