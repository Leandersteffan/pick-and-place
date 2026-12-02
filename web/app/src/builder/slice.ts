// Slice from the builder, the same steps as Slice in the Rhino window:
// cut the trace grooves and each part's Subtract solid out of the housing
// (POST /api/pocket), then run the unchanged pipeline (POST /api/slice).
import { apiUrl, base64ToBytes, defaultFetch, readJson, type FetchLike } from '../backend/client'
import { applySliceResponse, regenerate } from '../backend/regenerate'
import { readStl, writeBinaryStl } from '../io/stl'
import type { Project } from '../model/project'
import { compileProject } from './compileProject'
import type { Design } from './design'
import { loadLibraryMesh } from './libraryMeshes'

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

function moved(bytes: Uint8Array, dx: number, dy: number, dz: number): Uint8Array {
  const positions = Float32Array.from(readStl(bytes).positions)
  for (let i = 0; i + 2 < positions.length; i += 3) {
    positions[i] += dx
    positions[i + 1] += dy
    positions[i + 2] += dz
  }
  return writeBinaryStl(positions)
}

/** The cutters Slice takes out of the housing: one groove per trace, one Subtract solid per part. */
export async function pocketCutters(design: Design, project: Project): Promise<{ name: string; bytes: Uint8Array }[] | string> {
  const cutters: { name: string; bytes: Uint8Array }[] = []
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
    const bytes = await loadLibraryMesh(placement.libraryId, 'subtract')
    if (!bytes) return `The pocket of ${placement.libraryId} did not load.`
    cutters.push({ name: `${placement.libraryId}-${placement.id}.stl`, bytes: moved(bytes, placement.x, placement.y, placement.z) })
  }
  return cutters
}

async function cutHousing(housing: Uint8Array, cutters: { name: string; bytes: Uint8Array }[], fetchImpl: FetchLike) {
  const form = new FormData()
  form.append('housing', new Blob([housing as BlobPart]), 'housing.stl')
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
  if (design.parts.length === 0 && design.traces.length === 0) return { ok: false, message: 'Draw a trace or place a part first. The tray holds them.' }
  await Promise.all(design.parts.map((part) => loadLibraryMesh(part.libraryId)))
  const compiled = compileProject(design)
  if (!compiled.ok) return { ok: false, message: compiled.error }
  const { spec, files } = compiled.project
  const h = design.housing
  const form = new FormData()
  form.append('spec', JSON.stringify(spec))
  if (h) form.append('housing_bounds', JSON.stringify([Math.min(h.x0, h.x1), Math.min(h.y0, h.y1), Math.max(h.x0, h.x1), Math.max(h.y0, h.y1)]))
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
  const message = !h
    ? 'The tray is at the origin. Add a housing and press Generate tray again to leave the 10 mm gap.'
    : clearance > 0
      ? `The tray moved ${clearance.toFixed(1)} mm in -Y so it is 10 mm clear of the housing. The housing stayed where you built it. Press Generate tray again after you add traces or parts.`
      : 'The tray already clears the housing by 10 mm. Press Generate tray again after you add traces or parts.'
  return { ok: true, positions, clearance, message }
}

export async function sliceDesign(design: Design, fetchImpl: FetchLike = defaultFetch()): Promise<SliceOutcome> {
  if (design.parts.length === 0 && design.traces.length === 0) return { ok: false, message: 'Draw a trace or place a part before slicing.' }
  await Promise.all(design.parts.map((part) => loadLibraryMesh(part.libraryId)))
  const compiled = compileProject(design)
  if (!compiled.ok) return { ok: false, message: compiled.error }
  const project = compiled.project
  const cutters = await pocketCutters(design, project)
  if (typeof cutters === 'string') return { ok: false, message: cutters }
  const cut = await cutHousing(project.files[project.spec.housing], cutters, fetchImpl)
  if (!cut.ok) return cut
  const ready: Project = {
    ...project,
    files: { ...project.files, [project.spec.housing]: cut.housing },
    traceGeometryDirty: false,
  }
  const result = await regenerate(ready, { fetchImpl, writeOutput: true })
  if (!result.ok) {
    const f = result.failure
    const detail = f.errors?.length ? ` ${f.errors.map((e) => e.message).join(' ')}` : ''
    const server = f.stage === 'network' ? ' Start the slice server from web/server.' : ''
    return { ok: false, message: `Slice failed at ${f.stage}: ${f.message}.${detail}${server}` }
  }
  const sliced = applySliceResponse(ready, result.response)
  const traces = sliced.spec.parts.filter((p) => p.type === 'trace_cloth' || p.type === 'trace_braid').length
  const checks = result.response.checks ?? []
  const checkMsg = checks.length === 0 ? 'The gcode check passed.' : checks.join(' ')
  const writeError = result.response.write_error
  const outputMsg = writeError
    ? `Could not write to output/: ${writeError}`
    : `Files written to output/.`
  return {
    ok: true,
    project: sliced,
    message: `Sliced ${traces} traces and ${sliced.spec.parts.length - traces} components in ${result.response.duration_s} s. ${cut.removed.toFixed(1)} mm³ of pockets were cut out of the housing. ${outputMsg} ${checkMsg}`,
  }
}
