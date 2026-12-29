/* eslint-disable test/prefer-lowercase-title -- card #3563 asks each title to be the id of its mutation */
import { expect, it } from 'vitest'
import { PORT_START, portStartsOn } from '../../policy/port-starts.js'

const GIT = '\'git\''
const STATUS = '[\'status\']'
const NEXT_LINE = 'report()'

interface Reading {
  start: string
  line: string
}

function readingsOf(...added: string[]): Reading[] {
  const shown = added.flatMap(text => text.split('\n')).map(line => `+${line}`)
  const hunk = ['@@ -1,1 +1,9 @@', ' import { outputOf } from \'../../ports/child-process.js\'', ...shown].join('\n')
  return portStartsOn([hunk], '+').map(({ start, line }) => ({ start, line }))
}

function startsOf(...added: string[]): string[] {
  return readingsOf(...added).map(({ start }) => start)
}

function startKey(...pairedBy: string[]): string {
  return [PORT_START, 'outputOf', ...pairedBy].join('\u0000')
}

const UNREAD = startKey('unread on +')

it('M1ef9ae45324f99f742524cec63e2232d4b884feb47397c00c13d85475cb85e08', () => {
  expect(startsOf(`outputOf(\n  ${GIT},\n  ${STATUS}\n)`)).toEqual([startKey(GIT, STATUS)])
})

it('Mbdcd68f9d778e6ce07f72dfa78a91c8a2092d857c1c8f750a7c79c3cc35473da', () => {
  expect(startsOf(`outputOf(${GIT}, [\n    'status',\n  ])`)).toEqual([startKey(GIT, '[\n\'status\',\n]')])
})

it('Mda3ac4237c59650c703b157baa44d4d973c6e4dc9ce25d50ecf386d1137aca61', () => {
  expect(startsOf(`outputOf(${GIT}, [\n    'log',\n    'main',\n  ])`)).toEqual([startKey(GIT, '[\n\'log\',\n\'main\',\n]')])
})

it('M89daa45e8605ebee7ee4b03e5b5f1cdcea085532e839baf871a0a11752ca9cce', () => {
  expect(startsOf(' * a line of a comment above the call', `outputOf(${GIT}, ${STATUS})`)).toEqual([startKey(GIT, STATUS)])
})

it('Me810b4ab2cf3acd9034956bc42b07a8ac49b9285c355813e9bcb74392743e281', () => {
  expect(startsOf('const half = count / 2', `outputOf(${GIT}, ${STATUS})`)).toEqual([startKey(GIT, STATUS)])
})

it('M22295023574869c257db5df26abe7d9704ff83412d7c2cc5329d3392b0210391', () => {
  expect(startsOf(`outputOf(${GIT}, ${STATUS}, options)`)).toEqual([startKey(GIT, STATUS)])
})

it('Mab78692d2120d6866376707bc51f7031e7f264824e4446e38317e154ecd012d1', () => {
  expect(startsOf(`outputOf(${GIT}, ${STATUS}, { cwd: tree })`)).toEqual([startKey(GIT, STATUS)])
})

it('M5424f8953fd528bb3461e4481757bdfb08ad65800429d44b75aaf47fe0f6fdae', () => {
  expect(startsOf(`outputOf(${GIT}, [`)).toEqual([UNREAD])
})

it('M7b10e37f0dfe1031e21b9c8a64030890d3af86e27580e39aa7aed15d6efcde42', () => {
  expect(startsOf(`outputOf(${GIT}, [count / 2])`)).toEqual([UNREAD])
})

it('M99b0f4a4785d1130bb6a249f7e2b986b6186e6d8a3161ce794e97cdc0acc5660', () => {
  expect(startsOf(`outputOf(tools[count / 2], ${STATUS})`)).toEqual([UNREAD])
})

it('M1475e46d87d0025e04f360f3daf5604ab91c019075107508b76b92eea6e586ed', () => {
  expect(startsOf('const fewer = count < limit', `outputOf(${GIT}, ${STATUS})`)).toEqual([startKey(GIT, STATUS)])
})

it('M06f01cb3064a2a7c084b93db9d53d4cdf956deead4b3865e50a5cb594f03668d', () => {
  expect(startsOf(`outputOf(${GIT}, [count < limit])`)).toEqual([UNREAD])
})

it('M2493b974d7d428acf7e0b96cfec1e6e5903c771747137568e06ca4009786011d', () => {
  expect(startsOf('outputOf(...command, options)')).toEqual([UNREAD])
})

it('M3b12443d0f265c94497e9cd86f5c6f6541b92e7933e23478389354659eb1a810', () => {
  const call = `outputOf(${GIT}, [count < limit])`
  expect(readingsOf(call, NEXT_LINE)).toEqual([{ start: UNREAD, line: call }])
})

it('M921b2d357d7edc383649905a5069586386ec289bfaf2f96220768194c5e252e8', () => {
  const call = `outputOf(${GIT}, [count < limit], count / 2)`
  expect(readingsOf(call, NEXT_LINE)).toEqual([{ start: UNREAD, line: `${call} ${NEXT_LINE}` }])
})
