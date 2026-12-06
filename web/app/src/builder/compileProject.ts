// Turns the design into a Project the existing viewer can open.
// The housing is a box. Each part is its body from the component file, or its
// box when that mesh has not loaded. There is no gcode yet, so the viewer
// shows the model and not a toolpath.
import { readStl, writeBinaryStl } from '../io/stl'
import { deriveContactPoints } from '../model/contactPoints'
import type { Project } from '../model/project'
import type { Vec3 } from '../model/spec'
import { compileSpec, type Body, type Design } from './design'
import { cachedLibraryMesh } from './libraryMeshes'

function boxPositions(min: Vec3, max: Vec3): Float32Array {
  const v = [
    [min.x, min.y, min.z],
    [max.x, min.y, min.z],
    [max.x, max.y, min.z],
    [min.x, max.y, min.z],
    [min.x, min.y, max.z],
    [max.x, min.y, max.z],
    [max.x, max.y, max.z],
    [min.x, max.y, max.z],
  ]
  const faces = [
    [0, 2, 1, 0, 3, 2],
    [4, 5, 6, 4, 6, 7],
    [0, 1, 5, 0, 5, 4],
    [1, 2, 6, 1, 6, 5],
    [2, 3, 7, 2, 7, 6],
    [3, 0, 4, 3, 4, 7],
  ]
  const out: number[] = []
  for (const face of faces) {
    for (const index of face) out.push(v[index][0], v[index][1], v[index][2])
  }
  return Float32Array.from(out)
}

/** The housing mesh for the viewer: every body as a box, concatenated. Slice unions them properly on the server. */
function housingPositions(bodies: readonly Body[]): Float32Array {
  const parts = bodies.map((body) =>
    boxPositions(
      { x: Math.min(body.x0, body.x1), y: Math.min(body.y0, body.y1), z: Math.min(body.z0, body.z1) },
      { x: Math.max(body.x0, body.x1), y: Math.max(body.y0, body.y1), z: Math.max(body.z0, body.z1) },
    ),
  )
  const total = parts.reduce((sum, p) => sum + p.length, 0)
  const out = new Float32Array(total)
  let at = 0
  for (const p of parts) {
    out.set(p, at)
    at += p.length
  }
  return out
}

export function compileProject(design: Design): { ok: true; project: Project } | { ok: false; error: string } {
  const compiled = compileSpec(design)
  if (!compiled.ok) return compiled
  if (design.bodies.length === 0) return { ok: false, error: 'Make a housing first.' }
  const spec = compiled.spec
  const files: Record<string, Uint8Array> = {
    'housing.stl': writeBinaryStl(housingPositions(design.bodies)),
  }
  design.parts.forEach((placement, n) => {
    const part = spec.parts[design.traces.length + n]
    if (!part || (part.type !== 'pcb' && part.type !== 'print')) return
    const real = cachedLibraryMesh(placement.libraryId)
    if (real) {
      const positions = Float32Array.from(readStl(real).positions)
      for (let i = 0; i + 2 < positions.length; i += 3) {
        positions[i] += placement.x
        positions[i + 1] += placement.y
        positions[i + 2] += placement.z
      }
      files[part.mesh] = writeBinaryStl(positions)
      return
    }
    const min = part.bbox_min
    const max = { x: min.x + part.size.x, y: min.y + part.size.y, z: min.z + part.size.z }
    files[part.mesh] = writeBinaryStl(boxPositions(min, max))
  })
  const partUids = spec.parts.map(() => crypto.randomUUID())
  const project: Project = {
    id: crypto.randomUUID(),
    name: 'Builder',
    spec,
    partUids,
    files,
    gcodeStale: true,
    traceGeometryDirty: design.traces.length > 0,
    offsets: { tray: [0, 0], model: [0, 0], source: 'default' },
    contactPoints: deriveContactPoints(spec),
    baseline: { spec: structuredClone(spec), partUids: [...partUids] },
    warnings: [],
    source: 'builder',
  }
  return { ok: true, project }
}
