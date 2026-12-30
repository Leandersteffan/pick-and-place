// The design the builder edits, and the Spec v1 records it compiles to.
// Trace numbers follow plugin/spec_build.py: width 2.8, height 0.2, pause
// round(Z / 0.2) + 1, ends extended by width / 2 + 0.15, a contact within
// 0.5 mm lifts the trace, and a contact under the trace becomes a type-3 tamp.
import { roundHalfEven, TRACE_HEIGHT, TRACE_SIDE_OFFSET, TRACE_WIDTH } from '../editor/commands'
import type { ComponentPart, PlugPart, Spec, TracePart, Vec3 } from '../model/spec'
import { libraryPart } from './library'
import { contactSide, freeRun, isBuiltIn, overlapWith, type Footprint } from './partSurface'

/** Grasshopper plugRadius panel and plugHeight slider. The click is the top. */
export const VIA_RADIUS = 0.95
export const VIA_HEIGHT = 2.8
/** The loft Grasshopper draws: a little wider than the placed plug, tighter at the top. */
export const VIA_TOP_RADIUS = VIA_RADIUS + 0.35
export const VIA_BOTTOM_RADIUS = VIA_RADIUS + 0.5
export const SNAP_MM = 3
export const ANGLE_LIMIT = 0.01
export const STOCK_HOUSING = { x0: 0, y0: 0, z0: 0, x1: 20, y1: 12, z1: 3 }

/** A drawn box, before it is given an id and a radius. The base sits on Z = 0. */
export interface Housing {
  x0: number
  y0: number
  z0: number
  x1: number
  y1: number
  z1: number
}

/** A box body with a corner radius in millimetres. Radius 0 is a sharp box. */
export interface Body extends Housing {
  id: string
  radius: number
}

/** A binding of bodies on one screen. Moving one member moves them all. */
export interface Group {
  id: string
  members: string[]
}

export interface Placement {
  id: string
  /** A built-in LibraryId, or a saved module's name. */
  libraryId: string
  /** World position of the part origin: the settled centre, and the height its bottom is lifted by. */
  x: number
  y: number
  z: number
  /** Printed as housing. Missing means a placed part, cut out and picked up. */
  housing?: boolean
}

export interface TraceEnds {
  id: string
  x0: number
  y0: number
  z0: number
  x1: number
  y1: number
  z1: number
}

export interface Via {
  id: string
  x: number
  y: number
  /** The surface the plug is attached to. */
  z: number
  /** False hangs the plug below that surface. Missing means it stands on it. */
  up?: boolean
}

export interface Design {
  bodies: Body[]
  groups: Group[]
  parts: Placement[]
  traces: TraceEnds[]
  vias: Via[]
  /** Written into spec.printer. Missing means the Snapmaker U1. */
  printer?: string
}

/** The printers the pipeline already knows. The first one is the default. */
export const PRINTERS: readonly { id: string; label: string }[] = [
  { id: 'snapmaker u1', label: 'Snapmaker U1' },
  { id: 'prusa xl', label: 'Prusa XL' },
  { id: 'prusa mini', label: 'Prusa Mini' },
]

export interface Bounds {
  minX: number
  minY: number
  minZ: number
  maxX: number
  maxY: number
  maxZ: number
}

export function bodySize(body: Housing): Vec3 {
  return {
    x: Math.abs(body.x1 - body.x0),
    y: Math.abs(body.y1 - body.y0),
    z: Math.abs(body.z1 - body.z0),
  }
}

/** A corner radius cannot pass half the shorter base side. */
export function maxRadius(body: Housing): number {
  const size = bodySize(body)
  return Math.min(size.x, size.y) / 2
}

export function clampRadius(body: Housing, radius: number): number {
  if (!Number.isFinite(radius) || radius <= 0) return 0
  return Math.min(radius, maxRadius(body))
}

/** The box of every body together, or null when there are none. */
export function bodiesBounds(bodies: readonly Housing[]): Bounds | null {
  if (bodies.length === 0) return null
  let minX = Infinity
  let minY = Infinity
  let minZ = Infinity
  let maxX = -Infinity
  let maxY = -Infinity
  let maxZ = -Infinity
  for (const b of bodies) {
    minX = Math.min(minX, b.x0, b.x1)
    minY = Math.min(minY, b.y0, b.y1)
    minZ = Math.min(minZ, b.z0, b.z1)
    maxX = Math.max(maxX, b.x0, b.x1)
    maxY = Math.max(maxY, b.y0, b.y1)
    maxZ = Math.max(maxZ, b.z0, b.z1)
  }
  return { minX, minY, minZ, maxX, maxY, maxZ }
}

export function bodiesCenter(bodies: readonly Housing[]): { x: number; y: number } {
  const b = bodiesBounds(bodies)
  if (!b) return { x: 0, y: 0 }
  return { x: (b.minX + b.maxX) / 2, y: (b.minY + b.maxY) / 2 }
}

/** True when this part is printed as housing instead of being picked up. */
export function isHousing(part: Placement): boolean {
  return part.housing === true
}

/** Where a new part lands: the middle of the boxes and of any part marked as housing. */
export function placementCenter(design: { bodies: readonly Housing[]; parts: readonly Placement[] }): { x: number; y: number } {
  const boxes: Housing[] = [...design.bodies]
  for (const part of design.parts) {
    if (!isHousing(part)) continue
    const [x0, y0, z0, x1, y1, z1] = partBox(part)
    boxes.push({ x0, y0, z0, x1, y1, z1 })
  }
  return bodiesCenter(boxes)
}

let bodySeq = 0
export function nextBodyId(): string {
  bodySeq += 1
  return `body-${bodySeq}`
}

/** New body ids start above this number, for a drawing that came back after a reload. */
export function skipBodyIds(highest: number): void {
  bodySeq = Math.max(bodySeq, highest)
}

/** Grows a drawn box into a sharp body with a fresh id. */
export function bodyFromHousing(housing: Housing, id = nextBodyId()): Body {
  return { id, x0: housing.x0, y0: housing.y0, z0: housing.z0, x1: housing.x1, y1: housing.y1, z1: housing.z1, radius: 0 }
}

/** Every body id bound to the given ones through the groups. */
export function groupMates(ids: readonly string[], groups: readonly Group[]): Set<string> {
  const out = new Set(ids)
  let changed = true
  while (changed) {
    changed = false
    for (const group of groups) {
      if (!group.members.some((member) => out.has(member))) continue
      for (const member of group.members) {
        if (!out.has(member)) {
          out.add(member)
          changed = true
        }
      }
    }
  }
  return out
}

/** Moves the chosen bodies by a delta, leaving the rest alone. */
export function moveBodies(bodies: readonly Body[], chosen: ReadonlySet<string>, dx: number, dy: number, dz: number): Body[] {
  return bodies.map((body) =>
    chosen.has(body.id)
      ? { ...body, x0: body.x0 + dx, x1: body.x1 + dx, y0: body.y0 + dy, y1: body.y1 + dy, z0: body.z0 + dz, z1: body.z1 + dz }
      : body,
  )
}

/** Puts the minimum corner on one axis, keeping the body's size. */
export function setBodyCorner(body: Body, axis: 'x' | 'y' | 'z', value: number): Body {
  if (!Number.isFinite(value)) return body
  const size = bodySize(body)
  if (axis === 'x') return { ...body, x0: value, x1: value + size.x }
  if (axis === 'y') return { ...body, y0: value, y1: value + size.y }
  return { ...body, z0: value, z1: value + size.z }
}

/** Sets a body's size on one axis, keeping the minimum corner, growing toward the maximum. */
export function setBodySize(body: Body, axis: 'x' | 'y' | 'z', value: number): Body {
  if (!Number.isFinite(value) || value <= 0) return body
  if (axis === 'x') return { ...body, x1: body.x0 + value }
  if (axis === 'y') return { ...body, y1: body.y0 + value }
  return { ...body, z1: body.z0 + value }
}

export function setBodyRadius(body: Body, value: number): Body {
  return { ...body, radius: clampRadius(body, value) }
}

export const LAYER_MM = 0.2

/** Rounds a height to whole 0.2 mm layers, never below one layer. */
export function snapHeight(height: number): number {
  if (!Number.isFinite(height)) return LAYER_MM
  const layers = Math.max(1, Math.round(height / LAYER_MM))
  return Math.round(layers * LAYER_MM * 1000) / 1000
}

/** The base corners must differ in both X and Y, so the box has an area. */
export function cornersError(ax: number, ay: number, bx: number, by: number): string | null {
  if (![ax, ay, bx, by].every(Number.isFinite)) return 'The housing corners have to be numbers.'
  if (Math.abs(bx - ax) < 0.5 || Math.abs(by - ay) < 0.5) return 'The housing base needs at least 0.5 mm in X and in Y.'
  return null
}

/** Rhino's box: two base corners, then a height. The base sits on Z = 0. */
export function housingFromCorners(
  ax: number,
  ay: number,
  bx: number,
  by: number,
  height: number,
): Housing | string {
  const bad = cornersError(ax, ay, bx, by)
  if (bad) return bad
  if (!Number.isFinite(height) || height < LAYER_MM) return `The housing has to be at least ${LAYER_MM} mm tall.`
  return { x0: Math.min(ax, bx), y0: Math.min(ay, by), z0: 0, x1: Math.max(ax, bx), y1: Math.max(ay, by), z1: height }
}

export function partBox(part: Placement): [number, number, number, number, number, number] {
  const lib = libraryPart(part.libraryId)
  if (!lib) return [part.x, part.y, part.z, part.x, part.y, part.z]
  const [x0, y0, z0, x1, y1, z1] = lib.box
  return [x0 + part.x, y0 + part.y, z0 + part.z, x1 + part.x, y1 + part.y, z1 + part.z]
}

/** A contact in the drawing. `side` is only there when it cannot be reached from above. */
export interface Contact extends Vec3 {
  side?: 'under' | 'covered'
}

export function partContacts(part: Placement): Contact[] {
  const lib = libraryPart(part.libraryId)
  if (!lib) return []
  return lib.contacts.map(([x, y, z]) => {
    const contact: Contact = { x: x + part.x, y: y + part.y, z: z + part.z }
    const side = isHousing(part) ? 'top' : contactSide(part.libraryId, { x, y, z })
    if (side !== 'top') contact.side = side
    return contact
  })
}

export function designContacts(design: Design): Contact[] {
  return design.parts.flatMap(partContacts)
}

/** Closest contact within `radius` millimetres in XY, or null. */
export function nearestContact(x: number, y: number, contacts: readonly Vec3[], radius = SNAP_MM): Vec3 | null {
  let best: Vec3 | null = null
  let bestD = radius
  for (const contact of contacts) {
    const d = Math.hypot(contact.x - x, contact.y - y)
    if (d <= bestD) {
      best = contact
      bestD = d
    }
  }
  return best
}

/** Square the line off `start`. The longer axis of the pointer wins. */
export function orthoPoint(start: { x: number; y: number }, pointer: { x: number; y: number }): { x: number; y: number } {
  const dx = pointer.x - start.x
  const dy = pointer.y - start.y
  if (Math.abs(dx) >= Math.abs(dy)) return { x: pointer.x, y: start.y }
  return { x: start.x, y: pointer.y }
}

/** Top of the plug. Standing on the surface puts the top one height above it. */
export function viaTop(via: Via): number {
  return via.up === false ? via.z : via.z + VIA_HEIGHT
}

export function viaBottom(via: Via): number {
  return viaTop(via) - VIA_HEIGHT
}

/** A via is a plug. place.z is the top, which is what the pipeline puts down. */
export function viaRecord(via: Via): PlugPart {
  const top = viaTop(via)
  return {
    type: 'plug',
    radius: VIA_RADIUS,
    height: VIA_HEIGHT,
    place: { x: via.x, y: via.y, z: top },
    pause_layer: pauseLayerOf(top),
  }
}

/** Closest point on a trace centreline, or null when none is within maxDist. Z is the trace top. */
export function nearestTracePoint(x: number, y: number, traces: readonly TraceEnds[], maxDist: number): { x: number; y: number; z: number } | null {
  let best: { x: number; y: number; z: number } | null = null
  let bestD = maxDist
  for (const trace of traces) {
    const dx = trace.x1 - trace.x0
    const dy = trace.y1 - trace.y0
    const span = dx * dx + dy * dy
    if (span < 1e-12) continue
    const t = Math.min(1, Math.max(0, ((x - trace.x0) * dx + (y - trace.y0) * dy) / span))
    const px = trace.x0 + t * dx
    const py = trace.y0 + t * dy
    const distance = Math.hypot(x - px, y - py)
    if (distance > bestD) continue
    bestD = distance
    best = { x: px, y: py, z: Math.max(trace.z0, trace.z1) }
  }
  return best
}

/**
 * Where a new via attaches. A click near a trace sits on that trace, anywhere
 * along it. A click on a drawn box sits on the box top. On an imported housing
 * the scene passes the point of the surface that was clicked. Otherwise it sits
 * at the click height. The plug then stands on that surface.
 */
export function seatVia(x: number, y: number, z: number, design: { traces: readonly TraceEnds[]; bodies: readonly Body[]; parts?: readonly Placement[] }): { x: number; y: number; z: number } {
  const onTrace = nearestTracePoint(x, y, design.traces, Math.max(SNAP_MM, TRACE_WIDTH / 2))
  if (onTrace) return onTrace
  let surface = z
  for (const body of design.bodies) {
    const x0 = Math.min(body.x0, body.x1)
    const x1 = Math.max(body.x0, body.x1)
    const y0 = Math.min(body.y0, body.y1)
    const y1 = Math.max(body.y0, body.y1)
    if (x < x0 || x > x1 || y < y0 || y > y1) continue
    surface = Math.max(surface, Math.max(body.z0, body.z1))
  }
  return { x, y, z: surface }
}

export function pauseLayerOf(height: number): number {
  const layer = Math.trunc(roundHalfEven(height / 0.2)) + 1
  return layer < 1 ? 1 : layer
}

function unit(x0: number, y0: number, x1: number, y1: number): { ux: number; uy: number; length: number } | null {
  const dx = x1 - x0
  const dy = y1 - y0
  const length = Math.hypot(dx, dy)
  if (length < 1e-9) return null
  return { ux: dx / length, uy: dy / length, length }
}

function segmentGap(px: number, py: number, ax: number, ay: number, bx: number, by: number): number | null {
  const abx = bx - ax
  const aby = by - ay
  const span = abx * abx + aby * aby
  if (span < 1e-12) return null
  const t = ((px - ax) * abx + (py - ay) * aby) / span
  if (t < -0.01 || t > 1.01) return null
  return Math.hypot(px - (ax + t * abx), py - (ay + t * aby))
}

const JOIN_MM = 0.5

function endMeetsTrace(x: number, y: number, ends: TraceEnds, siblings: readonly TraceEnds[]): boolean {
  return siblings.some(
    (other) =>
      other.id !== ends.id &&
      (Math.hypot(other.x0 - x, other.y0 - y) <= JOIN_MM || Math.hypot(other.x1 - x, other.y1 - y) <= JOIN_MM),
  )
}

/** One trace record, or an error. `ends` is the clicked line, before the extension. An end that meets another trace extends by half the width, to the outer edge of that trace, and not past it. */
export function traceRecord(
  ends: TraceEnds,
  contacts: readonly Contact[],
  siblings: readonly TraceEnds[] = [],
  parts: readonly Placement[] = [],
): { ok: true; part: TracePart } | { ok: false; error: string } {
  const direction = unit(ends.x0, ends.y0, ends.x1, ends.y1)
  if (!direction) return { ok: false, error: 'A trace is too short.' }
  const { ux, uy, length } = direction
  const horizontal = Math.abs(uy) < ANGLE_LIMIT
  const vertical = Math.abs(ux) < ANGLE_LIMIT
  if (!horizontal && !vertical) return { ok: false, error: 'A trace is not horizontal or vertical.' }
  if (length < 0.5) return { ok: false, error: 'A trace is too short.' }
  let z = ends.z0 >= ends.z1 ? ends.z0 : ends.z1
  for (const contact of contacts) {
    if (Math.hypot(contact.x - ends.x0, contact.y - ends.y0) <= 0.5 || Math.hypot(contact.x - ends.x1, contact.y - ends.y1) <= 0.5) {
      // A contact that faces down rests on the trace, so there the top of the trace is the contact.
      const raised = contact.side === 'under' ? contact.z : contact.z + TRACE_HEIGHT
      if (raised > z) z = raised
    }
  }
  const extension = TRACE_WIDTH / 2 + TRACE_SIDE_OFFSET
  const meet0 = endMeetsTrace(ends.x0, ends.y0, ends, siblings)
  const meet1 = endMeetsTrace(ends.x1, ends.y1, ends, siblings)
  // Half the width lands on the other trace's outer edge. The extra 0.15 is only for a free end.
  const joined = TRACE_WIDTH / 2
  // Beside a contact on a lower face, the higher part of the same part can stand in the way of a free end.
  const solid = parts.filter((part) => !isHousing(part))
  const free = (x: number, y: number, dx: number, dy: number) =>
    solid.length === 0 ? extension : freeRun(solid, x, y, dx, dy, z - TRACE_HEIGHT, z, TRACE_WIDTH / 2, extension)
  const ext0 = meet0 ? joined : free(ends.x0, ends.y0, -ux, -uy)
  const ext1 = meet1 ? joined : free(ends.x1, ends.y1, ux, uy)
  const fromX = ends.x0 - ux * ext0
  const fromY = ends.y0 - uy * ext0
  const toX = ends.x1 + ux * ext1
  const toY = ends.y1 + uy * ext1
  const tamps: TracePart['tamps'] = []
  if (length >= TRACE_WIDTH) {
    if (!meet0) tamps.push({ x: ends.x0, y: ends.y0, z, type: 0 })
    if (!meet1) tamps.push({ x: ends.x1, y: ends.y1, z, type: 0 })
  }
  const top = z
  const bottom = z - TRACE_HEIGHT - 0.01
  for (const contact of contacts) {
    if (contact.side || contact.z > top || contact.z < bottom) continue
    const gap = segmentGap(contact.x, contact.y, fromX, fromY, toX, toY)
    if (gap === null || gap >= TRACE_WIDTH / 2 + 0.001) continue
    tamps.push({ x: contact.x, y: contact.y, z, type: 3 })
  }
  const contactsOnly = tamps.filter((item) => item.type !== 0)
  const kept = tamps.filter(
    (item) => item.type !== 0 || !contactsOnly.some((other) => Math.hypot(item.x - other.x, item.y - other.y) <= 3),
  )
  const part: TracePart = {
    type: 'trace_cloth',
    place: { x: (fromX + toX) / 2, y: (fromY + toY) / 2, z },
    pause_layer: pauseLayerOf(z),
    length: Math.hypot(toX - fromX, toY - fromY),
    width: TRACE_WIDTH,
    height: TRACE_HEIGHT,
    horizontal,
    line_from: { x: fromX, y: fromY, z },
    line_to: { x: toX, y: toY, z },
  }
  if (kept.length > 0) part.tamps = kept
  return { ok: true, part }
}

/** Something laid in the housing, and the moment it goes in. */
export interface Turn {
  layer: number
  /** It shares its layer with a part that has to be in first, so it stands behind that part in the spec. */
  last: boolean
  /** Said when it may not lie flat. */
  note?: string
}

/**
 * When a trace or a via goes in. Everything comes from above, so where a part
 * is below it, that part has to be in first, and it waits for the layer of the
 * part. Where the part is above it, it has to be in before the part. This is
 * read from the shape of the part at the places where the two overlap, not from
 * the height of the part. The built-in parts have their contacts on top, so the
 * height alone is right for them.
 */
export function turnOf(print: Footprint, parts: readonly Placement[], what: 'trace' | 'via'): Turn | { error: string } {
  const natural = pauseLayerOf(print.top)
  let layer = natural
  let note: string | undefined
  const below: Placement[] = []
  const above: Placement[] = []
  for (const part of parts) {
    if (isHousing(part) || isBuiltIn(part.libraryId)) continue
    const overlap = overlapWith(part, print)
    if (!overlap) continue
    const touched = partContacts(part).filter(
      (contact) =>
        contact.x >= print.x0 && contact.x <= print.x1 && contact.y >= print.y0 && contact.y <= print.y1 &&
        contact.z >= print.bottom - 0.12 && contact.z <= print.top + 0.12,
    )
    if (touched.some((contact) => contact.side === 'covered')) {
      return { error: `This ${what} is on a contact of ${part.libraryId} that has the part below it and above it, so it cannot get there from above.` }
    }
    const under = touched.some((contact) => contact.side === 'under')
    const open = touched.some((contact) => !contact.side)
    if (under && open) return { error: `This ${what} touches ${part.libraryId} from below and from above, so it can go in neither before nor after that part. Use two.` }
    if (under && print.top < LAYER_MM - 1e-6) {
      return { error: `The contact of ${part.libraryId} faces down at Z ${round2(print.top)}, so there is no room for a ${what} under it. Select the part and press Page Up.` }
    }
    if (overlap.inside || (overlap.below > 0 && overlap.above > 0)) note = `It meets a higher part of ${part.libraryId}, so it may not lie flat there.`
    if (open || (!under && overlap.below > overlap.above)) below.push(part)
    else if (under || overlap.above > 0) above.push(part)
  }
  for (const part of below) layer = Math.max(layer, pauseLayerOf(partBox(part)[5]))
  const last = below.some((part) => pauseLayerOf(partBox(part)[5]) === layer)
  for (const part of above) {
    const own = pauseLayerOf(partBox(part)[5])
    if (own > layer || (own === layer && !last)) continue
    return { error: `This ${what} has to wait for ${below[0].libraryId} and still go in before ${part.libraryId}. Move one of the two parts in Z.` }
  }
  return note ? { layer, last, note } : { layer, last }
}

/** The height the housing is printed to when something goes in at this layer. */
export function printedTop(layer: number): number {
  return Math.round((layer - 1) * LAYER_MM * 1000) / 1000
}

/** One trace as it is sliced: its record, with the layer it goes in at. */
export function placedTrace(ends: TraceEnds, design: Design): { ok: true; part: TracePart; turn: Turn } | { ok: false; error: string } {
  const built = traceRecord(ends, designContacts(design), design.traces, design.parts)
  if (!built.ok) return built
  const { line_from: a, line_to: b, place, width, height, horizontal } = built.part
  const half = width / 2
  const turn = turnOf(
    {
      x0: Math.min(a.x, b.x) - (horizontal ? 0 : half),
      x1: Math.max(a.x, b.x) + (horizontal ? 0 : half),
      y0: Math.min(a.y, b.y) - (horizontal ? half : 0),
      y1: Math.max(a.y, b.y) + (horizontal ? half : 0),
      bottom: place.z - height,
      top: place.z,
    },
    design.parts,
    'trace',
  )
  if ('error' in turn) return { ok: false, error: turn.error }
  const part = built.part
  if (turn.layer > part.pause_layer) {
    part.pause_layer = turn.layer
    const surface = printedTop(turn.layer)
    // The pipeline lifts 2 mm after the last tamp. Deep in an opening that would still be below
    // the housing, so a last touch at the surface brings the nozzle out before it travels.
    if (surface - place.z > 1) part.tamps = [...(part.tamps ?? []), { x: place.x, y: place.y, z: Math.round((surface + 0.6) * 1000) / 1000, type: 0 }]
  }
  return { ok: true, part, turn }
}

/** One via as it is sliced: its record, with the layer it goes in at. */
export function placedVia(via: Via, design: Design): { ok: true; part: PlugPart; turn: Turn } | { ok: false; error: string } {
  const part = viaRecord(via)
  const half = VIA_RADIUS
  const turn = turnOf({ x0: via.x - half, x1: via.x + half, y0: via.y - half, y1: via.y + half, bottom: viaBottom(via), top: viaTop(via) }, design.parts, 'via')
  if ('error' in turn) return { ok: false, error: turn.error }
  part.pause_layer = turn.layer
  return { ok: true, part, turn }
}

function inside(point: Vec3, box: [number, number, number, number, number, number], margin: number): boolean {
  const [minX, minY, minZ, maxX, maxY, maxZ] = box
  return (
    minX - margin <= point.x && point.x <= maxX + margin &&
    minY - margin <= point.y && point.y <= maxY + margin &&
    minZ - margin <= point.z && point.z <= maxZ + margin
  )
}

export function componentRecord(part: Placement, mesh: string): ComponentPart | null {
  const lib = libraryPart(part.libraryId)
  if (!lib) return null
  const box = partBox(part)
  const [minX, minY, minZ, maxX, maxY, maxZ] = box
  const sizeX = maxX - minX
  const sizeY = maxY - minY
  const sizeZ = maxZ - minZ
  if (sizeX <= 0 || sizeY <= 0) return null
  const record: ComponentPart = {
    type: lib.kind,
    place: { x: (minX + maxX) / 2, y: (minY + maxY) / 2, z: maxZ },
    pause_layer: pauseLayerOf(maxZ),
    size: { x: sizeX, y: sizeY, z: sizeZ },
    bbox_center: { x: (minX + maxX) / 2, y: (minY + maxY) / 2, z: (minZ + maxZ) / 2 },
    bbox_min: { x: minX, y: minY, z: minZ },
    tray_offset: 2,
    mesh,
  }
  const contacts = partContacts(part).filter((point) => inside(point, box, 0.5))
  // The nozzle pushes filament into a contact from above. It cannot do that where the part is above it.
  const holes = contacts.filter((point) => !point.side)
  if (contacts.length > 0 && holes.length === 0) record.type = 'print'
  if (holes.length > 0) {
    record.prinjection = holes.map((hole) => {
      const step = maxZ - hole.z
      if (isBuiltIn(part.libraryId) || step <= LAYER_MM) return hole
      // On a lower face the nozzle has to be above the higher part before it moves sideways.
      return { ...hole, overrides: { prinjection_swipe_z_offset: Math.round((step + 0.4) * 1000) / 1000, prinjection_hover_z_offset: Math.max(5, Math.round((step + 2) * 1000) / 1000) } }
    })
  }
  return record
}

export function compileSpec(design: Design): { ok: true; spec: Spec } | { ok: false; error: string } {
  if (design.bodies.length === 0 && !design.parts.some(isHousing)) return { ok: false, error: 'Make a housing first.' }
  const parts: Spec['parts'] = []
  const afterParts: Spec['parts'] = []
  for (const trace of design.traces) {
    const built = placedTrace(trace, design)
    if (!built.ok) return built
    ;(built.turn.last ? afterParts : parts).push(built.part)
  }
  for (const via of design.vias) {
    const built = placedVia(via, design)
    if (!built.ok) return built
    ;(built.turn.last ? afterParts : parts).push(built.part)
  }
  for (const placement of design.parts) {
    if (isHousing(placement)) continue
    const record = componentRecord(placement, 'part-0.stl')
    if (!record) return { ok: false, error: `${placement.libraryId} has no area.` }
    parts.push(record)
  }
  parts.push(...afterParts)
  parts.forEach((part, index) => {
    if (part.type === 'pcb' || part.type === 'print') part.mesh = `part-${index}.stl`
  })
  return {
    ok: true,
    spec: {
      version: 1,
      printer: design.printer && design.printer.trim() ? design.printer.trim() : 'snapmaker u1',
      use_trace_braid: false,
      housing: 'housing.stl',
      tray: 'generated',
      tray_spacing: 3,
      tray_origin: { x: 0, y: 0, z: 0 },
      parts,
    },
  }
}

export interface GridDot {
  x: number
  y: number
  z: number
}

/** Dots over the model, matching the Rhino window's grid. An error string when the spacing is unusable. */
export function gridDots(
  bounds: { minX: number; minY: number; maxX: number; maxY: number } | null,
  spacing: number,
  height: number,
): GridDot[] | string {
  if (!Number.isFinite(spacing) || spacing < 0.2) return 'Grid spacing has to be at least 0.2 mm.'
  if (!Number.isFinite(height)) return 'Grid height has to be a number.'
  let minX: number
  let minY: number
  let maxX: number
  let maxY: number
  if (!bounds || Math.hypot(bounds.maxX - bounds.minX, bounds.maxY - bounds.minY) < 1) {
    minX = -15
    minY = -15
    maxX = 15
    maxY = 15
  } else {
    minX = bounds.minX - spacing * 2
    minY = bounds.minY - spacing * 2
    maxX = bounds.maxX + spacing * 2
    maxY = bounds.maxY + spacing * 2
  }
  const startX = Math.floor(minX / spacing) * spacing
  const startY = Math.floor(minY / spacing) * spacing
  const endX = Math.ceil(maxX / spacing) * spacing
  const endY = Math.ceil(maxY / spacing) * spacing
  const countX = Math.round((endX - startX) / spacing) + 1
  const countY = Math.round((endY - startY) / spacing) + 1
  if (countX > 400 || countY > 400) return 'That spacing is too fine for this area. Use a larger spacing.'
  const dots: GridDot[] = []
  for (let ix = 0; ix < countX; ix++) {
    for (let iy = 0; iy < countY; iy++) {
      dots.push({ x: startX + ix * spacing, y: startY + iy * spacing, z: height })
    }
  }
  return dots
}

/**
 * The box the 10 mm gap is measured on: the bodies, the parts, and each trace
 * including its width and the extension past the clicked ends. A trace drawn
 * toward the tray makes this box stick out of the housing, and that edge is
 * the nearest point of the build.
 */
export function clearanceBounds(design: Design): { minX: number; minY: number; maxX: number; maxY: number } | null {
  const xs: number[] = []
  const ys: number[] = []
  const contacts = designContacts(design)
  for (const body of design.bodies) {
    xs.push(body.x0, body.x1)
    ys.push(body.y0, body.y1)
  }
  for (const part of design.parts) {
    const [x0, y0, , x1, y1] = partBox(part)
    xs.push(x0, x1)
    ys.push(y0, y1)
  }
  for (const trace of design.traces) {
    const built = traceRecord(trace, contacts, design.traces)
    if (!built.ok) {
      xs.push(trace.x0, trace.x1)
      ys.push(trace.y0, trace.y1)
      continue
    }
    const half = built.part.width / 2
    const x0 = Math.min(built.part.line_from.x, built.part.line_to.x)
    const x1 = Math.max(built.part.line_from.x, built.part.line_to.x)
    const y0 = Math.min(built.part.line_from.y, built.part.line_to.y)
    const y1 = Math.max(built.part.line_from.y, built.part.line_to.y)
    xs.push(built.part.horizontal ? x0 : x0 - half, built.part.horizontal ? x1 : x1 + half)
    ys.push(built.part.horizontal ? y0 - half : y0, built.part.horizontal ? y1 + half : y1)
  }
  for (const via of design.vias) {
    xs.push(via.x - VIA_BOTTOM_RADIUS, via.x + VIA_BOTTOM_RADIUS)
    ys.push(via.y - VIA_BOTTOM_RADIUS, via.y + VIA_BOTTOM_RADIUS)
  }
  if (xs.length === 0) return null
  return { minX: Math.min(...xs), minY: Math.min(...ys), maxX: Math.max(...xs), maxY: Math.max(...ys) }
}

/** Bounds of the bodies, the parts and the trace ends. Null when the design is empty. */
export function designBounds(design: Design): { minX: number; minY: number; maxX: number; maxY: number } | null {
  const xs: number[] = []
  const ys: number[] = []
  for (const body of design.bodies) {
    xs.push(body.x0, body.x1)
    ys.push(body.y0, body.y1)
  }
  for (const part of design.parts) {
    const [x0, y0, , x1, y1] = partBox(part)
    xs.push(x0, x1)
    ys.push(y0, y1)
  }
  for (const trace of design.traces) {
    xs.push(trace.x0, trace.x1)
    ys.push(trace.y0, trace.y1)
  }
  for (const via of design.vias) {
    xs.push(via.x - VIA_BOTTOM_RADIUS, via.x + VIA_BOTTOM_RADIUS)
    ys.push(via.y - VIA_BOTTOM_RADIUS, via.y + VIA_BOTTOM_RADIUS)
  }
  if (xs.length === 0) return null
  return { minX: Math.min(...xs), minY: Math.min(...ys), maxX: Math.max(...xs), maxY: Math.max(...ys) }
}

function round2(n: number): string {
  return n.toFixed(2)
}

/** Lines for the side readout. Positions are millimetres, and each contact is also given from the housing corner. */
export function describe(design: Design): string[] {
  const lines: string[] = []
  const bounds = bodiesBounds(design.bodies)
  const housingParts = design.parts.filter(isHousing)
  if (!bounds && housingParts.length === 0) {
    lines.push('No housing yet.')
  } else if (!bounds) {
    lines.push(`${housingParts.map((part) => part.libraryId).join(', ')} ${housingParts.length === 1 ? 'is' : 'are'} the housing.`)
  } else {
    lines.push(
      `${design.bodies.length} ${design.bodies.length === 1 ? 'body' : 'bodies'}, combined ${round2(bounds.maxX - bounds.minX)} x ${round2(bounds.maxY - bounds.minY)} x ${round2(bounds.maxZ - bounds.minZ)} mm`,
    )
    design.bodies.forEach((body, index) => {
      const size = bodySize(body)
      lines.push(
        `  body ${index + 1} min (${round2(body.x0)}, ${round2(body.y0)}, ${round2(body.z0)}) size ${round2(size.x)} x ${round2(size.y)} x ${round2(size.z)}${body.radius > 0 ? `, radius ${round2(body.radius)}` : ''}`,
      )
    })
  }
  const corner = bounds ? { x0: bounds.minX, y0: bounds.minY, z0: bounds.minZ } : { x0: 0, y0: 0, z0: 0 }
  design.parts.forEach((part, index) => {
    const box = partBox(part)
    const [x0, y0, z0, x1, y1, z1] = box
    lines.push('')
    lines.push(`${part.libraryId} ${index + 1}`)
    lines.push(`  size ${round2(x1 - x0)} x ${round2(y1 - y0)} x ${round2(z1 - z0)} mm`)
    lines.push(
      part.housing
        ? `  housing. Slice prints this mesh. Top Z ${round2(z1)}.`
        : `  bottom Z ${round2(z0)}, top Z ${round2(z1)}, pause layer ${pauseLayerOf(z1)}`,
    )
    lines.push(`  centre (${round2((x0 + x1) / 2)}, ${round2((y0 + y1) / 2)}, ${round2((z0 + z1) / 2)})`)
    partContacts(part).forEach((contact, n) => {
      lines.push(
        `  contact ${n + 1} (${round2(contact.x)}, ${round2(contact.y)}, ${round2(contact.z)})  dx ${round2(contact.x - corner.x0)} dy ${round2(contact.y - corner.y0)} from the corner`,
      )
    })
  })
  design.traces.forEach((trace, index) => {
    lines.push('')
    lines.push(`Trace ${index + 1} (${round2(trace.x0)}, ${round2(trace.y0)}) to (${round2(trace.x1)}, ${round2(trace.y1)})`)
    lines.push(`  drawn at Z ${round2(Math.max(trace.z0, trace.z1))}`)
    const built = placedTrace(trace, design)
    if (built.ok) {
      const lifted = built.part.place.z > Math.max(trace.z0, trace.z1) + 1e-6
      lines.push(
        `  printed top Z ${round2(built.part.place.z)}, pause layer ${built.part.pause_layer}${lifted ? ', lifted one layer above the contact it ends on' : ''}`,
      )
      if (built.turn.layer > pauseLayerOf(built.part.place.z)) lines.push('  it waits for the part below it, and the housing stays open above it until then')
      if (built.turn.note) lines.push(`  ${built.turn.note}`)
    } else {
      lines.push(`  ${built.error}`)
    }
  })
  design.vias.forEach((via, index) => {
    const built = placedVia(via, design)
    const plug = built.ok ? built.part : viaRecord(via)
    lines.push(`Via ${index + 1} (${round2(via.x)}, ${round2(via.y)}, ${round2(via.z)})`)
    lines.push(
      `  plug radius ${VIA_RADIUS} mm, height ${VIA_HEIGHT} mm, ${via.up === false ? 'hanging below' : 'standing on'} the point, pause layer ${plug.pause_layer}`,
    )
    if (!built.ok) lines.push(`  ${built.error}`)
    else if (built.turn.note) lines.push(`  ${built.turn.note}`)
    if (viaBottom(via) < -1e-6) lines.push('  its bottom is below the bed. Move it up, or flip it so it stands on the point.')
  })
  return lines
}
