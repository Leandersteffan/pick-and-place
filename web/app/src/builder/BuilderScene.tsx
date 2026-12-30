// The builder view, Z up. Mouse like a Rhino perspective view: right drag
// orbits, Shift + right drag or middle drag pans, the wheel zooms. In the
// drawing tools a left drag orbits too.
// Select: click picks, Shift-click adds or removes. A left drag on empty space
// is a window: left to right takes what is fully inside, right to left takes
// what it touches. Dragging a selected item moves the whole selection in X and Y.
// Housing: two base corners on the bed, then the height, read on a vertical
// plane through the second corner, like Rhino's box. Trace and via clicks land
// on the plane at Height mm. Red contacts, vias, and grid dots within 16 pixels,
// or 3 mm, snap. A trace's second end is squared to X or Y.
import { OrbitControls } from '@react-three/drei'
import { Canvas, type ThreeElements, type ThreeEvent, useFrame, useThree } from '@react-three/fiber'
import { type ReactNode, useEffect, useMemo, useRef, useState } from 'react'
import * as THREE from 'three'
import { useStore } from 'zustand'
import { traceBox } from '../model/sceneModel'
import type { Vec3 } from '../model/spec'
import { readStl } from '../io/stl'
import Bed from '../scene/Bed'
import { TRACE_WIDTH } from '../editor/commands'
import BuilderGrid from './BuilderGrid'
import { builderStore, type Picked } from './builderStore'
import { housingHit, housingTopAt, partHit } from './housingSurface'
import { loadLibraryMesh } from './libraryMeshes'
import { moduleStore } from './moduleStore'
import { Backdrop, DRAG_PX, isDrag, MarqueeBox, windowPicks, type Marquee } from './selectWindow'
import { bodyStl } from './slice'
import {
  SNAP_MM,
  VIA_BOTTOM_RADIUS,
  VIA_HEIGHT,
  VIA_TOP_RADIUS,
  designBounds,
  designContacts,
  gridDots,
  nearestContact,
  nearestTracePoint,
  orthoPoint,
  partBox,
  partContacts,
  seatVia,
  snapHeight,
  traceRecord,
  viaBottom,
  viaTop,
  type Body,
  type Design,
  type Placement,
} from './design'

const SNAP_PX = 16
const PICKABLE = { pickable: true }
const TRACE_END = { pickable: true, end: true }
/** A housing surrounds other items, so it leaves a click to whatever sits inside it. */
const SHELL = { pickable: true, shell: true }
const NO_BUTTON = -1 as THREE.MOUSE
const SELECTED = '#ffd21f'

function screenSnap(pointer: THREE.Vector2, camera: THREE.Camera, width: number, height: number, points: readonly Vec3[]): Vec3 | null {
  let best: Vec3 | null = null
  let bestPx = SNAP_PX
  const projected = new THREE.Vector3()
  const mx = (pointer.x * 0.5 + 0.5) * width
  const my = (1 - (pointer.y * 0.5 + 0.5)) * height
  for (const point of points) {
    projected.set(point.x, point.y, point.z).project(camera)
    if (projected.z < -1 || projected.z > 1) continue
    const px = (projected.x * 0.5 + 0.5) * width
    const py = (1 - (projected.y * 0.5 + 0.5)) * height
    const distance = Math.hypot(px - mx, py - my)
    if (distance <= bestPx) {
      best = point
      bestPx = distance
    }
  }
  return best
}

/** The box of every item that can be selected, for the selection window. */
export function itemBoxes(design: Design): { pick: Picked; min: Vec3; max: Vec3 }[] {
  const out: { pick: Picked; min: Vec3; max: Vec3 }[] = []
  const contacts = designContacts(design)
  for (const body of design.bodies) {
    out.push({
      pick: { kind: 'body', id: body.id },
      min: { x: Math.min(body.x0, body.x1), y: Math.min(body.y0, body.y1), z: Math.min(body.z0, body.z1) },
      max: { x: Math.max(body.x0, body.x1), y: Math.max(body.y0, body.y1), z: Math.max(body.z0, body.z1) },
    })
  }
  for (const part of design.parts) {
    const [x0, y0, z0, x1, y1, z1] = partBox(part)
    out.push({ pick: { kind: 'part', id: part.id }, min: { x: x0, y: y0, z: z0 }, max: { x: x1, y: y1, z: z1 } })
  }
  for (const trace of design.traces) {
    const built = traceRecord(trace, contacts, design.traces, design.parts)
    if (!built.ok) continue
    const { line_from: a, line_to: b, width, height } = built.part
    const half = width / 2
    const top = a.z
    out.push({
      pick: { kind: 'trace', id: trace.id },
      min: { x: Math.min(a.x, b.x) - (built.part.horizontal ? 0 : half), y: Math.min(a.y, b.y) - (built.part.horizontal ? half : 0), z: top - height },
      max: { x: Math.max(a.x, b.x) + (built.part.horizontal ? 0 : half), y: Math.max(a.y, b.y) + (built.part.horizontal ? half : 0), z: top },
    })
  }
  for (const via of design.vias) {
    out.push({
      pick: { kind: 'via', id: via.id },
      min: { x: via.x - VIA_BOTTOM_RADIUS, y: via.y - VIA_BOTTOM_RADIUS, z: viaBottom(via) },
      max: { x: via.x + VIA_BOTTOM_RADIUS, y: via.y + VIA_BOTTOM_RADIUS, z: viaTop(via) },
    })
  }
  return out
}

interface Hit {
  x: number
  y: number
  z: number
  snapped: boolean
}

/** An item inside the housing is on this click too. The housing then lets that item take the click. */
function hitsItemInside(event: ThreeEvent<MouseEvent>): boolean {
  return event.intersections.some((hit) => hit.object.userData.pickable === true && hit.object.userData.shell !== true)
}

/** The white ball at a trace end is on this click too. The trace around it then lets the ball take the click. */
function hitsTraceEnd(event: ThreeEvent<MouseEvent>): boolean {
  return event.intersections.some((hit) => hit.object.userData.end === true)
}

function Box({ min, max, color, opacity = 1 }: { min: Vec3; max: Vec3; color: string; opacity?: number }) {
  const sx = Math.max(0.02, Math.abs(max.x - min.x))
  const sy = Math.max(0.02, Math.abs(max.y - min.y))
  const sz = Math.max(0.02, Math.abs(max.z - min.z))
  return (
    <mesh position={[(min.x + max.x) / 2, (min.y + max.y) / 2, (min.z + max.z) / 2]} raycast={() => undefined}>
      <boxGeometry args={[sx, sy, sz]} />
      <meshStandardMaterial color={color} transparent={opacity < 1} opacity={opacity} depthWrite={opacity >= 1} />
    </mesh>
  )
}

const geometryCache = new Map<string, THREE.BufferGeometry>()

function useLibraryGeometry(id: string): THREE.BufferGeometry | null {
  const [geometry, setGeometry] = useState<THREE.BufferGeometry | null>(() => geometryCache.get(id) ?? null)
  useEffect(() => {
    if (geometryCache.has(id)) {
      setGeometry(geometryCache.get(id) ?? null)
      return
    }
    let alive = true
    void loadLibraryMesh(id).then((bytes) => {
      if (!bytes || !alive) return
      let made = geometryCache.get(id)
      if (!made) {
        made = new THREE.BufferGeometry()
        made.setAttribute('position', new THREE.BufferAttribute(readStl(bytes).positions, 3))
        made.computeVertexNormals()
        made.computeBoundingSphere()
        geometryCache.set(id, made)
      }
      setGeometry(made)
    })
    return () => {
      alive = false
    }
  }, [id])
  return geometry
}

/** The real body from the component file. Its box stands in while the mesh loads. */
function PartBody({ part, children, ...props }: { part: Placement; children: ReactNode } & ThreeElements['mesh']) {
  const geometry = useLibraryGeometry(part.libraryId)
  if (geometry) {
    return (
      <mesh geometry={geometry} position={[part.x, part.y, part.z]} {...props}>
        {children}
      </mesh>
    )
  }
  const [x0, y0, z0, x1, y1, z1] = partBox(part)
  return (
    <mesh position={[(x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2]} {...props}>
      <boxGeometry args={[Math.abs(x1 - x0), Math.abs(y1 - y0), Math.max(0.05, Math.abs(z1 - z0))]} />
      {children}
    </mesh>
  )
}

function TrayMesh({ positions }: { positions: Float32Array }) {
  const geometry = useMemo(() => {
    const made = new THREE.BufferGeometry()
    made.setAttribute('position', new THREE.BufferAttribute(positions, 3))
    made.computeVertexNormals()
    return made
  }, [positions])
  useEffect(() => () => geometry.dispose(), [geometry])
  return (
    <mesh geometry={geometry} raycast={() => undefined}>
      <meshStandardMaterial color="#be965a" side={THREE.DoubleSide} />
    </mesh>
  )
}

/** A housing body, rounded when it has a corner radius, a plain box otherwise. */
function BodyMesh({ body, children, ...props }: { body: Body; children: ReactNode } & ThreeElements['mesh']) {
  const geometry = useMemo(() => {
    if (!(body.radius > 0)) return null
    const made = new THREE.BufferGeometry()
    made.setAttribute('position', new THREE.BufferAttribute(readStl(bodyStl(body)).positions, 3))
    made.computeVertexNormals()
    return made
  }, [body.x0, body.y0, body.z0, body.x1, body.y1, body.z1, body.radius])
  useEffect(() => () => geometry?.dispose(), [geometry])
  if (geometry) {
    return (
      <mesh geometry={geometry} {...props}>
        {children}
      </mesh>
    )
  }
  return (
    <mesh position={[(body.x0 + body.x1) / 2, (body.y0 + body.y1) / 2, (body.z0 + body.z1) / 2]} {...props}>
      <boxGeometry args={[Math.abs(body.x1 - body.x0), Math.abs(body.y1 - body.y0), Math.abs(body.z1 - body.z0)]} />
      {children}
    </mesh>
  )
}

function BuilderWorld({ onMarquee }: { onMarquee: (rect: Marquee | null) => void }) {
  const bodies = useStore(builderStore, (s) => s.bodies)
  const groups = useStore(builderStore, (s) => s.groups)
  const parts = useStore(builderStore, (s) => s.parts)
  const traces = useStore(builderStore, (s) => s.traces)
  const vias = useStore(builderStore, (s) => s.vias)
  const saved = useStore(moduleStore, (s) => s.saved)
  const tool = useStore(builderStore, (s) => s.tool)
  const draft = useStore(builderStore, (s) => s.draft)
  const selection = useStore(builderStore, (s) => s.selection)
  const tray = useStore(builderStore, (s) => s.tray)
  const gridOn = useStore(builderStore, (s) => s.gridOn)
  const gridSpacing = useStore(builderStore, (s) => s.gridSpacing)
  const gridHeight = useStore(builderStore, (s) => s.gridHeight)
  const { camera, size, gl, raycaster, pointer } = useThree()
  const [hover, setHover] = useState<Hit | null>(null)
  const [liftHeight, setLiftHeight] = useState<number | null>(null)
  const heightRef = useRef<number | null>(null)
  const downAt = useRef<{ x: number; y: number } | null>(null)
  const dragRef = useRef<{ plane: THREE.Plane; x: number; y: number; moved: boolean } | null>(null)
  const marqueeRef = useRef<Marquee | null>(null)
  const scratch = useMemo(() => ({ dir: new THREE.Vector3(), plane: new THREE.Plane(), hit: new THREE.Vector3(), at: new THREE.Vector3() }), [])

  const design = useMemo(() => ({ bodies, groups, parts, traces, vias }), [bodies, groups, parts, traces, vias])
  // Add contact changes the saved module, not the design, so the snap points follow both.
  const contacts = useMemo(() => designContacts(design), [design, saved])
  const dots = useMemo(() => {
    if (!gridOn) return []
    const made = gridDots(designBounds(design), gridSpacing, gridHeight)
    return Array.isArray(made) ? made : []
  }, [gridOn, gridSpacing, gridHeight, design])
  const itemPoints = useMemo<Vec3[]>(
    () => [
      ...contacts,
      ...traces.flatMap((trace) => [
        { x: trace.x0, y: trace.y0, z: trace.z0 },
        { x: trace.x1, y: trace.y1, z: trace.z1 },
      ]),
      ...vias.map((via) => ({ x: via.x, y: via.y, z: via.z })),
    ],
    [contacts, traces, vias],
  )
  const snapPoints = useMemo<Vec3[]>(() => [...itemPoints, ...dots], [itemPoints, dots])

  const picked = (pick: Picked) => selection.some((item) => item.kind === pick.kind && item.id === pick.id && (pick.kind !== 'trace-end' || item.end === pick.end))
  const planeZ = tool === 'trace' || tool === 'via' ? gridHeight : 0
  // A drawing tool ignores item hits so the click lands on the bed. Select has to put the real
  // raycast back: passing undefined leaves the previous no-op in place, and then nothing can be dragged.
  const raycastForTool = tool === 'select' ? THREE.Mesh.prototype.raycast : () => undefined

  const wasDrag = (event: MouseEvent) => {
    const start = downAt.current
    return start !== null && Math.hypot(event.clientX - start.x, event.clientY - start.y) > DRAG_PX
  }

  const hitAt = (point: THREE.Vector3): Hit => {
    const snapped = screenSnap(pointer, camera, size.width, size.height, snapPoints) ?? nearestContact(point.x, point.y, snapPoints, SNAP_MM)
    if (snapped) return { x: snapped.x, y: snapped.y, z: snapped.z, snapped: true }
    return { x: point.x, y: point.y, z: planeZ, snapped: false }
  }

  /**
   * The point a via click means on an imported housing: a snapped item, else a
   * grid dot moved onto the surface, else the surface that was clicked. Null
   * when no imported housing was clicked, or when Height mm sets the height.
   */
  const viaOnHousing = (event: ThreeEvent<MouseEvent>): Vec3 | null => {
    if (gridHeight !== 0) return null
    const surface = housingHit(parts, event.ray.origin, event.ray.direction)
    if (!surface) return null
    const snap = (points: readonly Vec3[]) =>
      screenSnap(pointer, camera, size.width, size.height, points) ?? nearestContact(surface.x, surface.y, points, SNAP_MM)
    const item = snap(itemPoints)
    if (item) return item
    const dot = snap(dots)
    return dot ? (housingTopAt(parts, dot.x, dot.y) ?? surface) : surface
  }

  /**
   * The contact a via click means: the red point under the pointer, else the
   * closest contact of the part that was clicked. The housing around a part is
   * see-through, so the part counts and not the housing in front of it. Null
   * when no part was meant, or when the click is on a trace or a trace end.
   */
  const viaOnPart = (event: ThreeEvent<MouseEvent>): { at: Vec3; under: boolean; on: string } | null => {
    const near = screenSnap(pointer, camera, size.width, size.height, itemPoints)
    for (const part of parts) {
      if (part.housing) continue
      const contact = near && partContacts(part).find((item) => item.x === near.x && item.y === near.y && item.z === near.z)
      if (contact) return { at: contact, under: contact.side === 'under', on: `the contact of ${part.libraryId}` }
    }
    if (near) return null
    const hit = partHit(parts, event.ray.origin, event.ray.direction)
    if (!hit) return null
    const trace = nearestTracePoint(hit.point.x, hit.point.y, traces, TRACE_WIDTH / 2)
    if (trace && trace.z > hit.point.z - 0.3) return null
    if (!hit.contact) return { at: hit.point, under: false, on: hit.part.libraryId }
    return { at: hit.contact, under: hit.contact.side === 'under', on: `the contact of ${hit.part.libraryId}` }
  }

  useEffect(() => {
    const el = gl.domElement
    const local = (event: MouseEvent) => {
      const rect = el.getBoundingClientRect()
      return { x: event.clientX - rect.left, y: event.clientY - rect.top, width: rect.width, height: rect.height }
    }
    const planePoint = (event: MouseEvent, plane: THREE.Plane) => {
      const at = local(event)
      const ndc = new THREE.Vector2((at.x / at.width) * 2 - 1, -(at.y / at.height) * 2 + 1)
      const ray = new THREE.Raycaster()
      ray.setFromCamera(ndc, camera)
      return ray.ray.intersectPlane(plane, new THREE.Vector3())
    }
    const down = (event: PointerEvent) => {
      downAt.current = { x: event.clientX, y: event.clientY }
    }
    const click = (event: MouseEvent) => {
      const state = builderStore.getState()
      const current = state.draft
      if (current?.tool !== 'housing' || !current.b || wasDrag(event)) return
      if (heightRef.current !== null) state.finishHousing(heightRef.current)
    }
    const move = (event: PointerEvent) => {
      const drag = dragRef.current
      if (drag) {
        if (!drag.moved && !wasDrag(event)) return
        drag.moved = true
        const point = planePoint(event, drag.plane)
        if (point) builderStore.getState().dragSelection(point.x - drag.x, point.y - drag.y)
        return
      }
      const box = marqueeRef.current
      if (box) {
        const at = local(event)
        box.x1 = at.x
        box.y1 = at.y
        if (isDrag(box)) onMarquee({ ...box })
      }
    }
    const up = (event: PointerEvent) => {
      if (dragRef.current) {
        dragRef.current = null
        builderStore.getState().commitArmed()
        builderStore.getState().setSnapGrab(null)
        return
      }
      const box = marqueeRef.current
      if (!box) return
      marqueeRef.current = null
      onMarquee(null)
      if (!isDrag(box)) return
      const at = local(event)
      const state = builderStore.getState()
      state.selectMany(windowPicks(box, camera, at.width, at.height, itemBoxes(state)), event.shiftKey)
    }
    el.addEventListener('pointerdown', down)
    el.addEventListener('click', click)
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', up)
    return () => {
      el.removeEventListener('pointerdown', down)
      el.removeEventListener('click', click)
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', up)
    }
  }, [gl, camera, onMarquee])

  useFrame(() => {
    const current = builderStore.getState().draft
    if (current?.tool !== 'housing' || !current.b) {
      if (heightRef.current !== null) {
        heightRef.current = null
        setLiftHeight(null)
      }
      return
    }
    raycaster.setFromCamera(pointer, camera)
    camera.getWorldDirection(scratch.dir)
    scratch.dir.z = 0
    if (scratch.dir.lengthSq() < 1e-4) return
    scratch.dir.normalize()
    scratch.at.set(current.b.x, current.b.y, 0)
    scratch.plane.setFromNormalAndCoplanarPoint(scratch.dir, scratch.at)
    if (!raycaster.ray.intersectPlane(scratch.plane, scratch.hit)) return
    const height = snapHeight(scratch.hit.z)
    if (height !== heightRef.current) {
      heightRef.current = height
      setLiftHeight(height)
    }
  })

  const onPlaneMove = (event: ThreeEvent<PointerEvent>) => {
    if (dragRef.current || marqueeRef.current) return
    setHover(hitAt(event.point))
  }

  /** Press on empty space, on the bed or beside it: a selection window starts. */
  const onEmptyDown = (event: ThreeEvent<PointerEvent>) => {
    if (tool !== 'select' || event.button !== 0) return
    const closer = event.intersections.some((hit) => hit.object !== event.object && hit.object.userData.pickable === true && hit.distance <= event.distance)
    if (closer) return
    const rect = gl.domElement.getBoundingClientRect()
    const x = event.nativeEvent.clientX - rect.left
    const y = event.nativeEvent.clientY - rect.top
    marqueeRef.current = { x0: x, y0: y, x1: x, y1: y }
  }

  const onPlaneClick = (event: ThreeEvent<MouseEvent>) => {
    if (wasDrag(event.nativeEvent)) return
    const state = builderStore.getState()
    const hit = hitAt(event.point)
    if (state.tool === 'housing') {
      if (state.draft?.tool === 'housing' && state.draft.b) return
      state.clickHousing(hit.x, hit.y)
      return
    }
    if (state.tool === 'via') {
      const onPart = viaOnPart(event)
      if (onPart) {
        state.addVia(onPart.at.x, onPart.at.y, onPart.at.z, !onPart.under, onPart.on)
        return
      }
      const at = viaOnHousing(event) ?? hit
      const seat = seatVia(at.x, at.y, at.z, state)
      state.addVia(seat.x, seat.y, seat.z)
      return
    }
    if (state.tool === 'trace') {
      const current = state.draft
      if (current?.tool !== 'trace') {
        state.clickTrace(hit.x, hit.y, hit.z)
        return
      }
      const end = orthoPoint(current, hit)
      const near = nearestContact(end.x, end.y, snapPoints, 0.5)
      state.clickTrace(end.x, end.y, near ? near.z : current.z)
      return
    }
    if (!event.shiftKey) state.select(null)
  }

  /** Press on an item: select it unless it already is, then a drag moves the selection. */
  const grab = (pick: Picked) => (event: ThreeEvent<PointerEvent>) => {
    if (tool !== 'select' || event.button !== 0) return
    event.stopPropagation()
    if (event.shiftKey) return
    const state = builderStore.getState()
    if (!state.isSelected(pick)) state.select(pick)
    if (pick.kind === 'part') {
      const part = state.parts.find((item) => item.id === pick.id)
      const pins = part ? partContacts(part) : []
      let best = pins[0]
      let bestD = Infinity
      for (const pin of pins) {
        const distance = Math.hypot(pin.x - event.point.x, pin.y - event.point.y)
        if (distance < bestD) {
          best = pin
          bestD = distance
        }
      }
      state.setSnapGrab(part && best ? { partId: part.id, lx: best.x - part.x, ly: best.y - part.y } : null)
    } else {
      state.setSnapGrab(null)
    }
    state.armHistory()
    const plane = new THREE.Plane(new THREE.Vector3(0, 0, 1), -event.point.z)
    dragRef.current = { plane, x: event.point.x, y: event.point.y, moved: false }
  }

  const pickClick = (pick: Picked) => (event: ThreeEvent<MouseEvent>) => {
    if (tool !== 'select' || wasDrag(event.nativeEvent)) return
    event.stopPropagation()
    builderStore.getState().select(pick, event.shiftKey)
  }

  const tracePreview = useMemo(() => {
    if (tool !== 'trace' || draft?.tool !== 'trace' || !hover) return null
    const end = orthoPoint(draft, hover)
    const near = nearestContact(end.x, end.y, snapPoints, 0.5)
    const built = traceRecord({ id: 'preview', x0: draft.x, y0: draft.y, z0: draft.z, x1: end.x, y1: end.y, z1: near ? near.z : draft.z }, contacts, traces, parts)
    return built.ok ? traceBox(built.part) : null
  }, [tool, draft, hover, contacts, snapPoints])

  const housingPreview = (() => {
    if (draft?.tool !== 'housing') return null
    const b = draft.b ?? (hover ? { x: hover.x, y: hover.y } : null)
    if (!b) return null
    const top = draft.b ? (liftHeight ?? 0.2) : 0.02
    return (
      <Box
        min={{ x: Math.min(draft.a.x, b.x), y: Math.min(draft.a.y, b.y), z: 0 }}
        max={{ x: Math.max(draft.a.x, b.x), y: Math.max(draft.a.y, b.y), z: top }}
        color="#d8c070"
        opacity={0.45}
      />
    )
  })()

  const dotPositions = useMemo(() => {
    const data = new Float32Array(dots.length * 3)
    dots.forEach((dot, index) => {
      data[index * 3] = dot.x
      data[index * 3 + 1] = dot.y
      data[index * 3 + 2] = dot.z
    })
    return data
  }, [dots])

  return (
    <>
      <BuilderGrid />
      <Bed showReach />
      <ambientLight intensity={0.7} />
      <directionalLight position={[80, -80, 160]} intensity={0.8} />
      {tray && <TrayMesh positions={tray.positions} />}
      {bodies.map((body) => {
        const pick: Picked = { kind: 'body', id: body.id }
        return (
          <BodyMesh
            key={body.id}
            body={body}
            userData={SHELL}
            raycast={raycastForTool}
            onPointerDown={(event) => {
              if (hitsItemInside(event)) return
              grab(pick)(event)
            }}
            onClick={(event) => {
              if (hitsItemInside(event)) return
              pickClick(pick)(event)
            }}
          >
            <meshStandardMaterial color={picked(pick) ? SELECTED : '#b4b4b4'} transparent opacity={picked(pick) ? 0.55 : 0.4} depthWrite={false} />
          </BodyMesh>
        )
      })}
      {housingPreview}
      {parts.map((part) => {
        const pick: Picked = { kind: 'part', id: part.id }
        return (
          <group key={part.id}>
            <PartBody
              part={part}
              userData={part.housing ? SHELL : PICKABLE}
              raycast={raycastForTool}
              onPointerDown={(event) => {
                if (part.housing && hitsItemInside(event)) return
                grab(pick)(event)
              }}
              onClick={(event) => {
                const state = builderStore.getState()
                if (state.contactFor === part.id && !wasDrag(event.nativeEvent)) {
                  event.stopPropagation()
                  state.addContactAt(part.id, event.point.x, event.point.y, event.point.z)
                  return
                }
                if (part.housing && hitsItemInside(event)) return
                pickClick(pick)(event)
              }}
            >
              {part.housing ? (
                <meshStandardMaterial key="housing" color={picked(pick) ? SELECTED : '#b4b4b4'} side={THREE.DoubleSide} transparent opacity={picked(pick) ? 0.55 : 0.4} depthWrite={false} />
              ) : (
                <meshStandardMaterial key="part" color={picked(pick) ? SELECTED : '#285ac8'} side={THREE.DoubleSide} />
              )}
            </PartBody>
            {partContacts(part).map((contact, index) => (
              // A contact that faces down is under its part, so it shines through. Otherwise it could not be found from above.
              <mesh key={index} position={[contact.x, contact.y, contact.z]} renderOrder={contact.side ? 5 : 0} raycast={() => undefined}>
                <sphereGeometry args={[0.45, 16, 12]} />
                <meshStandardMaterial color="#dc1e1e" depthTest={!contact.side} transparent={!!contact.side} />
              </mesh>
            ))}
          </group>
        )
      })}
      {traces.map((trace) => {
        const built = traceRecord(trace, contacts, traces, parts)
        if (!built.ok) return null
        const box = traceBox(built.part)
        const pick: Picked = { kind: 'trace', id: trace.id }
        const hitHeight = Math.max(box.height, 1.6)
        return (
          <group key={trace.id} position={[box.center.x, box.center.y, box.center.z + (hitHeight - box.height) / 2]} rotation={[0, 0, box.rotZ]}>
            <mesh
              userData={PICKABLE}
              raycast={raycastForTool}
              onPointerDown={(event) => {
                if (hitsTraceEnd(event)) return
                grab(pick)(event)
              }}
              onClick={(event) => {
                if (hitsTraceEnd(event)) return
                pickClick(pick)(event)
              }}
            >
              <boxGeometry args={[box.length, box.width, hitHeight]} />
              <meshBasicMaterial transparent opacity={0} depthWrite={false} />
            </mesh>
            <mesh position={[0, 0, -(hitHeight - box.height) / 2]} raycast={() => undefined}>
              <boxGeometry args={[box.length, box.width, box.height]} />
              <meshStandardMaterial color={picked(pick) ? SELECTED : '#dc5a28'} />
            </mesh>
          </group>
        )
      })}
      {traces.flatMap((trace) =>
        ([0, 1] as const).map((end) => {
          const pick: Picked = { kind: 'trace-end', id: trace.id, end }
          const at = end === 0 ? [trace.x0, trace.y0, trace.z0] : [trace.x1, trace.y1, trace.z1]
          return (
            <mesh
              key={`${trace.id}-end-${end}`}
              position={at as [number, number, number]}
              userData={TRACE_END}
              raycast={raycastForTool}
              onPointerDown={grab(pick)}
              onClick={pickClick(pick)}
            >
              <sphereGeometry args={[0.7, 16, 12]} />
              <meshStandardMaterial color={picked(pick) ? SELECTED : '#ffffff'} />
            </mesh>
          )
        }),
      )}
      {tracePreview && (
        <mesh position={[tracePreview.center.x, tracePreview.center.y, tracePreview.center.z]} rotation={[0, 0, tracePreview.rotZ]} raycast={() => undefined}>
          <boxGeometry args={[tracePreview.length, tracePreview.width, tracePreview.height]} />
          <meshStandardMaterial color="#dc5a28" transparent opacity={0.45} />
        </mesh>
      )}
      {draft?.tool === 'trace' && (
        <mesh position={[draft.x, draft.y, draft.z]} renderOrder={6} raycast={() => undefined}>
          <sphereGeometry args={[0.5, 16, 12]} />
          <meshStandardMaterial color="#ffffff" depthTest={false} transparent />
        </mesh>
      )}
      {vias.map((via) => {
        const pick: Picked = { kind: 'via', id: via.id }
        return (
          <mesh
            key={via.id}
            position={[via.x, via.y, viaTop(via) - VIA_HEIGHT / 2]}
            rotation={[Math.PI / 2, 0, 0]}
            userData={PICKABLE}
            raycast={raycastForTool}
            onPointerDown={grab(pick)}
            onClick={pickClick(pick)}
          >
            <cylinderGeometry args={[VIA_TOP_RADIUS, VIA_BOTTOM_RADIUS, VIA_HEIGHT, 24]} />
            <meshStandardMaterial color={picked(pick) ? SELECTED : '#c47a2c'} />
          </mesh>
        )
      })}
      {hover?.snapped && tool !== 'select' && (
        <mesh position={[hover.x, hover.y, hover.z]} renderOrder={6} raycast={() => undefined}>
          <sphereGeometry args={[0.7, 16, 12]} />
          <meshStandardMaterial color="#f2d15c" transparent opacity={0.8} depthTest={false} />
        </mesh>
      )}
      {dotPositions.length > 0 && (
        <points raycast={() => undefined}>
          <bufferGeometry>
            <bufferAttribute attach="attributes-position" args={[dotPositions, 3]} />
          </bufferGeometry>
          <pointsMaterial color="#d0d0d0" size={3} sizeAttenuation={false} />
        </points>
      )}
      <Backdrop onDown={onEmptyDown} />
      <mesh position={[135, 135, planeZ]} onPointerMove={onPlaneMove} onPointerDown={onEmptyDown} onClick={onPlaneClick}>
        <planeGeometry args={[900, 900]} />
        {/* The drawing tools also work when the view looks up from below. */}
        <meshBasicMaterial transparent opacity={0} depthWrite={false} side={tool === 'select' ? THREE.FrontSide : THREE.DoubleSide} />
      </mesh>
      <OrbitControls
        makeDefault
        target={[10, 6, 1.5]}
        mouseButtons={{ LEFT: tool === 'select' ? NO_BUTTON : THREE.MOUSE.ROTATE, MIDDLE: THREE.MOUSE.PAN, RIGHT: THREE.MOUSE.ROTATE }}
      />
    </>
  )
}

export default function BuilderScene() {
  const [marquee, setMarquee] = useState<Marquee | null>(null)
  return (
    <div className="builder-canvas" onContextMenu={(event) => event.preventDefault()}>
      <Canvas camera={{ position: [10, -22, 24], fov: 40, near: 0.1, far: 5000 }}>
        <BuilderWorld onMarquee={setMarquee} />
      </Canvas>
      <MarqueeBox rect={marquee} />
    </div>
  )
}
