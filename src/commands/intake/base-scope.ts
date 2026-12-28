import type { CardScope } from '../../card/test-runner.js'
import { existsSync } from 'node:fs'
import path from 'node:path'
import { findsNoTest, namedAbsentOutside, namedPaths, withinScope } from '../../card/test-runner.js'

export interface BaseScope {
  dir: string
  card: CardScope
  createdAreTheChange: boolean
}

function absentFrom(scope: BaseScope, file: string): boolean {
  return !existsSync(path.join(scope.dir, file))
}

export function unfitOnTheBase(command: string, scope: BaseScope): boolean {
  const absent = (file: string): boolean => absentFrom(scope, file)
  return findsNoTest(command, absent) || namedAbsentOutside(command, scope.card, absent).length > 0
}

export function checksOnlyCreatedPaths(command: string, scope: BaseScope): boolean {
  const named = namedPaths(command)
  return named.length > 0 && named.every(file => absentFrom(scope, file) && withinScope(file, [...scope.card.touches, ...scope.card.creates]))
}
