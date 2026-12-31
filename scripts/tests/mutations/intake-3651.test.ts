/* eslint-disable test/prefer-lowercase-title -- card #3651 asks each title to be the id of its mutation */
import { expect, it } from 'vitest'
import { unreplacedFieldDowngrades, witnessDowngrades } from '../../../src/commands/intake/admit-witnesses.js'

const PLAIN = '`pnpm check`'
const RED_ON_HEAD = '`pnpm check` exits 1'
const GREEN_ON_BOTH_FIELD = 'W1: `pnpm check` · head pass · base pass · invariant'

function replaces(previous: string, next: string): boolean {
  return witnessDowngrades([previous], [next]).length === 0
}

it('M00d607c683fc754d8fa01189fd3dca422ba0c086643c9a3deb23245b913aedda', () => {
  expect(replaces('`pnpm check` exits 1 on the base', PLAIN)).toBe(true)
})

it('M14d54bd8b21ff71938123eb26d25e358f5fbeae9cfcfdea85e92a91f301b85cf', () => {
  expect(replaces('`pnpm check` fails on the head', RED_ON_HEAD)).toBe(true)
})

it('M65ec45418107b6d0b694d805ce616b66cc0434a4b6c27fdfdc01e5bf1ad69983', () => {
  expect(replaces('`pnpm check` exits 1 on base', PLAIN)).toBe(true)
})

it('M76db3f37074bc4024a3e7b2e4525a6fce4b97617edb22f38491151d42b4715d4', () => {
  expect(replaces('`pnpm check` red on head', RED_ON_HEAD)).toBe(true)
})

it('M8efa942dc0ccde58fa42f2e817437850092770a04e76c7e6f930132f4bb5003f', () => {
  expect(replaces('`pnpm check` fails on head', RED_ON_HEAD)).toBe(true)
})

it('M9aba677ac94309570f164f2477ad78866529d9ae5f7111f920dcad2169e831cb', () => {
  expect(replaces('`pnpm check` exits 1 on main', PLAIN)).toBe(true)
})

it('Me710f7e2aa562da7ffdb4716cd95686edaae4884093c25fcfd8f6c1efe98e29b', () => {
  expect(replaces('`pnpm check` red on the head', RED_ON_HEAD)).toBe(true)
})

it('M5a437a5f401850b7a7718ab2051ac1f6627702ddf9216730ca78ab623a525955', () => {
  expect(replaces('`pnpm check` exits 0 on the base', GREEN_ON_BOTH_FIELD)).toBe(true)
})

it('Mf9cbfea9d5a73b9f8fdb5fadd0271451278987d899544406b243f5b184240a42', () => {
  expect(replaces('`pnpm check` exits 0 on main', GREEN_ON_BOTH_FIELD)).toBe(true)
})

it('M4c3b2ca8e7a0d8b99dfcfd3ff76dbf91101946bb3a1f0bc1739e4d8371743970', () => {
  const negated = 'W1: `! pnpm check` · head fail · base fail · invariant'
  const strict = 'W1: `pnpm check` · head pass · base fail · acceptance'
  expect(unreplacedFieldDowngrades([negated], [negated], [strict])).toEqual([])
})

it('M9c79572a3bf25c11f6427841d307c1078b170b254704572e5502c6f808cc5372', () => {
  expect(replaces('` pnpm check `', PLAIN)).toBe(true)
})

it('M954783ec139b15354fa5c13d4be7de9e5136bd256cd282703ba15d9eb0262914', () => {
  expect(replaces('`echo exits 1` exits 0 on base', 'W1: `echo exits 1` · head pass · base pass · invariant')).toBe(true)
})

it('M447c5499a7c9cb7e83d0a7bf97880c802f820d79ea644abc3a9c7a64866fd284', () => {
  expect(replaces(PLAIN, GREEN_ON_BOTH_FIELD)).toBe(false)
})

it('M9cfd1c8dba50260617be1194cc4de9d3c12fd2bf2496a9e50789f24672619ad0', () => {
  expect(unreplacedFieldDowngrades([GREEN_ON_BOTH_FIELD], [GREEN_ON_BOTH_FIELD], ['`pnpm check` exits 0 on base'])).toEqual([GREEN_ON_BOTH_FIELD])
})
