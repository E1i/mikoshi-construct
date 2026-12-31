import type { Stats } from 'node:fs'
import { closeSync, constants, lstatSync, openSync, readFileSync, rmSync, writeFileSync } from 'node:fs'

function ownFileAt(file: string): Stats | undefined {
  const found = lstatSync(file, { throwIfNoEntry: false })
  if (found !== undefined && (!found.isFile() || found.nlink > 1))
    throw new Error(`${file} is a link or no regular file, so it is not opened`)
  return found
}

export function refuseLinks(files: readonly string[]): void {
  files.forEach(ownFileAt)
}

export function unlinkedText(file: string): string | null {
  if (ownFileAt(file) === undefined)
    return null
  const opened = openSync(file, constants.O_RDONLY | constants.O_NOFOLLOW)
  try {
    return readFileSync(opened, 'utf8')
  }
  finally {
    closeSync(opened)
  }
}

export function createdAnew(file: string): number {
  rmSync(file, { force: true })
  return openSync(file, 'wx')
}

export function writeAnew(file: string, text: string): void {
  const opened = createdAnew(file)
  try {
    writeFileSync(opened, text)
  }
  finally {
    closeSync(opened)
  }
}
