import { afterEach, describe, expect, it } from 'vitest'
import { modeStore } from '../store/modeStore'
import { builderStore } from './builderStore'
import { builderTour, CARDS } from './builderTour'
import { moduleTour } from './moduleTour'

const t = builderTour.store.getState

afterEach(() => {
  t().close()
  modeStore.getState().showBuilder()
})

describe('builder tutorial', () => {
  it('shows every card once and changes nothing in the drawing', () => {
    builderStore.getState().makeHousing()
    const before = builderStore.getState()
    t().start()
    const seen: string[] = []
    while (t().step !== null) {
      seen.push(CARDS[t().step!].title)
      t().next()
    }
    expect(seen).toEqual(CARDS.map((card) => card.title))
    expect(builderStore.getState()).toBe(before)
    builderStore.getState().clear()
  })

  it('turns back, and stays on the first card there', () => {
    t().start()
    t().next()
    t().back()
    t().back()
    expect(t().step).toBe(0)
  })

  it('waits while Make module is open, and is over when the last card sends you to the viewer', () => {
    t().start()
    t().next()
    modeStore.getState().showModule()
    modeStore.getState().showBuilder()
    expect(t().step).toBe(1)
    expect(moduleTour.store.getState().step).toBeNull()
    while (t().step !== CARDS.length - 1) t().next()
    modeStore.getState().showViewer()
    expect(t().step).toBeNull()
  })
})
