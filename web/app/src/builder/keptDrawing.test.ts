import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { builderStore, drawingFromKept, keptDrawing } from './builderStore'
import { keepStore, readKept, writeKept, type Area } from './keptDrawing'
import { IMPORTED, keptModule, moduleFromKept, moduleStore } from './moduleStore'
import { writeBinaryStl } from '../io/stl'

const b = builderStore.getState
const m = moduleStore.getState
const again = (value: unknown) => JSON.parse(JSON.stringify(value)) as unknown

function memory(limit = Infinity): Area & { map: Map<string, string> } {
  const map = new Map<string, string>()
  return {
    map,
    getItem: (key) => map.get(key) ?? null,
    setItem: (key, value) => {
      if (value.length > limit) throw new Error('full')
      map.set(key, value)
    },
    removeItem: (key) => {
      map.delete(key)
    },
  }
}

function draw() {
  b().clear()
  b().clickHousing(0, 0)
  b().clickHousing(30, 14)
  b().finishHousing(5)
  b().placePart('Sequin')
  const part = b().parts[0]
  b().setTool('trace')
  b().clickTrace(part.x - 3.49, part.y, 2)
  b().clickTrace(part.x - 12, part.y, 2)
  b().addVia(3, 3, 1)
}

beforeEach(() => vi.useFakeTimers())
afterEach(() => {
  vi.useRealTimers()
  b().clear()
  moduleStore.getState().reset()
})

describe('the drawing after a reload', () => {
  it('comes back the same, with its undo steps, printer, grid and tray', () => {
    draw()
    b().setPrinter('prusa xl')
    b().setGridSpacing(1.5)
    builderStore.setState({ gridOn: true, tray: { positions: Float32Array.from([1, 2, 3.5]), clearance: 10 } })
    const before = b()
    const back = drawingFromKept(again(keptDrawing(before, true)))
    expect(back).toMatchObject({ bodies: before.bodies, groups: before.groups, parts: before.parts, traces: before.traces, vias: before.vias })
    expect(back).toMatchObject({ printer: 'prusa xl', gridSpacing: 1.5, gridOn: true, past: before.past, future: before.future })
    expect(Array.from(back?.tray?.positions ?? [])).toEqual([1, 2, 3.5])
    expect(back?.message).toContain('Your last drawing is back.')
    b().setPrinter('snapmaker u1')
    builderStore.setState({ gridOn: false, gridSpacing: 2, tray: null })
  })

  it('never gives a new item the name of one that came back', () => {
    draw()
    const kept = again(keptDrawing(b(), false)) as { bodies: { id: string }[]; vias: { id: string }[] }
    kept.bodies[0].id = 'body-900'
    kept.vias[0].id = 'b950'
    builderStore.setState(drawingFromKept(kept) ?? {})
    b().addVia(5, 5, 1)
    b().makeHousing()
    const ids = [...b().bodies, ...b().parts, ...b().traces, ...b().vias].map((item) => item.id)
    expect(new Set(ids).size).toBe(ids.length)
    expect(b().vias[1].id).toBe('b951')
    expect(Number(b().bodies[1].id.slice(5))).toBeGreaterThan(900)
  })

  it('leaves out a part that is gone and says so, and survives a broken entry', () => {
    draw()
    const kept = again(keptDrawing(b(), false)) as { parts: unknown[]; traces: unknown[]; bodies: unknown[] }
    kept.parts.push({ id: 'b77', libraryId: 'Deleted', x: 0, y: 0, z: 0 })
    kept.traces.push({ id: 'b78', x0: 0, y0: null, z0: 0, x1: 0, y1: 0, z1: 0 }, null, 'x')
    const back = drawingFromKept(kept)
    expect(back?.parts).toHaveLength(1)
    expect(back?.traces).toHaveLength(1)
    expect(back?.message).toContain('Deleted is missing')
    for (const bad of [null, 'text', 5, []]) expect(drawingFromKept(bad)).toBeNull()
    expect(drawingFromKept({})).toMatchObject({ bodies: [], parts: [], past: [] })
    expect(drawingFromKept({})?.message).toBeUndefined()
  })

  it('is written shortly after a change, not on a mere selection', () => {
    const area = memory()
    keepStore(builderStore, 'k', ['bodies'], (state) => [keptDrawing(state, true)], [area])
    b().select(null)
    vi.advanceTimersByTime(2000)
    expect(area.map.size).toBe(0)
    draw()
    vi.advanceTimersByTime(1000)
    expect((readKept('k', [area]) as { bodies: unknown[] }).bodies).toHaveLength(1)
  })

  it('takes this tab before the browser, drops the undo steps when space is short, and forgets an older drawing that no longer fits', () => {
    const tab = memory()
    const browser = memory(12)
    browser.map.set('k', '"older"')
    writeKept('k', ['a long version with steps', 'short'], [tab, browser])
    expect(readKept('k', [tab, browser])).toBe('a long version with steps')
    expect(readKept('k', [browser])).toBe('short')
    writeKept('k', ['none of these versions', 'does fit in there'], [browser])
    expect(browser.map.has('k')).toBe(false)
    browser.map.set('k', '{broken')
    expect(readKept('k', [browser])).toBeNull()
  })
})

describe('Make module after a reload', () => {
  it('brings the imported shape, its place and its contacts back', () => {
    const soup = Float32Array.from([0, 0, 0, 8, 0, 0, 0, 6, 0, 0, 0, 0, 8, 0, 0, 0, 0, 3, 0, 0, 0, 0, 6, 0, 0, 0, 3, 8, 0, 0, 0, 6, 0, 0, 0, 3])
    expect(m().openImportedStl('Own.stl', writeBinaryStl(soup), true)).toBe(true)
    m().placeImportedContact(0, 0, 1)
    m().selectBody(IMPORTED)
    m().moveSelection(4, 0, 0)
    const { imported, contacts } = m()
    const kept = again(keptModule(m()))
    m().reset()
    moduleStore.setState(moduleFromKept(kept) ?? {})
    expect(m().imported).toEqual(imported)
    expect(m().contacts).toEqual(contacts)
    expect(m().name).toBe('Own')
    m().placeImportedContact(5, 0, 1)
    expect(m().contacts).toHaveLength(2)
  })

  it('brings drawn bodies back, and nothing when nothing was open', () => {
    expect(moduleFromKept(again(keptModule(m())))).toBeNull()
    m().clickBody(0, 0)
    m().clickBody(6, 4)
    m().finishBody(2)
    m().placeContact(1, 1)
    const { bodies, contacts } = m()
    expect(moduleFromKept(again(keptModule(m())))).toMatchObject({ bodies, contacts, tool: 'contact', imported: null })
    expect(moduleFromKept('text')).toBeNull()
  })
})
