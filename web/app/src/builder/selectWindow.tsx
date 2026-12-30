// The selection window of the builder and Make module: a left drag on empty
// space with Select on. Left to right takes what is fully inside, right to left
// takes what it touches, like Rhino.
import type { ThreeEvent } from '@react-three/fiber'
import * as THREE from 'three'
import type { Vec3 } from '../model/spec'

/** A press that moves further than this is a drag, not a click. */
export const DRAG_PX = 5

/** In canvas pixels. The first corner is where the drag began. */
export interface Marquee {
  x0: number
  y0: number
  x1: number
  y1: number
}

export function isDrag(rect: Marquee): boolean {
  return Math.hypot(rect.x1 - rect.x0, rect.y1 - rect.y0) > DRAG_PX
}

/** Picks inside the window. Left to right needs the whole item inside; right to left needs any overlap. */
export function windowPicks<T>(rect: Marquee, camera: THREE.Camera, width: number, height: number, items: readonly { pick: T; min: Vec3; max: Vec3 }[]): T[] {
  const crossing = rect.x1 < rect.x0
  const left = Math.min(rect.x0, rect.x1)
  const right = Math.max(rect.x0, rect.x1)
  const top = Math.min(rect.y0, rect.y1)
  const bottom = Math.max(rect.y0, rect.y1)
  const v = new THREE.Vector3()
  const picks: T[] = []
  for (const item of items) {
    let sx0 = Infinity
    let sy0 = Infinity
    let sx1 = -Infinity
    let sy1 = -Infinity
    for (const x of [item.min.x, item.max.x]) {
      for (const y of [item.min.y, item.max.y]) {
        for (const z of [item.min.z, item.max.z]) {
          v.set(x, y, z).project(camera)
          const px = (v.x * 0.5 + 0.5) * width
          const py = (1 - (v.y * 0.5 + 0.5)) * height
          sx0 = Math.min(sx0, px)
          sy0 = Math.min(sy0, py)
          sx1 = Math.max(sx1, px)
          sy1 = Math.max(sy1, py)
        }
      }
    }
    const inside = sx0 >= left && sx1 <= right && sy0 >= top && sy1 <= bottom
    const touches = sx1 >= left && sx0 <= right && sy1 >= top && sy0 <= bottom
    if (crossing ? touches : inside) picks.push(item.pick)
  }
  return picks
}

/** The window while it is drawn. It lies over the canvas. */
export function MarqueeBox({ rect }: { rect: Marquee | null }) {
  if (!rect) return null
  return (
    <div
      className={rect.x1 < rect.x0 ? 'builder-marquee crossing' : 'builder-marquee'}
      style={{
        left: Math.min(rect.x0, rect.x1),
        top: Math.min(rect.y0, rect.y1),
        width: Math.abs(rect.x1 - rect.x0),
        height: Math.abs(rect.y1 - rect.y0),
      }}
    />
  )
}

/** Behind everything, so a window can also start beside the bed, in a side view, and when the view looks up from below. */
export function Backdrop({ onDown }: { onDown: (event: ThreeEvent<PointerEvent>) => void }) {
  return (
    <mesh onPointerDown={onDown}>
      <sphereGeometry args={[4000, 16, 12]} />
      <meshBasicMaterial transparent opacity={0} depthWrite={false} side={THREE.BackSide} />
    </mesh>
  )
}
