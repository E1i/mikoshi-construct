import { readFileSync } from 'node:fs'
import { expect, it } from 'vitest'
import { declaredTestNames } from '../../ports/witnesses.js'

it('reads the titles', () => {
  const names = (file: string): string[] | null => declaredTestNames(readFileSync(`scripts/tests/core/${file}`, 'utf8'))
  const evidence = names('release-evidence-holds-no-connection.test.ts')
  expect(evidence).toHaveLength(6)
  expect(evidence!.join('\n')).toContain('not the measures, the shard command, the finish of a brief or the evidence of a release imports node:sqlite')
  expect(evidence!.join('\n')).toContain('the evidence of a release is read through a repository that has no database behind it')
  expect(names('measure-repository.test.ts')!.join('\n')).toContain('the measure repository answers the owner questions of a window without handing out the connection')
})
