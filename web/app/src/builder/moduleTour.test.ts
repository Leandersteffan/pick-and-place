import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { modeStore } from '../store/modeStore'
import { moduleStore } from './moduleStore'
import { moduleTour, STEPS } from './moduleTour'

const m = moduleStore.getState
const t = moduleTour.store.getState
const title = () => (t().step === null ? null : STEPS[t().step!].title)

function outline() {
  m().setTool('body')
  m().clickBody(0, 0)
  m().clickBody(8, 6)
}

/** The LED of the tutorial, done as its cards say, up to the open contact step. */
function drawLed() {
  outline()
  m().finishBody(1.5)
  const id = m().bodies[0].id
  m().editBodySize(id, 'x', 5)
  m().editBodySize(id, 'y', 3)
}

beforeEach(() => {
  m().clear()
  t().start()
})

afterEach(() => {
  t().close()
  m().remove('My LED')
  m().clear()
  modeStore.getState().showBuilder()
})

describe('Make module tutorial', () => {
  it('goes from an empty page to a saved LED, one card for each thing that was done', async () => {
    const seen = [title()]
    const stop = moduleTour.store.subscribe(() => seen.push(title()))
    t().next()
    drawLed()
    m().setTool('contact')
    m().placeContact(0.6, 1.5)
    expect(title()).toBe('Place two contacts')
    m().placeContact(4.4, 1.5)
    m().setName('My LED')
    await m().save()
    t().next()
    stop()
    expect(seen).toEqual(STEPS.map((step) => step.title).filter((text) => text !== 'Start with an empty page'))
    const led = m().saved.find((module) => module.id === 'My LED')
    expect(led?.box.map((n) => Math.round(n * 1000) / 1000)).toEqual([-2.5, -1.5, 0, 2.5, 1.5, 1.5])
    expect(led?.contacts).toHaveLength(2)
  })

  it('asks for an empty page only when something is open, and changes nothing by itself', () => {
    outline()
    m().finishBody(2)
    const open = m().bodies
    t().start()
    t().next()
    expect(title()).toBe('Start with an empty page')
    expect(m().bodies).toBe(open)
    m().clear()
    expect(title()).toBe('Draw the outline')
  })

  it('goes back to the outline when it was dropped, and does not ask for a height twice', () => {
    t().next()
    outline()
    expect(title()).toBe('Give it a height')
    m().setTool('body')
    expect(title()).toBe('Draw the outline')
    outline()
    t().back()
    expect(title()).toBe('Draw the outline')
    m().finishBody(1.5)
    expect(title()).toBe('Set the exact size')
  })

  it('takes the name of the last module out of the field, so Save does not replace it', async () => {
    t().close()
    drawLed()
    m().setName('My LED')
    await m().save()
    m().selectAll()
    m().removeSelected()
    expect(m().bodies).toEqual([])
    expect(m().name).toBe('My LED')
    t().start()
    t().next()
    expect(m().name).toBe('')
    expect(m().saved.some((module) => module.id === 'My LED')).toBe(true)
  })

  it('stays open while the page is changed, and is over when the last card sends you to the builder', () => {
    modeStore.getState().showModule()
    t().next()
    modeStore.getState().showBuilder()
    expect(title()).toBe('Draw the outline')
    modeStore.getState().showModule()
    while (t().step !== STEPS.length - 1) t().next()
    modeStore.getState().showBuilder()
    expect(t().step).toBeNull()
  })
})
