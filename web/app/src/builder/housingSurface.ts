// Where a click meets a mesh. A drawn box has one flat top, so seatVia can read
// it from the box. An imported housing can be curved or stepped, and a part
// stands inside the housing, so those points have to come from the triangles.
import * as THREE from 'three'
import type { Vec3 } from '../model/spec'
import { isHousing, LAYER_MM, partContacts, type Contact, type Placement } from './design'
import { cachedLibraryMesh } from './libraryMeshes'
import { soupOf } from './partSurface'

function firstHit(parts: readonly Placement[], origin: Vec3, direction: Vec3): { part: Placement; point: Vec3 } | null {
  const a = new THREE.Vector3()
  const b = new THREE.Vector3()
  const c = new THREE.Vector3()
  const hit = new THREE.Vector3()
  let best: { part: Placement; point: Vec3 } | null = null
  let bestD = Infinity
  for (const part of parts) {
    const bytes = cachedLibraryMesh(part.libraryId)
    if (!bytes) continue
    const positions = soupOf(bytes)
    const ray = new THREE.Ray(
      new THREE.Vector3(origin.x - part.x, origin.y - part.y, origin.z - part.z),
      new THREE.Vector3(direction.x, direction.y, direction.z).normalize(),
    )
    for (let i = 0; i + 8 < positions.length; i += 9) {
      a.fromArray(positions, i)
      b.fromArray(positions, i + 3)
      c.fromArray(positions, i + 6)
      if (!ray.intersectTriangle(a, b, c, false, hit)) continue
      const distance = hit.distanceTo(ray.origin)
      if (distance >= bestD) continue
      bestD = distance
      best = { part, point: { x: hit.x + part.x, y: hit.y + part.y, z: hit.z + part.z } }
    }
  }
  return best
}

/**
 * The part a click means, seen through the housing around it, with its contact
 * closest to the click. The contact is null when the part has none. Null when
 * the click meets no part.
 */
export function partHit(parts: readonly Placement[], origin: Vec3, direction: Vec3): { part: Placement; point: Vec3; contact: Contact | null } | null {
  const hit = firstHit(parts.filter((part) => !isHousing(part)), origin, direction)
  if (!hit) return null
  let contact: Contact | null = null
  let nearest = Infinity
  for (const item of partContacts(hit.part)) {
    const distance = Math.hypot(item.x - hit.point.x, item.y - hit.point.y, item.z - hit.point.z)
    if (distance >= nearest) continue
    nearest = distance
    contact = item
  }
  return { ...hit, contact }
}

/** The first point of any imported housing on this ray, or null when the ray misses them all. Z is on a whole layer. */
export function housingHit(parts: readonly Placement[], origin: Vec3, direction: Vec3): Vec3 | null {
  const hit = firstHit(parts.filter(isHousing), origin, direction)
  if (!hit) return null
  return { ...hit.point, z: Math.round(Math.round(hit.point.z / LAYER_MM) * LAYER_MM * 1000) / 1000 }
}

/** The highest surface of the imported housings above this XY, or null when none covers it. */
export function housingTopAt(parts: readonly Placement[], x: number, y: number): Vec3 | null {
  return housingHit(parts, { x, y, z: 10000 }, { x: 0, y: 0, z: -1 })
}
