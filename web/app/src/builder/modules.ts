// A module is a library part the user draws in the browser: a body box, some
// contact points, saved under a name. It is settled like a Rhino import (centre
// over the origin, bottom on Z=0), so a placement moves it the same way a
// built-in part is moved. It is a pcb when it has contacts and a print when it
// has none, with the same spec fields the built-ins use.
//
// Saved modules live in localStorage. On startup each one is registered into
// the library and its body and subtract meshes are put in the mesh cache, so
// libraryPart, compileProject, and Slice resolve it exactly like a built-in.
import { base64ToBytes } from '../backend/client'
import { looksLikeStl, readStl, writeBinaryStl } from '../io/stl'
import type { Vec3 } from '../model/spec'
import { bodiesBounds, type Body, type Housing } from './design'
import { registerLibraryPart, unregisterLibraryPart, type Box6, type LibraryPart } from './library'
import { forgetLibraryMesh, preloadLibraryMesh } from './libraryMeshes'
import { boxStl } from './slice'

export interface Module {
  /** The name, also the libraryId placements use. */
  id: string
  /** Settled body box: centre over the origin, bottom on Z=0. [x0, y0, z0, x1, y1, z1]. */
  box: Box6
  /** Contact points in the same frame. */
  contacts: [number, number, number][]
  /** Settled body box as a binary STL, base64. */
  bodyStlB64: string
  /** The solid Slice cuts out of the housing, base64. Same box as the body. */
  subtractStlB64: string
  /** True when this saved module is placed as the housing. Absent on a part. */
  housing?: boolean
}

const STORAGE_KEY = 'pnp.modules.v1'

/** Contacts make it a pcb, as with the built-in parts; none makes it a print. */
export function moduleKind(contacts: readonly unknown[]): 'pcb' | 'print' {
  return contacts.length > 0 ? 'pcb' : 'print'
}

export function moduleLibraryPart(module: Module): LibraryPart {
  return { id: module.id, file: '', kind: moduleKind(module.contacts), box: module.box, contacts: module.contacts }
}

/** Binary STL bytes to base64, for localStorage. The module boxes are tiny. */
export function bytesToBase64(bytes: Uint8Array): string {
  let binary = ''
  for (let i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i])
  return btoa(binary)
}

/**
 * Settles the drawn body and contacts so the body's centre is over the origin
 * and its bottom is on Z=0, then builds the body and subtract meshes.
 */
export function buildModule(name: string, body: Housing, contacts: readonly Vec3[]): Module {
  const cx = (body.x0 + body.x1) / 2
  const cy = (body.y0 + body.y1) / 2
  const z0 = Math.min(body.z0, body.z1)
  const x0 = Math.min(body.x0, body.x1) - cx
  const x1 = Math.max(body.x0, body.x1) - cx
  const y0 = Math.min(body.y0, body.y1) - cy
  const y1 = Math.max(body.y0, body.y1) - cy
  const z1 = Math.max(body.z0, body.z1) - z0
  const box: Box6 = [x0, y0, 0, x1, y1, z1]
  const settled = contacts.map((contact) => [contact.x - cx, contact.y - cy, contact.z - z0] as [number, number, number])
  const stl = bytesToBase64(boxStl(x0, y0, 0, x1, y1, z1))
  return { id: name, box, contacts: settled, bodyStlB64: stl, subtractStlB64: stl }
}

/**
 * Settles several bodies together: the combined centre goes over the origin and
 * the combined bottom goes to Z=0. Contacts move with them. Pure, so the save
 * and the tests can check the geometry without the union server.
 */
export function settleModule(bodies: readonly Body[], contacts: readonly Vec3[]): { bodies: Body[]; contacts: Vec3[]; box: Box6 } {
  const bounds = bodiesBounds(bodies)
  if (!bounds) return { bodies: [], contacts: [], box: [0, 0, 0, 0, 0, 0] }
  const cx = (bounds.minX + bounds.maxX) / 2
  const cy = (bounds.minY + bounds.maxY) / 2
  const z0 = bounds.minZ
  const settledBodies = bodies.map((body) => ({
    ...body,
    x0: Math.min(body.x0, body.x1) - cx,
    x1: Math.max(body.x0, body.x1) - cx,
    y0: Math.min(body.y0, body.y1) - cy,
    y1: Math.max(body.y0, body.y1) - cy,
    z0: Math.min(body.z0, body.z1) - z0,
    z1: Math.max(body.z0, body.z1) - z0,
  }))
  const settledContacts = contacts.map((contact) => ({ x: contact.x - cx, y: contact.y - cy, z: contact.z - z0 }))
  const box: Box6 = [bounds.minX - cx, bounds.minY - cy, 0, bounds.maxX - cx, bounds.maxY - cy, bounds.maxZ - z0]
  return { bodies: settledBodies, contacts: settledContacts, box }
}

/** The contact a click at this XY would place: on the highest body top that contains the point. */
export function topContactAt(bodies: readonly Body[], x: number, y: number): Vec3 | null {
  let best: Vec3 | null = null
  for (const body of bodies) {
    const x0 = Math.min(body.x0, body.x1)
    const x1 = Math.max(body.x0, body.x1)
    const y0 = Math.min(body.y0, body.y1)
    const y1 = Math.max(body.y0, body.y1)
    if (x < x0 || x > x1 || y < y0 || y > y1) continue
    const top = Math.max(body.z0, body.z1)
    if (!best || top >= best.z) best = { x, y, z: top }
  }
  return best
}

/** True when the contact sits on the top face of some body: same height, within that body's base. */
export function contactOnTopFace(contact: Vec3, bodies: readonly Body[], tol = 1e-3): boolean {
  return bodies.some((body) => {
    const top = Math.max(body.z0, body.z1)
    return (
      Math.abs(contact.z - top) <= tol &&
      contact.x >= Math.min(body.x0, body.x1) - tol &&
      contact.x <= Math.max(body.x0, body.x1) + tol &&
      contact.y >= Math.min(body.y0, body.y1) - tol &&
      contact.y <= Math.max(body.y0, body.y1) + tol
    )
  })
}

function isModule(value: unknown): value is Module {
  if (!value || typeof value !== 'object') return false
  const m = value as Record<string, unknown>
  return (
    typeof m.id === 'string' &&
    Array.isArray(m.box) &&
    m.box.length === 6 &&
    Array.isArray(m.contacts) &&
    typeof m.bodyStlB64 === 'string' &&
    typeof m.subtractStlB64 === 'string' &&
    (m.housing === undefined || typeof m.housing === 'boolean')
  )
}

/** One module as the JSON file Export writes and Import reads. The housing flag is written only when the module is a housing. */
export function moduleJson(module: Module): string {
  const payload: Module = {
    id: module.id,
    box: module.box,
    contacts: module.contacts,
    bodyStlB64: module.bodyStlB64,
    subtractStlB64: module.subtractStlB64,
  }
  if (module.housing) payload.housing = true
  return JSON.stringify(payload, null, 2)
}

/** The module in a JSON file, or a sentence when the file is not one. */
export function parseModuleJson(text: string): Module | string {
  try {
    const parsed = JSON.parse(text) as unknown
    if (!isModule(parsed) || parsed.id.trim() === '') return 'That file is not a module.'
    const module: Module = {
      id: parsed.id.trim(),
      box: parsed.box,
      contacts: parsed.contacts,
      bodyStlB64: parsed.bodyStlB64,
      subtractStlB64: parsed.subtractStlB64,
    }
    if (parsed.housing) module.housing = true
    return module
  } catch {
    return 'That file is not a module.'
  }
}

export function loadStoredModules(): Module[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEY)
    if (!raw) return []
    const parsed = JSON.parse(raw) as unknown
    return Array.isArray(parsed) ? parsed.filter(isModule) : []
  } catch {
    return []
  }
}

let fits = true

/** Said after a save that did not fit into the browser. */
export const TOO_BIG = 'It is too big for the browser to keep, so it is gone after a reload. Import it again then.'

/** False when the last save did not fit, so the saved list is only in this open page. */
export function modulesFit(): boolean {
  return fits
}

export function persistModules(modules: readonly Module[]): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(modules))
    fits = true
  } catch {
    // A full or unavailable localStorage leaves the in-memory list working.
    fits = typeof localStorage === 'undefined'
  }
}

/**
 * An STL becomes a module: its centre over the origin, its bottom on Z=0,
 * no contacts. Slice cuts that mesh out of the housing. Contacts are added later.
 */
export function moduleFromStl(name: string, bytes: Uint8Array, housing = false): Module | string {
  const trimmed = name.trim()
  if (!trimmed) return 'The STL needs a name.'
  if (!looksLikeStl(bytes)) return 'That file is not an STL mesh, or part of it is missing.'
  let mesh
  try {
    mesh = readStl(bytes)
  } catch {
    return 'That file is not an STL mesh.'
  }
  if (mesh.positions.length < 9) return 'That STL has no triangles.'
  if (!mesh.positions.every(Number.isFinite)) return 'That STL has a corner that is not a number.'
  let minX = Infinity
  let minY = Infinity
  let minZ = Infinity
  let maxX = -Infinity
  let maxY = -Infinity
  let maxZ = -Infinity
  const positions = mesh.positions
  for (let i = 0; i < positions.length; i += 3) {
    minX = Math.min(minX, positions[i])
    maxX = Math.max(maxX, positions[i])
    minY = Math.min(minY, positions[i + 1])
    maxY = Math.max(maxY, positions[i + 1])
    minZ = Math.min(minZ, positions[i + 2])
    maxZ = Math.max(maxZ, positions[i + 2])
  }
  if (!(maxX > minX) || !(maxY > minY) || !(maxZ > minZ)) return 'That STL is flat, so it has no volume to place.'
  const cx = (minX + maxX) / 2
  const cy = (minY + maxY) / 2
  const settled = new Float32Array(positions.length)
  for (let i = 0; i < positions.length; i += 3) {
    settled[i] = positions[i] - cx
    settled[i + 1] = positions[i + 1] - cy
    settled[i + 2] = positions[i + 2] - minZ
  }
  const stl = bytesToBase64(writeBinaryStl(settled))
  const box: Box6 = [minX - cx, minY - cy, 0, maxX - cx, maxY - cy, maxZ - minZ]
  const module: Module = { id: trimmed, box, contacts: [], bodyStlB64: stl, subtractStlB64: stl }
  if (housing) module.housing = true
  return module
}

/** Puts a module in the library and its meshes in the cache. */
export function activateModule(module: Module): void {
  registerLibraryPart(moduleLibraryPart(module))
  preloadLibraryMesh(module.id, 'body', base64ToBytes(module.bodyStlB64))
  preloadLibraryMesh(module.id, 'subtract', base64ToBytes(module.subtractStlB64))
}

/** Removes a module from the library and the mesh cache. */
export function deactivateModule(id: string): void {
  unregisterLibraryPart(id)
  forgetLibraryMesh(id)
}
