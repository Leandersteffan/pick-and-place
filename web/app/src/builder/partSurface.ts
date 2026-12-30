// Where a part has material, read from its own mesh. A trace is laid from
// above, so what decides its turn is not the height of the part but whether
// the part is above or below the trace at the places where the two overlap.
import { readStl } from '../io/stl'
import type { Vec3 } from '../model/spec'
import { LIBRARY } from './library'
import { cachedLibraryMesh } from './libraryMeshes'

/** The part of a Placement that is needed here. */
export interface PlacedMesh {
  libraryId: string
  x: number
  y: number
  z: number
}

export type Span = [bottom: number, top: number]

/** How a contact can be reached: from above, only from below, or not at all because the part is on both sides. */
export type ContactSide = 'top' | 'under' | 'covered'

const soups = new WeakMap<Uint8Array, Float32Array>()

/** Triangle corners of an STL, read once per file. */
export function soupOf(bytes: Uint8Array): Float32Array {
  const known = soups.get(bytes)
  if (known) return known
  const { positions } = readStl(bytes)
  soups.set(bytes, positions)
  return positions
}

/** The built-in parts have their contacts on top and their own Subtract solids, so they never need this. */
export function isBuiltIn(libraryId: string): boolean {
  return LIBRARY.some((part) => part.id === libraryId)
}

/** Triangles whose outline in X and Y meets this box, so a long trace does not test the whole mesh at every point. */
function trianglesOver(soup: Float32Array, x0: number, y0: number, x1: number, y1: number): number[] {
  const out: number[] = []
  for (let i = 0; i + 8 < soup.length; i += 9) {
    if (Math.max(soup[i], soup[i + 3], soup[i + 6]) < x0 || Math.min(soup[i], soup[i + 3], soup[i + 6]) > x1) continue
    if (Math.max(soup[i + 1], soup[i + 4], soup[i + 7]) < y0 || Math.min(soup[i + 1], soup[i + 4], soup[i + 7]) > y1) continue
    out.push(i)
  }
  return out
}

// Off the round numbers, so a point does not land exactly on the edge between two triangles.
const NUDGE_X = 0.00137
const NUDGE_Y = 0.00211

function spansAt(soup: Float32Array, triangles: readonly number[], px: number, py: number): Span[] {
  const x = px + NUDGE_X
  const y = py + NUDGE_Y
  const heights: number[] = []
  for (const i of triangles) {
    const ax = soup[i], ay = soup[i + 1], bx = soup[i + 3], by = soup[i + 4], cx = soup[i + 6], cy = soup[i + 7]
    const area = (bx - ax) * (cy - ay) - (cx - ax) * (by - ay)
    if (Math.abs(area) < 1e-12) continue
    const u = ((bx - x) * (cy - y) - (cx - x) * (by - y)) / area
    const v = ((cx - x) * (ay - y) - (ax - x) * (cy - y)) / area
    const w = 1 - u - v
    if (u < 0 || v < 0 || w < 0) continue
    heights.push(u * soup[i + 2] + v * soup[i + 5] + w * soup[i + 8])
  }
  heights.sort((a, b) => a - b)
  // An odd count means the mesh is open here. The outermost pair is still material.
  if (heights.length % 2 === 1) return heights.length < 3 ? [] : [[heights[0], heights[heights.length - 1]]]
  const spans: Span[] = []
  for (let i = 0; i + 1 < heights.length; i += 2) {
    if (heights[i + 1] - heights[i] > 1e-4) spans.push([heights[i], heights[i + 1]])
  }
  return spans
}

/** The heights a vertical line through this point has material between, in the mesh's own frame. */
export function columnAt(soup: Float32Array, x: number, y: number): Span[] {
  return spansAt(soup, trianglesOver(soup, x, y, x + 2 * NUDGE_X, y + 2 * NUDGE_Y), x, y)
}

const SIDE_TOL = 0.1

/** Which side of the part this contact is on, in the mesh's own frame. */
export function contactSideIn(soup: Float32Array, contact: Vec3): ContactSide {
  // A contact can sit in the hole of a pad or right on an edge. Then the material around it answers.
  for (const [dx, dy] of [[0, 0], [0.3, 0], [-0.3, 0], [0, 0.3], [0, -0.3]]) {
    const spans = columnAt(soup, contact.x + dx, contact.y + dy)
    const above = spans.some(([, top]) => top > contact.z + SIDE_TOL)
    const below = spans.some(([bottom]) => bottom < contact.z - SIDE_TOL)
    if (!above && !below) continue
    return above ? (below ? 'covered' : 'under') : 'top'
  }
  return 'top'
}

const sides = new WeakMap<Uint8Array, Map<string, ContactSide>>()

/** Which side of a library part this contact is on. The contact is in the part's own frame. */
export function contactSide(libraryId: string, contact: Vec3): ContactSide {
  if (isBuiltIn(libraryId)) return 'top'
  const bytes = cachedLibraryMesh(libraryId)
  if (!bytes) return 'top'
  let known = sides.get(bytes)
  if (!known) sides.set(bytes, (known = new Map()))
  const key = `${contact.x},${contact.y},${contact.z}`
  const hit = known.get(key)
  if (hit) return hit
  const side = contactSideIn(soupOf(bytes), contact)
  known.set(key, side)
  return side
}

/** A straight strip or a disc seen from above, with the heights it fills. */
export interface Footprint {
  x0: number
  y0: number
  x1: number
  y1: number
  bottom: number
  top: number
}

export interface Overlap {
  /** Sample points where the part is below, so it has to be in first. */
  below: number
  /** Sample points where the part is above, so the trace or via has to be in first. */
  above: number
  /** True when the part fills the same place. */
  inside: boolean
}

const STEP = 0.4
const TOUCH = 0.11

/** How this part and this footprint lie on each other. Null when they do not overlap, or while the mesh is not loaded. */
export function overlapWith(part: PlacedMesh, print: Footprint): Overlap | null {
  const bytes = cachedLibraryMesh(part.libraryId)
  if (!bytes) return null
  const soup = soupOf(bytes)
  const x0 = print.x0 - part.x
  const x1 = print.x1 - part.x
  const y0 = print.y0 - part.y
  const y1 = print.y1 - part.y
  const near = trianglesOver(soup, x0, y0, x1, y1)
  if (near.length === 0) return null
  const bottom = print.bottom - part.z
  const top = print.top - part.z
  const nx = Math.max(2, Math.ceil((x1 - x0) / STEP))
  const ny = Math.max(2, Math.ceil((y1 - y0) / STEP))
  let below = 0
  let above = 0
  let inside = 0
  for (let i = 0; i < nx; i++) {
    for (let j = 0; j < ny; j++) {
      const spans = spansAt(soup, near, x0 + ((i + 0.5) / nx) * (x1 - x0), y0 + ((j + 0.5) / ny) * (y1 - y0))
      if (spans.length === 0) continue
      if (spans.some(([, b]) => b <= bottom + TOUCH)) below++
      if (spans.some(([a]) => a >= top - TOUCH)) above++
      if (spans.some(([a, b]) => a < top - TOUCH && b > bottom + TOUCH)) inside++
    }
  }
  return { below, above, inside: inside > 1 }
}

/** How far a trace end can run on before this part is in the way, up to `most`. */
export function freeRun(parts: readonly PlacedMesh[], x: number, y: number, ux: number, uy: number, bottom: number, top: number, half: number, most: number): number {
  let free = most
  for (const part of parts) {
    if (isBuiltIn(part.libraryId)) continue
    const bytes = cachedLibraryMesh(part.libraryId)
    if (!bytes) continue
    const soup = soupOf(bytes)
    const filled = (run: number) =>
      [-half * 0.9, 0, half * 0.9].some((side) =>
        columnAt(soup, x + ux * run - uy * side - part.x, y + uy * run + ux * side - part.y).some(
          ([a, b]) => a + part.z < top - TOUCH && b + part.z > bottom + TOUCH,
        ),
      )
    if (filled(0)) continue
    for (let run = 0.05; run <= free; run += 0.05) {
      if (!filled(run)) continue
      free = Math.max(0, run - 0.15)
      break
    }
  }
  return free
}

