import { ownerPathsOf } from '../../src/card/owner-paths.js'

export function ownerGlobs(ownerMergesText: string): string[] {
  const owner = ownerPathsOf(ownerMergesText)
  return [...owner.globs, ...owner.byRisk.flatMap(row => row.globs)]
}
