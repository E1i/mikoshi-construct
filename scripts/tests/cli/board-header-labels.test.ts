import { describe, expect, it } from 'vitest'
import { LORE, PLAIN_LORE } from '../../../src/ui/lore/index.js'
import { readUiVersionPin, uiReading } from '../../cli/board-page/live-cards.js'

describe('board header labels', () => {
  it('the board header labels read ghost protocol, board and refresh in, never model, ui or next in', () => {
    expect(PLAIN_LORE.boardHeaderReadings).toEqual({ model: 'ghost protocol', ui: 'board', refresh: 'refresh in' })
    expect(LORE.boardHeaderReadings).toEqual(PLAIN_LORE.boardHeaderReadings)
    const reading = uiReading()
    expect(reading).toBe(`<span>board <b>v${readUiVersionPin().version}</b></span>`)
    expect(reading).not.toContain('ui ')
    expect(reading).not.toContain('model')
    expect(reading).not.toContain('next in')
  })
})
