import { beforeEach, describe, expect, it } from 'vitest'
import { readStl } from '../io/stl'
import { builderStore } from './builderStore'
import { itemBoxes } from './BuilderScene'
import { compileProject } from './compileProject'
import { boxStl, pocketCutters } from './slice'

function reset() {
  builderStore.setState({ bodies: [], groups: [], parts: [], traces: [], vias: [], selection: [], past: [], future: [], armed: null, tray: null, draft: null, tool: 'select' })
}

describe('select and move', () => {
  beforeEach(reset)

  it('drags the whole selection from where the drag started, and undo puts it back', () => {
    const s = builderStore.getState()
    s.makeHousing()
    s.placePart('Sequin')
    const part = builderStore.getState().parts[0]
    const bodyId = builderStore.getState().bodies[0].id
    builderStore.getState().selectMany([{ kind: 'body', id: bodyId }], true)
    expect(builderStore.getState().selection).toHaveLength(2)
    builderStore.getState().armHistory()
    builderStore.getState().dragSelection(1, 0)
    builderStore.getState().dragSelection(5, 2)
    builderStore.getState().commitArmed()
    const after = builderStore.getState()
    expect(after.parts[0].x).toBeCloseTo(part.x + 5)
    expect(after.parts[0].y).toBeCloseTo(part.y + 2)
    expect(after.bodies[0].x0).toBeCloseTo(5)
    after.undo()
    expect(builderStore.getState().parts[0].x).toBeCloseTo(part.x)
    expect(builderStore.getState().bodies[0].x0).toBeCloseTo(0)
  })

  it('gives every item a box for the selection window', () => {
    const s = builderStore.getState()
    s.makeHousing()
    s.placePart('Sequin')
    s.setTool('trace')
    s.clickTrace(2, 6.05, 1.9976)
    s.clickTrace(6.5076, 6.05, 1.9976)
    s.addVia(15, 6, 0)
    const boxes = itemBoxes(builderStore.getState())
    expect(boxes.map((b) => b.pick.kind)).toEqual(['body', 'part', 'trace', 'via'])
    const trace = boxes[2]
    expect(trace.max.z).toBeCloseTo(2.1976, 3)
    expect(trace.max.y - trace.min.y).toBeCloseTo(2.8, 3)
  })
})

describe('pocket cutters', () => {
  beforeEach(reset)

  it('cuts one groove per trace, as deep as the trace, under its top', async () => {
    const s = builderStore.getState()
    s.makeHousing()
    s.setTool('trace')
    s.clickTrace(2, 6, 3)
    s.clickTrace(18, 6, 3)
    const design = builderStore.getState()
    const compiled = compileProject(design)
    expect(compiled.ok).toBe(true)
    if (!compiled.ok) return
    const cutters = await pocketCutters(design, compiled.project)
    expect(Array.isArray(cutters)).toBe(true)
    if (!Array.isArray(cutters)) return
    expect(cutters).toHaveLength(1)
    const z = Array.from(readStl(cutters[0].bytes).positions).filter((_, i) => i % 3 === 2)
    expect(Math.max(...z)).toBeCloseTo(3, 4)
    expect(Math.min(...z)).toBeCloseTo(2.8, 4)
  })

  it('writes a closed box of twelve triangles', () => {
    expect(readStl(boxStl(0, 0, 0, 1, 1, 1)).positions.length).toBe(12 * 9)
  })
})
