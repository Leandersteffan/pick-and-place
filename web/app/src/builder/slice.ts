// Slice from the builder, the same steps as Slice in the Rhino window:
// cut the trace grooves and each part's Subtract solid out of the housing
// (POST /api/pocket), then run the unchanged pipeline (POST /api/slice).
import { apiUrl, base64ToBytes, defaultFetch, readJson, type FetchLike } from '../backend/client'
import { applySliceResponse, regenerate } from '../backend/regenerate'
import { readStl, writeBinaryStl } from '../io/stl'
import type { Project } from '../model/project'
import { compileProject } from './compileProject'
import { clearanceBounds, isHousing, pauseLayerOf, printedTop, type Body, type Design } from './design'
import { loadLibraryMesh } from './libraryMeshes'
import { isBuiltIn } from './partSurface'

export type SliceOutcome = { ok: true; project: Project; message: string } | { ok: false; message: string }

/** Axis-aligned box as triangles. */
export function boxStl(x0: number, y0: number, z0: number, x1: number, y1: number, z1: number): Uint8Array {
  const p = [
    [x0, y0, z0], [x1, y0, z0], [x1, y1, z0], [x0, y1, z0],
    [x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1],
  ]
  const quads = [[0, 3, 2, 1], [4, 5, 6, 7], [0, 1, 5, 4], [1, 2, 6, 5], [2, 3, 7, 6], [3, 0, 4, 7]]
  const out: number[] = []
  for (const [a, b, c, d] of quads) {
    for (const index of [a, b, c, a, c, d]) out.push(...p[index])
  }
  return writeBinaryStl(Float32Array.from(out))
}

const CORNER_SEGMENTS = 8

/**
 * A box with its four vertical edges rounded to `radius`. The bounding box is
 * the same as the sharp box, so only the volume shrinks. A radius at or below
 * zero falls back to the sharp box STL.
 */
export function roundedBoxStl(x0: number, y0: number, z0: number, x1: number, y1: number, z1: number, radius: number): Uint8Array {
  const minX = Math.min(x0, x1)
  const maxX = Math.max(x0, x1)
  const minY = Math.min(y0, y1)
  const maxY = Math.max(y0, y1)
  const minZ = Math.min(z0, z1)
  const maxZ = Math.max(z0, z1)
  const r = Math.min(radius, (maxX - minX) / 2, (maxY - minY) / 2)
  if (!(r > 1e-6)) return boxStl(minX, minY, minZ, maxX, maxY, maxZ)
  const half = Math.PI / 2
  const corners = [
    { cx: maxX - r, cy: maxY - r, start: 0 },
    { cx: minX + r, cy: maxY - r, start: half },
    { cx: minX + r, cy: minY + r, start: Math.PI },
    { cx: maxX - r, cy: minY + r, start: 3 * half },
  ]
  const outline: [number, number][] = []
  for (const corner of corners) {
    for (let i = 0; i <= CORNER_SEGMENTS; i++) {
      const angle = corner.start + half * (i / CORNER_SEGMENTS)
      outline.push([corner.cx + r * Math.cos(angle), corner.cy + r * Math.sin(angle)])
    }
  }
  const cx = (minX + maxX) / 2
  const cy = (minY + maxY) / 2
  const out: number[] = []
  const n = outline.length
  for (let i = 0; i < n; i++) {
    const a = outline[i]
    const b = outline[(i + 1) % n]
    // bottom cap, normal down
    out.push(cx, cy, minZ, b[0], b[1], minZ, a[0], a[1], minZ)
    // top cap, normal up
    out.push(cx, cy, maxZ, a[0], a[1], maxZ, b[0], b[1], maxZ)
    // side wall, normal out
    out.push(a[0], a[1], minZ, b[0], b[1], minZ, b[0], b[1], maxZ)
    out.push(a[0], a[1], minZ, b[0], b[1], maxZ, a[0], a[1], maxZ)
  }
  return writeBinaryStl(Float32Array.from(out))
}

/** The body as an STL: a plain box when sharp, a rounded box when it has a radius. */
export function bodyStl(body: Body): Uint8Array {
  return body.radius > 0
    ? roundedBoxStl(body.x0, body.y0, body.z0, body.x1, body.y1, body.z1, body.radius)
    : boxStl(Math.min(body.x0, body.x1), Math.min(body.y0, body.y1), Math.min(body.z0, body.z1), Math.max(body.x0, body.x1), Math.max(body.y0, body.y1), Math.max(body.z0, body.z1))
}

/** Signed volume of a triangle soup, for checks. */
export function meshVolume(positions: Float32Array): number {
  let v = 0
  for (let i = 0; i + 8 < positions.length; i += 9) {
    const ax = positions[i], ay = positions[i + 1], az = positions[i + 2]
    const bx = positions[i + 3], by = positions[i + 4], bz = positions[i + 5]
    const cx = positions[i + 6], cy = positions[i + 7], cz = positions[i + 8]
    v += (ax * (by * cz - bz * cy) - ay * (bx * cz - bz * cx) + az * (bx * cy - by * cx)) / 6
  }
  return Math.abs(v)
}

/** Axis-aligned bounds of a triangle soup. */
export function meshBounds(positions: Float32Array): { min: [number, number, number]; max: [number, number, number] } {
  const min: [number, number, number] = [Infinity, Infinity, Infinity]
  const max: [number, number, number] = [-Infinity, -Infinity, -Infinity]
  for (let i = 0; i + 2 < positions.length; i += 3) {
    for (let a = 0; a < 3; a++) {
      min[a] = Math.min(min[a], positions[i + a])
      max[a] = Math.max(max[a], positions[i + a])
    }
  }
  return { min, max }
}

function moved(bytes: Uint8Array, dx: number, dy: number, dz: number): Uint8Array {
  const positions = Float32Array.from(readStl(bytes).positions)
  for (let i = 0; i + 2 < positions.length; i += 3) {
    positions[i] += dx
    positions[i + 1] += dy
    positions[i + 2] += dz
  }
  return writeBinaryStl(positions)
}

/** Room past the ends of such a trace. The nozzle never presses closer than 1.4 mm to an end, so this only lets the trace drop in, and the outer wall stays closed. */
const OPENING_END = 0.2

/** Room beside a trace or via that goes in deeper than the printed height, so the nozzle fits. */
function openingMargin(depth: number): number {
  return Math.min(depth, 1.5)
}

/**
 * The cutters Slice takes out of the housing: one groove per trace, one Subtract
 * solid per part. A trace or via that waits for a part below it also gets an
 * opening up to the height the housing has by then. `opened` holds the pocket of
 * a part that is wider below than above, see openParts.
 */
export async function pocketCutters(design: Design, project: Project, opened: ReadonlyMap<string, Uint8Array> = new Map()): Promise<{ name: string; bytes: Uint8Array }[] | string> {
  const cutters: { name: string; bytes: Uint8Array }[] = []
  project.spec.parts.forEach((part, index) => {
    if ((part.type !== 'plug' && part.type !== 'trace_cloth' && part.type !== 'trace_braid') || part.pause_layer <= pauseLayerOf(part.place.z)) return
    const surface = printedTop(part.pause_layer)
    const side = openingMargin(surface - part.place.z)
    const half = part.type === 'plug' ? part.radius + side : part.width / 2 + side
    const line = part.type === 'plug' ? [part.place, part.place] : [part.line_from, part.line_to]
    const along = part.type === 'plug' ? half : OPENING_END
    const flat = part.type !== 'plug' && part.horizontal
    const dx = part.type === 'plug' || flat ? along : half
    const dy = part.type === 'plug' || !flat ? along : half
    cutters.push({
      name: `opening-${index}.stl`,
      bytes: boxStl(
        Math.min(line[0].x, line[1].x) - dx, Math.min(line[0].y, line[1].y) - dy, part.place.z - part.height,
        Math.max(line[0].x, line[1].x) + dx, Math.max(line[0].y, line[1].y) + dy, surface,
      ),
    })
  })
  project.spec.parts.forEach((part, index) => {
    if (part.type !== 'trace_cloth' && part.type !== 'trace_braid') return
    const half = part.width / 2
    const x0 = Math.min(part.line_from.x, part.line_to.x)
    const x1 = Math.max(part.line_from.x, part.line_to.x)
    const y0 = Math.min(part.line_from.y, part.line_to.y)
    const y1 = Math.max(part.line_from.y, part.line_to.y)
    const top = part.line_from.z
    const box = part.horizontal ? [x0, y0 - half, x1, y1 + half] : [x0 - half, y0, x1 + half, y1]
    cutters.push({ name: `groove-${index}.stl`, bytes: boxStl(box[0], box[1], top - part.height, box[2], box[3], top) })
  })
  for (const placement of design.parts) {
    if (isHousing(placement)) continue
    const bytes = opened.get(placement.libraryId) ?? (await loadLibraryMesh(placement.libraryId, 'subtract'))
    if (!bytes) return `The pocket of ${placement.libraryId} did not load.`
    cutters.push({ name: `${placement.libraryId}-${placement.id}.stl`, bytes: moved(bytes, placement.x, placement.y, placement.z) })
  }
  return cutters
}

/**
 * A part comes in from above. Where an imported or drawn part is wider below
 * than above, a pocket with the shape of the part would be closed over that
 * lower rim, and the part could not get in, neither into the housing nor into
 * the tray. The server gives back such a part filled up to its top. A part that
 * needs nothing is not in the map, so its slice stays as it was.
 */
export async function openParts(design: Design, fetchImpl: FetchLike = defaultFetch()): Promise<Map<string, Uint8Array> | string> {
  const opened = new Map<string, Uint8Array>()
  const ids = new Set(design.parts.filter((part) => !isHousing(part) && !isBuiltIn(part.libraryId)).map((part) => part.libraryId))
  for (const id of ids) {
    const bytes = await loadLibraryMesh(id, 'subtract')
    if (!bytes) return `The pocket of ${id} did not load.`
    const form = new FormData()
    form.append('mesh', new Blob([bytes as BlobPart]), `${id}.stl`)
    let res: Response
    try {
      res = await fetchImpl(apiUrl('/api/open'), { method: 'POST', body: form })
    } catch (err) {
      return `The slice server is not running. Start it from web/server. (${(err as Error).message})`
    }
    const body = (await readJson(res)) as { opened?: boolean; mesh_stl_b64?: string; detail?: string } | null
    if (res.status === 404 || res.status === 405) return 'The slice server is older than this page. Stop it and start it again from web/server.'
    if (res.status >= 502) return 'The slice server is not running. Start it from web/server.'
    if (!res.ok || !body) return body?.detail ?? `The pocket of ${id} failed (HTTP ${res.status}).`
    if (body.opened && body.mesh_stl_b64) opened.set(id, base64ToBytes(body.mesh_stl_b64))
  }
  return opened
}

/** The project files, with the filled shape for every part that needs an open pocket. The tray pocket is cut from these. */
function withOpenParts(design: Design, project: Project, opened: ReadonlyMap<string, Uint8Array>): Project['files'] {
  const files = { ...project.files }
  const records = project.spec.parts.filter((part) => part.type === 'pcb' || part.type === 'print')
  design.parts.filter((part) => !isHousing(part)).forEach((placement, index) => {
    const bytes = opened.get(placement.libraryId)
    const record = records[index]
    if (bytes && record && 'mesh' in record) files[record.mesh] = moved(bytes, placement.x, placement.y, placement.z)
  })
  return files
}

async function cutHousing(housings: { name: string; bytes: Uint8Array }[], cutters: { name: string; bytes: Uint8Array }[], fetchImpl: FetchLike) {
  const form = new FormData()
  for (const housing of housings) form.append('housing', new Blob([housing.bytes as BlobPart]), housing.name)
  for (const cutter of cutters) form.append('cutters', new Blob([cutter.bytes as BlobPart]), cutter.name)
  let res: Response
  try {
    res = await fetchImpl(apiUrl('/api/pocket'), { method: 'POST', body: form })
  } catch (err) {
    return { ok: false as const, message: `The slice server is not running. Start it from web/server. (${(err as Error).message})` }
  }
  const body = (await readJson(res)) as { housing_stl_b64?: string; detail?: string; volume_before?: number; volume_after?: number } | null
  if (res.status === 404 || res.status >= 502) return { ok: false as const, message: 'The slice server is not running. Start it from web/server.' }
  if (!res.ok || !body?.housing_stl_b64) return { ok: false as const, message: body?.detail ?? `The pocket cut failed (HTTP ${res.status}).` }
  return {
    ok: true as const,
    housing: base64ToBytes(body.housing_stl_b64),
    removed: (body.volume_before ?? 0) - (body.volume_after ?? 0),
  }
}

/** Generate tray: the real tray from the pipeline, moved in -Y so it is 10 mm clear of the housing. */
export async function generateTray(
  design: Design,
  fetchImpl: FetchLike = defaultFetch(),
): Promise<{ ok: true; positions: Float32Array; clearance: number; message: string } | { ok: false; message: string }> {
  if (!design.parts.some((part) => !isHousing(part)) && design.traces.length === 0 && design.vias.length === 0) return { ok: false, message: 'Draw a trace, add a via, or place a part first. The tray holds them.' }
  await Promise.all(design.parts.map((part) => loadLibraryMesh(part.libraryId)))
  const compiled = compileProject(design)
  if (!compiled.ok) return { ok: false, message: compiled.error }
  const opened = await openParts(design, fetchImpl)
  if (typeof opened === 'string') return { ok: false, message: opened }
  const { spec } = compiled.project
  const files = withOpenParts(design, compiled.project, opened)
  const bounds = clearanceBounds(design)
  const form = new FormData()
  form.append('spec', JSON.stringify(spec))
  if (bounds) form.append('housing_bounds', JSON.stringify([bounds.minX, bounds.minY, bounds.maxX, bounds.maxY]))
  for (const part of spec.parts) {
    if (part.type !== 'pcb' && part.type !== 'print') continue
    form.append('meshes', new Blob([files[part.mesh] as BlobPart]), part.mesh)
  }
  let res: Response
  try {
    res = await fetchImpl(apiUrl('/api/tray'), { method: 'POST', body: form })
  } catch (err) {
    return { ok: false, message: `The slice server is not running. Start it from web/server. (${(err as Error).message})` }
  }
  const body = (await readJson(res)) as { tray_stl_b64?: string; clearance?: number; detail?: string } | null
  if (res.status === 404 || res.status >= 502) return { ok: false, message: 'The slice server is not running. Start it from web/server.' }
  if (!res.ok || !body?.tray_stl_b64) return { ok: false, message: body?.detail ?? `The tray failed (HTTP ${res.status}).` }
  const clearance = body.clearance ?? 0
  const positions = Float32Array.from(readStl(base64ToBytes(body.tray_stl_b64)).positions)
  for (let i = 1; i < positions.length; i += 3) positions[i] -= clearance
  const message = !bounds
    ? 'The tray is at the origin. Add a housing and press Generate tray again to leave the 10 mm gap.'
    : clearance > 0
      ? `The tray moved ${clearance.toFixed(1)} mm in -Y so it is 10 mm clear of the nearest point of the build. The housing stayed where you built it. If the tray is beside the bed here, that is fine: Slice moves everything onto the bed. Press Generate tray again after you add traces or parts.`
      : 'The tray already clears the build by 10 mm. Press Generate tray again after you add traces or parts.'
  return { ok: true, positions, clearance, message }
}

export async function sliceDesign(design: Design, fetchImpl: FetchLike = defaultFetch()): Promise<SliceOutcome> {
  if (!design.parts.some((part) => !isHousing(part)) && design.traces.length === 0 && design.vias.length === 0) return { ok: false, message: 'Draw a trace, add a via, or place a part before slicing.' }
  await Promise.all(design.parts.map((part) => loadLibraryMesh(part.libraryId)))
  const compiled = compileProject(design)
  if (!compiled.ok) return { ok: false, message: compiled.error }
  const project = compiled.project
  const opened = await openParts(design, fetchImpl)
  if (typeof opened === 'string') return { ok: false, message: opened }
  const cutters = await pocketCutters(design, project, opened)
  if (typeof cutters === 'string') return { ok: false, message: cutters }
  const housings = design.bodies.map((body, index) => ({ name: `body-${index}.stl`, bytes: bodyStl(body) }))
  for (const part of design.parts) {
    if (!isHousing(part)) continue
    const bytes = await loadLibraryMesh(part.libraryId, 'body')
    if (!bytes) return { ok: false, message: `The mesh of ${part.libraryId} did not load, so it cannot be the housing.` }
    housings.push({ name: `housing-${part.id}.stl`, bytes: moved(bytes, part.x, part.y, part.z) })
  }
  if (housings.length === 0) return { ok: false, message: 'Make a housing first. Draw a box, or select a part and press Make this the housing.' }
  const cut = await cutHousing(housings, cutters, fetchImpl)
  if (!cut.ok) return cut
  const ready: Project = {
    ...project,
    files: { ...project.files, [project.spec.housing]: cut.housing },
    traceGeometryDirty: false,
  }
  const result = await regenerate({ ...ready, files: { ...withOpenParts(design, project, opened), [project.spec.housing]: cut.housing } }, { fetchImpl, writeOutput: true })
  if (!result.ok) {
    const f = result.failure
    const detail = f.errors?.length ? ` ${f.errors.map((e) => e.message).join(' ')}` : ''
    const server = f.stage === 'network' ? ' Start the slice server from web/server.' : ''
    return { ok: false, message: `Slice failed at ${f.stage}: ${f.message}.${detail}${server}` }
  }
  const sliced = applySliceResponse(ready, result.response)
  const traces = sliced.spec.parts.filter((p) => p.type === 'trace_cloth' || p.type === 'trace_braid').length
  const vias = sliced.spec.parts.filter((p) => p.type === 'plug').length
  const checks = result.response.checks ?? []
  const checkMsg = checks.length === 0 ? 'The gcode check passed.' : checks.join(' ')
  const writeError = result.response.write_error
  const outputMsg = writeError
    ? `Could not write to output/: ${writeError}`
    : `Files written to output/.`
  return {
    ok: true,
    project: sliced,
    message: `Sliced ${traces} traces, ${vias} vias, and ${sliced.spec.parts.length - traces - vias} components in ${result.response.duration_s} s. The traces and the parts were cut out of the housing, and that cut housing is what the printer prints. It pauses to pick and place them, including each via. ${outputMsg} ${checkMsg}`,
  }
}

/** Unions several body meshes into one closed solid on the server. Used when a save holds more than one body or a rounded one. */
export async function unionMeshes(meshes: { name: string; bytes: Uint8Array }[], fetchImpl: FetchLike = defaultFetch()): Promise<Uint8Array | string> {
  const form = new FormData()
  for (const mesh of meshes) form.append('meshes', new Blob([mesh.bytes as BlobPart]), mesh.name)
  let res: Response
  try {
    res = await fetchImpl(apiUrl('/api/union'), { method: 'POST', body: form })
  } catch (err) {
    return `The slice server is not running. Start it from web/server. (${(err as Error).message})`
  }
  const body = (await readJson(res)) as { mesh_stl_b64?: string; detail?: string } | null
  if (res.status === 404 || res.status >= 502) return 'The slice server is not running. Start it from web/server.'
  if (!res.ok || !body?.mesh_stl_b64) return body?.detail ?? `The union failed (HTTP ${res.status}).`
  return base64ToBytes(body.mesh_stl_b64)
}
