import * as THREE from 'three'
import { afterEach, describe, expect, it } from 'vitest'
import { moduleBoxes } from './ModuleScene'
import { IMPORTED, moduleStore } from './moduleStore'
import { isDrag, windowPicks } from './selectWindow'
import { boxStl } from './slice'

const m = moduleStore.getState

/** A straight view from above, 100 by 100 pixels for 20 by 20 mm, so 5 pixels are 1 mm and Y points up. */
function above() {
  const camera = new THREE.OrthographicCamera(-10, 10, 10, -10, 0.1, 100)
  camera.position.set(0, 0, 50)
  camera.up.set(0, 1, 0)
  camera.lookAt(0, 0, 0)
  camera.updateMatrixWorld()
  return camera
}
const caught = (x0: number, y0: number, x1: number, y1: number) =>
  windowPicks({ x0, y0, x1, y1 }, above(), 100, 100, moduleBoxes(m().bodies, m().imported))

function body(x0: number, y0: number, x1: number, y1: number): string {
  m().setTool('body')
  m().clickBody(x0, y0)
  m().clickBody(x1, y1)
  m().finishBody(2)
  return m().bodies[m().bodies.length - 1].id
}

afterEach(() => m().reset())

describe('selection window in Make module', () => {
  it('takes what is fully inside from left to right, and what it touches from right to left', () => {
    const left = body(-8, -2, -4, 2)
    const right = body(2, -2, 6, 2)
    expect(caught(2, 30, 90, 70)).toEqual([left, right])
    expect(caught(2, 30, 70, 70)).toEqual([left])
    expect(caught(70, 70, 2, 30)).toEqual([left, right])
    expect(caught(40, 5, 60, 20)).toEqual([])
  })

  it('catches the imported shape where it stands now', () => {
    expect(m().openImportedStl('Own.stl', boxStl(0, 0, 0, 4, 4, 2), false)).toBe(true)
    expect(caught(35, 35, 65, 65)).toEqual([IMPORTED])
    m().selectBody(IMPORTED)
    m().moveSelection(6, 0, 0)
    expect(caught(35, 35, 65, 65)).toEqual([])
    expect(caught(65, 35, 95, 65)).toEqual([IMPORTED])
  })

  it('selects what was caught, Shift adds, and the caught bodies group and move together', () => {
    const a = body(-8, -2, -4, 2)
    const b = body(2, -2, 6, 2)
    m().selectMany([a], false)
    m().selectMany([a, b], true)
    expect(m().selection).toEqual([a, b])
    expect(m().message).toBe('2 selected.')
    m().group()
    m().selectMany([b], false)
    m().moveSelection(1, 0, 0)
    expect(m().bodies.map((item) => item.x0)).toEqual([-7, 3])
    m().selectMany([], false)
    expect(m().selection).toEqual([])
    expect(m().message).toContain('Nothing was inside')
  })

  it('is no window when the mouse barely moved', () => {
    expect(isDrag({ x0: 10, y0: 10, x1: 13, y1: 12 })).toBe(false)
    expect(isDrag({ x0: 10, y0: 10, x1: 10, y1: 30 })).toBe(true)
  })
})
