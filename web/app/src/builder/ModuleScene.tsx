// The module drawing surface, Z up, like the builder: right drag orbits,
// Shift + right drag or middle drag pans, the wheel zooms, and a left drag
// orbits too, except with Select on, where it is a selection window. A left
// click on empty space draws a body corner or places a contact; a click on a
// body selects it, Shift-click adds. With Select on, a contact can be clicked too. An imported mesh is
// selected the same way, and a drag moves it in X and Y. A body is two base
// corners then a typed height, like Rhino's box, and Draw body adds another one.
import { OrbitControls } from '@react-three/drei'
import { Canvas, type ThreeEvent, useThree } from '@react-three/fiber'
import { useEffect, useMemo, useRef, useState } from 'react'
import * as THREE from 'three'
import { useStore } from 'zustand'
import type { Vec3 } from '../model/spec'
import { readStl } from '../io/stl'
import Bed from '../scene/Bed'
import BuilderGrid from './BuilderGrid'
import type { Body } from './design'
import { base64ToBytes } from '../backend/client'
import { contactPick, IMPORTED, moduleStore, type Imported } from './moduleStore'
import { topContactAt } from './modules'
import { Backdrop, DRAG_PX, isDrag, MarqueeBox, windowPicks, type Marquee } from './selectWindow'
import { bodyStl } from './slice'

function Box({ min, max, color, opacity = 1 }: { min: Vec3; max: Vec3; color: string; opacity?: number }) {
  const sx = Math.max(0.02, Math.abs(max.x - min.x))
  const sy = Math.max(0.02, Math.abs(max.y - min.y))
  const sz = Math.max(0.02, Math.abs(max.z - min.z))
  return (
    <mesh position={[(min.x + max.x) / 2, (min.y + max.y) / 2, (min.z + max.z) / 2]} raycast={() => undefined}>
      <boxGeometry args={[sx, sy, sz]} />
      <meshStandardMaterial color={color} transparent={opacity < 1} opacity={opacity} depthWrite={opacity >= 1} side={THREE.DoubleSide} />
    </mesh>
  )
}

/** A drawn body, selectable, rounded when it has a corner radius. */
function ModBody({ body, selected, onSelect }: { body: Body; selected: boolean; onSelect: (event: ThreeEvent<MouseEvent>) => void }) {
  const geometry = useMemo(() => {
    if (!(body.radius > 0)) return null
    const made = new THREE.BufferGeometry()
    made.setAttribute('position', new THREE.BufferAttribute(readStl(bodyStl(body)).positions, 3))
    made.computeVertexNormals()
    return made
  }, [body.x0, body.y0, body.z0, body.x1, body.y1, body.z1, body.radius])
  useEffect(() => () => geometry?.dispose(), [geometry])
  const color = selected ? '#ffd21f' : '#285ac8'
  const material = <meshStandardMaterial color={color} transparent opacity={0.55} side={THREE.DoubleSide} depthWrite={false} />
  if (geometry) {
    return (
      <mesh geometry={geometry} onClick={onSelect}>
        {material}
      </mesh>
    )
  }
  return (
    <mesh position={[(body.x0 + body.x1) / 2, (body.y0 + body.y1) / 2, (body.z0 + body.z1) / 2]} onClick={onSelect}>
      <boxGeometry args={[Math.abs(body.x1 - body.x0), Math.abs(body.y1 - body.y0), Math.abs(body.z1 - body.z0)]} />
      {material}
    </mesh>
  )
}

function ImportedMesh({
  imported,
  selected,
  onDown,
  onClick,
}: {
  imported: Imported
  selected: boolean
  onDown: (event: ThreeEvent<PointerEvent>) => void
  onClick: (event: ThreeEvent<MouseEvent>) => void
}) {
  const stlB64 = imported.bodyStlB64
  const geometry = useMemo(() => {
    const made = new THREE.BufferGeometry()
    made.setAttribute('position', new THREE.BufferAttribute(readStl(base64ToBytes(stlB64)).positions, 3))
    made.computeVertexNormals()
    return made
  }, [stlB64])
  useEffect(() => () => geometry.dispose(), [geometry])
  return (
    <mesh geometry={geometry} position={[imported.x, imported.y, imported.z]} onPointerDown={onDown} onClick={onClick}>
      <meshStandardMaterial color={selected ? '#ffd21f' : '#285ac8'} transparent opacity={0.55} side={THREE.DoubleSide} depthWrite={false} />
    </mesh>
  )
}

const CONTACT_R = 0.45

/** The box of everything that can be selected here, for the selection window. */
export function moduleBoxes(bodies: readonly Body[], imported: Imported | null, contacts: readonly Vec3[] = []): { pick: string; min: Vec3; max: Vec3 }[] {
  const boxes = bodies.map((body) => ({
    pick: body.id,
    min: { x: Math.min(body.x0, body.x1), y: Math.min(body.y0, body.y1), z: Math.min(body.z0, body.z1) },
    max: { x: Math.max(body.x0, body.x1), y: Math.max(body.y0, body.y1), z: Math.max(body.z0, body.z1) },
  }))
  if (imported) {
    const { box, x, y, z } = imported
    boxes.push({ pick: IMPORTED, min: { x: box[0] + x, y: box[1] + y, z: box[2] + z }, max: { x: box[3] + x, y: box[4] + y, z: box[5] + z } })
  }
  contacts.forEach((contact, index) => {
    const x = contact.x + (imported?.x ?? 0)
    const y = contact.y + (imported?.y ?? 0)
    const z = contact.z + (imported?.z ?? 0)
    boxes.push({
      pick: contactPick(index),
      min: { x: x - CONTACT_R, y: y - CONTACT_R, z: z - CONTACT_R },
      max: { x: x + CONTACT_R, y: y + CONTACT_R, z: z + CONTACT_R },
    })
  })
  return boxes
}

function ModuleWorld({ onMarquee }: { onMarquee: (rect: Marquee | null) => void }) {
  const bodies = useStore(moduleStore, (s) => s.bodies)
  const contacts = useStore(moduleStore, (s) => s.contacts)
  const selection = useStore(moduleStore, (s) => s.selection)
  const tool = useStore(moduleStore, (s) => s.tool)
  const draft = useStore(moduleStore, (s) => s.draft)
  const imported = useStore(moduleStore, (s) => s.imported)
  const { gl, camera } = useThree()
  const [hover, setHover] = useState<{ x: number; y: number } | null>(null)
  const downAt = useRef<{ x: number; y: number } | null>(null)
  const dragRef = useRef<{ plane: THREE.Plane; x: number; y: number; moved: boolean } | null>(null)
  const marqueeRef = useRef<Marquee | null>(null)

  useEffect(() => {
    const el = gl.domElement
    const down = (event: PointerEvent) => {
      downAt.current = { x: event.clientX, y: event.clientY }
    }
    const move = (event: PointerEvent) => {
      const box = marqueeRef.current
      if (box) {
        const at = el.getBoundingClientRect()
        box.x1 = event.clientX - at.left
        box.y1 = event.clientY - at.top
        if (isDrag(box)) onMarquee({ ...box })
        return
      }
      const drag = dragRef.current
      if (!drag || (!drag.moved && !wasDrag(event))) return
      drag.moved = true
      const rect = el.getBoundingClientRect()
      const ray = new THREE.Raycaster()
      ray.setFromCamera(
        new THREE.Vector2(((event.clientX - rect.left) / rect.width) * 2 - 1, -((event.clientY - rect.top) / rect.height) * 2 + 1),
        camera,
      )
      const point = ray.ray.intersectPlane(drag.plane, new THREE.Vector3())
      if (point) moduleStore.getState().dragImported(point.x - drag.x, point.y - drag.y)
    }
    const up = (event: PointerEvent) => {
      const box = marqueeRef.current
      if (box) {
        marqueeRef.current = null
        onMarquee(null)
        if (!isDrag(box)) return
        const at = el.getBoundingClientRect()
        const state = moduleStore.getState()
        state.selectMany(windowPicks(box, camera, at.width, at.height, moduleBoxes(state.bodies, state.imported, state.contacts)), event.shiftKey)
        return
      }
      if (!dragRef.current) return
      dragRef.current = null
      moduleStore.getState().endDrag()
    }
    el.addEventListener('pointerdown', down)
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', up)
    return () => {
      el.removeEventListener('pointerdown', down)
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', up)
    }
  }, [gl, camera, onMarquee])

  const wasDrag = (event: MouseEvent) => {
    const start = downAt.current
    return start !== null && Math.hypot(event.clientX - start.x, event.clientY - start.y) > DRAG_PX
  }

  /** Press on the imported mesh with Select on: it is selected, and a drag moves it. */
  const grabImported = (event: ThreeEvent<PointerEvent>) => {
    const state = moduleStore.getState()
    if (state.tool !== 'select' || event.button !== 0) return
    event.stopPropagation()
    state.selectBody(IMPORTED)
    state.armDrag()
    dragRef.current = { plane: new THREE.Plane(new THREE.Vector3(0, 0, 1), -event.point.z), x: event.point.x, y: event.point.y, moved: false }
  }

  /** Press anywhere but on the imported mesh with Select on: a selection window starts. A drawn body is moved by numbers, so a window can start on it too. */
  const startWindow = (event: ThreeEvent<PointerEvent>) => {
    if (moduleStore.getState().tool !== 'select' || event.button !== 0 || dragRef.current) return
    const at = gl.domElement.getBoundingClientRect()
    const x = event.nativeEvent.clientX - at.left
    const y = event.nativeEvent.clientY - at.top
    marqueeRef.current = { x0: x, y0: y, x1: x, y1: y }
  }

  const onPlaneMove = (event: ThreeEvent<PointerEvent>) => {
    setHover({ x: event.point.x, y: event.point.y })
  }

  const onPlaneClick = (event: ThreeEvent<MouseEvent>) => {
    if (wasDrag(event.nativeEvent)) return
    const state = moduleStore.getState()
    if (state.tool === 'body') state.clickBody(event.point.x, event.point.y)
    else if (state.tool === 'contact' && state.imported) state.placeImportedContact(event.point.x, event.point.y, event.point.z)
    else if (state.tool === 'contact') state.placeContact(event.point.x, event.point.y)
    else state.selectBody(null)
  }

  const selectBody = (id: string) => (event: ThreeEvent<MouseEvent>) => {
    if (wasDrag(event.nativeEvent)) return
    const state = moduleStore.getState()
    // A contact click lands on the top face. It does not select the body.
    if (state.tool === 'contact') {
      event.stopPropagation()
      state.placeContact(event.point.x, event.point.y)
      return
    }
    // While drawing a body the first click sets a corner, so do not steal it for selection.
    if (state.tool === 'body' && state.draft) return
    event.stopPropagation()
    state.selectBody(id, event.shiftKey)
  }

  // While drawing the base, the second corner follows the cursor until it is clicked.
  const bodyPreview = (() => {
    if (tool !== 'body' || !draft) return null
    const b = draft.b ?? hover
    if (!b) return null
    return (
      <Box
        min={{ x: Math.min(draft.a.x, b.x), y: Math.min(draft.a.y, b.y), z: 0 }}
        max={{ x: Math.max(draft.a.x, b.x), y: Math.max(draft.a.y, b.y), z: draft.b ? 0.2 : 0.02 }}
        color="#d8c070"
        opacity={0.45}
      />
    )
  })()

  return (
    <>
      <BuilderGrid />
      <Bed showReach />
      <ambientLight intensity={0.7} />
      <directionalLight position={[80, -80, 160]} intensity={0.8} />
      {imported && (
        <ImportedMesh
          imported={imported}
          selected={selection.includes(IMPORTED)}
          onDown={grabImported}
          onClick={(event) => {
            const state = moduleStore.getState()
            // The press already selected it, so this click must not reach the bed and clear that.
            if (state.tool === 'select') event.stopPropagation()
            if (state.tool !== 'contact' || wasDrag(event.nativeEvent)) return
            event.stopPropagation()
            state.placeImportedContact(event.point.x, event.point.y, event.point.z)
          }}
        />
      )}
      {bodies.map((body) => (
        <ModBody key={body.id} body={body} selected={selection.includes(body.id)} onSelect={selectBody(body.id)} />
      ))}
      {contacts.map((contact, index) => (
        <mesh
          key={index}
          position={[contact.x + (imported?.x ?? 0), contact.y + (imported?.y ?? 0), contact.z + (imported?.z ?? 0)]}
          raycast={tool === 'select' ? THREE.Mesh.prototype.raycast : () => undefined}
          onPointerDown={(event) => event.stopPropagation()}
          onClick={(event) => {
            event.stopPropagation()
            if (!wasDrag(event.nativeEvent)) moduleStore.getState().selectBody(contactPick(index), event.shiftKey)
          }}
        >
          <sphereGeometry args={[CONTACT_R, 16, 12]} />
          <meshStandardMaterial color={selection.includes(contactPick(index)) ? '#ffd21f' : '#dc1e1e'} />
        </mesh>
      ))}
      {bodyPreview}
      {tool === 'contact' && hover && topContactAt(bodies, hover.x, hover.y) && (
        <mesh position={[hover.x, hover.y, topContactAt(bodies, hover.x, hover.y)!.z]} raycast={() => undefined}>
          <sphereGeometry args={[0.5, 16, 12]} />
          <meshStandardMaterial color="#f2d15c" transparent opacity={0.7} />
        </mesh>
      )}
      <Backdrop onDown={startWindow} />
      <mesh position={[135, 135, 0]} onPointerMove={onPlaneMove} onClick={onPlaneClick}>
        <planeGeometry args={[900, 900]} />
        <meshBasicMaterial transparent opacity={0} depthWrite={false} />
      </mesh>
      <OrbitControls
        makeDefault
        target={[10, 6, 1.5]}
        mouseButtons={{ LEFT: tool === 'select' ? (-1 as THREE.MOUSE) : THREE.MOUSE.ROTATE, MIDDLE: THREE.MOUSE.PAN, RIGHT: THREE.MOUSE.ROTATE }}
      />
    </>
  )
}

export default function ModuleScene() {
  const [marquee, setMarquee] = useState<Marquee | null>(null)
  return (
    <div className="builder-canvas" onContextMenu={(event) => event.preventDefault()}>
      <Canvas camera={{ position: [10, -22, 24], fov: 40, near: 0.1, far: 5000 }}>
        <ModuleWorld onMarquee={setMarquee} />
      </Canvas>
      <MarqueeBox rect={marquee} />
    </div>
  )
}
