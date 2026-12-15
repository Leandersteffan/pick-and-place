import { describe, expect, it } from 'vitest'
import { validateSpec } from '../schema/validate'
import { builderStore } from './builderStore'
import { compileProject } from './compileProject'
import {
  bodySize,
  clearanceBounds,
  compileSpec,
  seatVia,
  componentRecord,
  gridDots,
  housingFromCorners,
  maxRadius,
  nearestContact,
  orthoPoint,
  partContacts,
  setBodyCorner,
  setBodySize,
  snapHeight,
  traceRecord,
  type Body,
  type Placement,
} from './design'
import { bodyStl, meshBounds, meshVolume } from './slice'
import { readStl } from '../io/stl'

const sequin: Placement = { id: 's', libraryId: 'Sequin', x: 10, y: 6, z: 0 }

function body(x0: number, y0: number, z0: number, x1: number, y1: number, z1: number, radius = 0, id = 'h'): Body {
  return { id, x0, y0, z0, x1, y1, z1, radius }
}

describe('builder design', () => {
  it('matches the plugin trace record for a sequin', () => {
    const contacts = partContacts(sequin)
    const built = traceRecord(
      {
        id: 't',
        x0: 6.5076,
        y0: 6.0502,
        z0: 1.9976,
        x1: 13.4923,
        y1: 6.0459,
        z1: 1.9976,
      },
      contacts,
    )
    expect(built.ok).toBe(true)
    if (!built.ok) return
    expect(built.part.pause_layer).toBe(12)
    expect(built.part.horizontal).toBe(true)
    expect(built.part.width).toBe(2.8)
    expect(built.part.height).toBe(0.2)
    expect(built.part.place.z).toBeCloseTo(2.1976, 6)
    expect(built.part.length).toBeCloseTo(10.084701323607188, 6)
    expect(built.part.line_from.x).toBeCloseTo(4.957600293726395, 6)
    expect(built.part.line_to.x).toBeCloseTo(15.042299706273605, 6)
    expect(built.part.tamps?.map((tamp) => tamp.type)).toEqual([3, 3])
  })

  it('gives the sequin the body size that Rhino exported for the demo print', () => {
    const record = componentRecord(sequin, 'part-1.stl')
    expect(record).not.toBeNull()
    if (!record) return
    expect(record.type).toBe('pcb')
    expect(record.pause_layer).toBe(11)
    expect(record.place.x).toBeCloseTo(9.99995, 4)
    expect(record.place.y).toBeCloseTo(6.0472, 4)
    expect(record.place.z).toBeCloseTo(1.9976, 4)
    // demo-v1 spec.json: size 9.5443 x 3.9649 x 1.9976
    expect(record.size.x).toBeCloseTo(9.5443, 2)
    expect(record.size.y).toBeCloseTo(3.9649, 2)
    expect(record.size.z).toBeCloseTo(1.9976, 3)
    expect(record.bbox_min.x).toBeCloseTo(5.2279, 4)
    expect(record.prinjection).toHaveLength(2)
    expect(record.mesh).toBe('part-1.stl')
  })

  it('compiles a valid spec and keeps the trace before the part', () => {
    const compiled = compileSpec({
      bodies: [body(0, 0, 0, 20, 12, 3)],
      groups: [],
      parts: [sequin],
      traces: [
        {
          id: 't',
          x0: 6.5076,
          y0: 6.0502,
          z0: 1.9976,
          x1: 13.4923,
          y1: 6.0459,
          z1: 1.9976,
        },
      ],
      vias: [{ id: 'v', x: 1, y: 1, z: 0 }],
    })
    expect(compiled.ok).toBe(true)
    if (!compiled.ok) return
    expect(compiled.spec.parts.map((part) => part.type)).toEqual(['trace_cloth', 'plug', 'pcb'])
    expect(compiled.spec.parts[1]).toMatchObject({ type: 'plug', radius: 0.95, height: 2.8, place: { x: 1, y: 1, z: 2.8 }, pause_layer: 15 })
    expect(compiled.spec.parts[2].type === 'pcb' && compiled.spec.parts[2].mesh).toBe('part-2.stl')
    expect(compiled.spec.use_trace_braid).toBe(false)
    const project = compileProject({
      bodies: [body(0, 0, 0, 20, 12, 3)],
      groups: [],
      parts: [sequin],
      traces: [],
      vias: [],
    })
    expect(project.ok).toBe(true)
    if (!project.ok) return
    expect(validateSpec(project.project.spec).valid).toBe(true)
    expect(project.project.files['housing.stl']?.byteLength).toBeGreaterThan(80)
    expect(project.project.files['part-0.stl']).toBeDefined()
  })

  it('squares a trace and snaps to a contact within 3 mm', () => {
    expect(orthoPoint({ x: 0, y: 0 }, { x: 8, y: 1 })).toEqual({ x: 8, y: 0 })
    expect(orthoPoint({ x: 0, y: 0 }, { x: 1, y: -9 })).toEqual({ x: 0, y: -9 })
    const contacts = partContacts(sequin)
    expect(nearestContact(contacts[0].x + 2, contacts[0].y, contacts)?.x).toBeCloseTo(contacts[0].x, 4)
    expect(nearestContact(0, 0, contacts)).toBeNull()
  })

  it('builds a housing from two corners and a height, and refuses a flat or thin one', () => {
    expect(housingFromCorners(11, 8, 1, 2, 2.4)).toEqual({ x0: 1, y0: 2, z0: 0, x1: 11, y1: 8, z1: 2.4 })
    expect(typeof housingFromCorners(1, 1, 1.1, 9, 3)).toBe('string')
    expect(typeof housingFromCorners(1, 1, 9, 9, 0.1)).toBe('string')
    expect(snapHeight(2.93)).toBe(3)
    expect(snapHeight(0.01)).toBe(0.2)
  })

  it('adds a body on every Draw housing, so a second body does not delete the first', () => {
    const s = builderStore.getState
    s().clear()
    s().setTool('housing')
    s().clickHousing(0, 0)
    s().clickHousing(20, 12)
    expect(s().bodies).toHaveLength(0)
    s().finishHousing(3)
    expect(s().bodies).toHaveLength(1)
    expect(s().bodies[0]).toMatchObject({ x0: 0, y0: 0, z0: 0, x1: 20, y1: 12, z1: 3, radius: 0 })
    expect(s().tool).toBe('select')
    s().setTool('housing')
    s().clickHousing(5, 5)
    s().clickHousing(15, 25)
    s().finishHousing(1.6)
    expect(s().bodies).toHaveLength(2)
    expect(s().bodies[0]).toMatchObject({ x1: 20 })
    expect(s().bodies[1]).toMatchObject({ x0: 5, y0: 5, x1: 15, y1: 25, z1: 1.6 })
    s().makeHousing()
    expect(s().bodies).toHaveLength(3)
    s().undo()
    expect(s().bodies).toHaveLength(2)
    s().clear()
  })

  it('moves a housing body in Z, and keeps the other bodies in place', () => {
    const s = builderStore.getState
    s().clear()
    s().makeHousing()
    s().makeHousing()
    const [first, second] = s().bodies
    s().select({ kind: 'body', id: first.id })
    s().moveSelection(1, 2, 0.6)
    expect(s().bodies[0]).toMatchObject({ x0: 1, y0: 2, z0: 0.6, z1: 3.6 })
    expect(s().bodies[1].z0).toBe(second.z0)
    s().clear()
  })

  it('sets a body corner and size to the exact numbers typed', () => {
    const edited = setBodySize(setBodyCorner(body(0, 0, 0, 20, 12, 3), 'z', 1.5), 'x', 7.25)
    expect(edited.z0).toBe(1.5)
    expect(edited.z1).toBe(4.5)
    expect(edited.x0).toBe(0)
    expect(edited.x1).toBe(7.25)
    expect(bodySize(edited).x).toBe(7.25)
  })

  it('groups bodies so a move shifts every member, and an ungrouped move does not', () => {
    const s = builderStore.getState
    s().clear()
    s().makeHousing()
    s().makeHousing()
    const [a, b] = s().bodies
    s().select({ kind: 'body', id: a.id })
    s().select({ kind: 'body', id: b.id }, true)
    s().group()
    s().select({ kind: 'body', id: a.id })
    s().moveSelection(5, 0, 0)
    expect(s().bodies[0].x0).toBe(a.x0 + 5)
    expect(s().bodies[1].x0).toBe(b.x0 + 5)
    s().select({ kind: 'body', id: a.id })
    s().ungroup()
    s().moveSelection(5, 0, 0)
    expect(s().bodies[0].x0).toBe(a.x0 + 10)
    expect(s().bodies[1].x0).toBe(b.x0 + 5)
    s().clear()
  })

  it('rounds a box by a corner radius, keeping the bounds and losing volume', () => {
    const sharp = body(0, 0, 0, 10, 10, 2)
    const rounded = { ...sharp, radius: 3 }
    expect(rounded.radius).toBeLessThanOrEqual(maxRadius(rounded))
    const sharpMesh = readStl(bodyStl(sharp)).positions
    const roundedMesh = readStl(bodyStl(rounded)).positions
    const a = meshBounds(sharpMesh)
    const c = meshBounds(roundedMesh)
    expect(c.min).toEqual(a.min)
    expect(c.max).toEqual(a.max)
    expect(meshVolume(roundedMesh)).toBeLessThan(meshVolume(sharpMesh))
    expect(meshVolume(roundedMesh)).toBeGreaterThan(0)
  })

  it('moves a part and its traces up one layer together, and the trace follows the contacts', () => {
    const s = builderStore.getState
    s().clear()
    s().makeHousing()
    s().placePart('Sequin')
    const part = s().parts[0]
    const [a, b] = partContacts(part)
    s().setTool('trace')
    s().clickTrace(a.x, a.y, a.z)
    s().clickTrace(b.x, a.y, b.z)
    expect(s().traces).toHaveLength(1)
    s().select({ kind: 'part', id: part.id })
    s().select({ kind: 'trace', id: s().traces[0].id }, true)
    expect(s().selection).toHaveLength(2)
    s().moveSelection(0, 0, 0.2)
    expect(s().parts[0].z).toBeCloseTo(0.2, 9)
    expect(s().traces[0].z0).toBeCloseTo(a.z + 0.2, 9)
    const compiled = compileSpec(s())
    expect(compiled.ok).toBe(true)
    if (!compiled.ok) return
    const trace = compiled.spec.parts[0]
    const pcb = compiled.spec.parts[1]
    expect(trace.type).toBe('trace_cloth')
    expect(trace.place.z).toBeCloseTo(a.z + 0.4, 6)
    expect(pcb.pause_layer).toBe(12)
    expect(trace.pause_layer).toBe(13)
    s().moveSelection(0, 0, -0.4)
    expect(s().parts[0].z).toBeCloseTo(0.2, 9)
    expect(s().message).toContain('below the bed')
    s().clear()
  })

  it('places grid dots over an empty model at height 0', () => {
    const dots = gridDots(null, 2, 0)
    expect(Array.isArray(dots)).toBe(true)
    if (!Array.isArray(dots)) return
    expect(dots[0]).toEqual({ x: -16, y: -16, z: 0 })
    expect(dots.length).toBe(17 * 17)
    expect(gridDots(null, 0.1, 0)).toBe('Grid spacing has to be at least 0.2 mm.')
  })

  it('measures the gap from a trace that sticks out toward the tray', () => {
    const design = {
      bodies: [{ id: 'h', x0: 0, y0: 20, z0: 0, x1: 18, y1: 32, z1: 3, radius: 0 }],
      groups: [],
      parts: [],
      traces: [{ id: 't', x0: 2, y0: 10, z0: 0.2, x1: 16, y1: 10, z1: 0.2 }],
      vias: [],
    }
    const bounds = clearanceBounds(design)
    expect(bounds?.minY).toBeLessThan(20)
    expect(bounds?.minY).toBeCloseTo(10 - 1.4, 5)
  })

  it('moves one trace end and writes the chosen printer', () => {
    const s = builderStore.getState
    s().clear()
    s().makeHousing()
    s().clickTrace(0, 0, 0.2)
    s().clickTrace(10, 0, 0.2)
    const trace = s().traces[0]
    s().select({ kind: 'trace-end', id: trace.id, end: 1 })
    s().moveSelection(3, 0, 0)
    expect(s().traces[0].x0).toBe(trace.x0)
    expect(s().traces[0].y1).toBeCloseTo(trace.y1)
    expect(s().traces[0].x1).toBeCloseTo(trace.x1 + 3)
    s().setPrinter('prusa mini')
    const compiled = compileSpec(s())
    expect(compiled.ok && compiled.spec.printer).toBe('prusa mini')
    s().clear()
  })

  it('fills a shared corner out to the other trace and does not run past it', () => {
    const a = { id: 'a', x0: 0, y0: 0, z0: 0.2, x1: 10, y1: 0, z1: 0.2 }
    const b = { id: 'b', x0: 10, y0: 0, z0: 0.2, x1: 10, y1: 8, z1: 0.2 }
    const built = traceRecord(a, [], [a, b])
    const other = traceRecord(b, [], [a, b])
    expect(built.ok && other.ok).toBe(true)
    if (!built.ok || !other.ok) return
    expect(built.part.line_to.x).toBeCloseTo(11.4)
    expect(built.part.line_from.x).toBeLessThan(0)
    expect(other.part.line_from.y).toBeCloseTo(-1.4)
    expect(built.part.tamps?.some((tamp) => tamp.x === 10)).toBe(false)
  })

  it('leaves a part out of the pick list when it is the housing, and still places the other one', () => {
    const compiled = compileSpec({
      bodies: [],
      groups: [],
      parts: [
        { ...sequin, housing: true },
        { id: 'led', libraryId: 'Sequin', x: 2, y: 2, z: 0 },
      ],
      traces: [],
      vias: [],
    })
    expect(compiled.ok).toBe(true)
    if (!compiled.ok) return
    expect(compiled.spec.parts).toHaveLength(1)
    expect(compiled.spec.parts[0].place.x).toBeCloseTo(2, 0)
  })

  it('keeps a via at the click height when the housing is a part', () => {
    const seat = seatVia(10, 6, 0.4, {
      traces: [],
      bodies: [],
      parts: [{ ...sequin, housing: true }],
    })
    expect(seat.z).toBeCloseTo(0.4)
  })

  it('seats a via anywhere on a trace, and stands it on that surface', () => {
    const seat = seatVia(5, 0.4, 0, {
      traces: [{ id: 't', x0: 0, y0: 0, z0: 2, x1: 10, y1: 0, z1: 2 }],
      bodies: [],
    })
    expect(seat).toEqual({ x: 5, y: 0, z: 2 })
  })

  it('writes the part file when a via is between the trace and the part', () => {
    const project = compileProject({
      bodies: [body(0, 0, 0, 20, 12, 3)],
      groups: [],
      parts: [sequin],
      traces: [{ id: 't', x0: 0, y0: 0, z0: 0.2, x1: 10, y1: 0, z1: 0.2 }],
      vias: [{ id: 'v', x: 4, y: 4, z: 3 }],
    })
    expect(project.ok).toBe(true)
    if (!project.ok) return
    const pcb = project.project.spec.parts.find((part) => part.type === 'pcb')
    expect(pcb && 'mesh' in pcb && (project.project.files[pcb.mesh]?.byteLength ?? 0)).toBeGreaterThan(80)
  })

  it('undoes a housing', () => {
    builderStore.getState().clear()
    builderStore.getState().makeHousing()
    expect(builderStore.getState().bodies[0]?.x1).toBe(20)
    builderStore.getState().undo()
    expect(builderStore.getState().bodies).toHaveLength(0)
    builderStore.getState().clear()
  })
})
