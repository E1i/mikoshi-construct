/* eslint-disable test/prefer-lowercase-title -- card #3565 asks each title to be the id of its mutation */
import { expect, it } from 'vitest'
import { PORT_START, portStartsOn } from '../../policy/port-starts.js'

const CALL = 'outputOf(\'git\', [\'status\'])'
const COMPARING_CALL = 'outputOf(\'git\', [count < limit])'
const UNCERTAIN_CALL = 'outputOf(\'git\', [count < limit], count / 2)'
const MENTION = `// ${CALL}`
const OPEN_MENTION = '// outputOf(\'git\','
const NEXT_LINE = 'report()'

interface Reading {
  start: string
  line: string
}

function readingsOf(...shown: string[]): Reading[] {
  const hunk = ['@@ -1,9 +1,9 @@', ' import { outputOf } from \'../../ports/child-process.js\'', ...shown].join('\n')
  return portStartsOn([hunk], '+').map(({ start, line }) => ({ start, line }))
}

function readingsOfAdded(...added: string[]): Reading[] {
  return readingsOf(...added.map(line => `+${line}`))
}

function startKey(...pairedBy: string[]): string {
  return [PORT_START, 'outputOf', ...pairedBy].join('\u0000')
}

const READ = startKey('\'git\'', '[\'status\']')
const UNREAD = startKey('unread on +')

it('Mced69a8a5b42af2a3b5633b49179b7a8d3109d480153153785df53634526737a', () => {
  expect(readingsOfAdded(COMPARING_CALL, NEXT_LINE)).toEqual([{ start: UNREAD, line: COMPARING_CALL }])
})

it('Mf864a8f4cc4014fc0134bbbe6130ffeacfd8db86f25e82184cd1f68fc1bc4e21', () => {
  expect(readingsOfAdded(UNCERTAIN_CALL, NEXT_LINE)).toEqual([{ start: UNREAD, line: `${UNCERTAIN_CALL} ${NEXT_LINE}` }])
})

it('Mc2245ff93633cfe88ed1cf5446481b210aed87eafb11a9b6ab2ce40978d22dc6', () => {
  const call = 'outputOf(\'git\',[\'status\'])'
  expect(readingsOfAdded(call)).toEqual([{ start: READ, line: call }])
})

it('M56101ec27a444037799f786d4a5ff3de48959f9f7dbc22fe531c8f894cafac7b', () => {
  expect(readingsOfAdded(MENTION)).toEqual([{ start: startKey(MENTION), line: MENTION }])
})

it('M0e427dde68dd455fb539e909860ca2b885a0555d10666ffb28d0999ddad5f6f6', () => {
  expect(readingsOfAdded(NEXT_LINE, MENTION)).toEqual([{ start: startKey(MENTION), line: MENTION }])
})

it('M2a9e9862e6981bc7e3244e94fb4adfe2f9fd7289bdf399d3e755a14a9eb9e026', () => {
  expect(readingsOfAdded(NEXT_LINE, OPEN_MENTION, NEXT_LINE)).toEqual([{ start: UNREAD, line: `${OPEN_MENTION} ${NEXT_LINE}` }])
})

it('M73639a3d35c6cbc04a05db7effccb3558e247b0a576993925b2d584d8a27402c', () => {
  const mention = `${MENTION})`
  expect(readingsOfAdded(mention, NEXT_LINE)).toEqual([{ start: UNREAD, line: mention }])
})

it('Mea931893e8d14beccc4f481560ddfbd0ed413b8b1dd1dfd93b3547ba243f46ea', () => {
  expect(readingsOfAdded(MENTION, NEXT_LINE)).toEqual([{ start: startKey(MENTION), line: MENTION }])
})

it('Mfa7c1f29910d0bbfd40dbcffaea992cac76096c935f584a056fd1a696ddad143', () => {
  expect(readingsOfAdded(OPEN_MENTION, NEXT_LINE)).toEqual([{ start: UNREAD, line: `${OPEN_MENTION} ${NEXT_LINE}` }])
})

it('Mc18a729006b8db7886ea60f74c938ac7ed87abe58ddaf436bac742b7913a6537', () => {
  expect(readingsOf(` ${CALL}`, `+${NEXT_LINE}`)).toEqual([])
})

it('Mc12509d165c23f71406dc48b443c7b7e4379620dcc3118ad398f9facfa9e9067', () => {
  const quoted = `const example = "${CALL}"`
  expect(readingsOfAdded(quoted, NEXT_LINE)).toEqual([{ start: startKey(quoted), line: quoted }])
})

it('Mc043309fa1b3491307b68c7262e9e71079c88912838aeba3b4d2a043839287fd', () => {
  expect(readingsOfAdded(CALL, NEXT_LINE)).toEqual([{ start: READ, line: CALL }])
})

it('M135b964d08a30438bea2b15a53e983127a027f72ba315191d1c8f764392bd2ec', () => {
  expect(readingsOfAdded('outputOf(', '...command', ')')).toEqual([{ start: UNREAD, line: 'outputOf( ...command )' }])
})

it('M60c051bc8d632d24e3f87de4659c21d89e60b9e454e4061686ef18080906ea12', () => {
  expect(readingsOfAdded('outputOf(', '\'git\',', '[\'status\']', ')')).toEqual([{ start: READ, line: 'outputOf(' }])
})
