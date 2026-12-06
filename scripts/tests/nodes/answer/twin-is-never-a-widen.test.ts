import { describe, expect, it } from 'vitest'
import { outsideTouchesStopOf, questionWidenOf } from '../../../nodes/answer/twin-widen.js'

const TOUCHED = 'scripts/a.ts'
const FACTORY = 'contract/factory.json'
const MODULE_FILES = 'contract/module-files.json'
const SOURCE = 'scripts/core/layer-map.ts'
const SCOPE = { touches: [TOUCHED], creates: [] }

describe('a registered derived twin is never a touches widen', () => {
  it('a context-warn stop on contract/factory.json alone opens no widen stop', () => {
    expect(outsideTouchesStopOf([FACTORY])).toEqual({ kind: 'regenerate', twins: [FACTORY] })
  })

  it('a widen naming a twin and a source widens only the source', () => {
    expect(questionWidenOf(SCOPE, [SOURCE, FACTORY])).toEqual({ uncovered: [SOURCE], widened: [SOURCE] })
  })

  it('a context-warn stop naming a twin and a source widens only the source', () => {
    expect(outsideTouchesStopOf([SOURCE, FACTORY])).toEqual({ kind: 'widen', paths: [SOURCE] })
  })

  it('a question widen naming only twins leaves nothing uncovered and widens nothing', () => {
    expect(questionWidenOf(SCOPE, [FACTORY, MODULE_FILES])).toEqual({ uncovered: [], widened: [] })
  })

  it('a source already in the touches is widened but not uncovered', () => {
    expect(questionWidenOf(SCOPE, [TOUCHED, FACTORY])).toEqual({ uncovered: [], widened: [TOUCHED] })
  })

  it('with no admitted scope every source is uncovered and no twin is', () => {
    expect(questionWidenOf(null, [SOURCE, FACTORY])).toEqual({ uncovered: [SOURCE], widened: [SOURCE] })
  })
})
