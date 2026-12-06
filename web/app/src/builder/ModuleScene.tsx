// The module drawing surface, Z up, like the builder: right drag orbits,
// Shift + right drag or middle drag pans, the wheel zooms, and a left drag
// orbits too. A left click on empty space draws a body corner or places a
// contact; a click on a body selects it, Shift-click adds. A body is two base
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
import { moduleStore } from './moduleStore'
import { topContactAt } from './modules'
import { bodyStl } from './slice'

const DRAG_PX = 5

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

function ModuleWorld() {
  const bodies = useStore(moduleStore, (s) => s.bodies)
  const contacts = useStore(moduleStore, (s) => s.contacts)
  const selection = useStore(moduleStore, (s) => s.selection)
  const tool = useStore(moduleStore, (s) => s.tool)
  const draft = useStore(moduleStore, (s) => s.draft)
  const { gl } = useThree()
  const [hover, setHover] = useState<{ x: number; y: number } | null>(null)
  const downAt = useRef<{ x: number; y: number } | null>(null)

  useEffect(() => {
    const el = gl.domElement
    const down = (event: PointerEvent) => {
      downAt.current = { x: event.clientX, y: event.clientY }
    }
    el.addEventListener('pointerdown', down)
    return () => el.removeEventListener('pointerdown', down)
  }, [gl])

  const wasDrag = (event: MouseEvent) => {
    const start = downAt.current
    return start !== null && Math.hypot(event.clientX - start.x, event.clientY - start.y) > DRAG_PX
  }

  const onPlaneMove = (event: ThreeEvent<PointerEvent>) => {
    setHover({ x: event.point.x, y: event.point.y })
  }

  const onPlaneClick = (event: ThreeEvent<MouseEvent>) => {
    if (wasDrag(event.nativeEvent)) return
    const state = moduleStore.getState()
    if (state.tool === 'body') state.clickBody(event.point.x, event.point.y)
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
      {bodies.map((body) => (
        <ModBody key={body.id} body={body} selected={selection.includes(body.id)} onSelect={selectBody(body.id)} />
      ))}
      {contacts.map((contact, index) => (
        <mesh key={index} position={[contact.x, contact.y, contact.z]} raycast={() => undefined}>
          <sphereGeometry args={[0.45, 16, 12]} />
          <meshStandardMaterial color="#dc1e1e" />
        </mesh>
      ))}
      {bodyPreview}
      {tool === 'contact' && hover && topContactAt(bodies, hover.x, hover.y) && (
        <mesh position={[hover.x, hover.y, topContactAt(bodies, hover.x, hover.y)!.z]} raycast={() => undefined}>
          <sphereGeometry args={[0.5, 16, 12]} />
          <meshStandardMaterial color="#f2d15c" transparent opacity={0.7} />
        </mesh>
      )}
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
  return (
    <div className="builder-canvas" onContextMenu={(event) => event.preventDefault()}>
      <Canvas camera={{ position: [10, -22, 24], fov: 40, near: 0.1, far: 5000 }}>
        <ModuleWorld />
      </Canvas>
    </div>
  )
}
