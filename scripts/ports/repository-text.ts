import { existsSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { repositoryRoot } from '../core/layout/built-entry.js'

export function textUnder(root: string): (file: string) => string | null {
  return (file) => {
    const source = path.join(root, file)
    return existsSync(source) ? readFileSync(source, 'utf8') : null
  }
}

export const factoryText = textUnder(repositoryRoot(import.meta.dirname, '..', '..'))
