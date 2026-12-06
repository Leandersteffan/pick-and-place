// The Rhino slice of 19 Nov 2026, drawn again in the builder. The spec has to
// match the one Rhino wrote, and the files written to builder/ are what
// web/server/tests/test_builder_matches_rhino.py cuts, slices, and compares.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import type { ComponentPart, Spec, TracePart, Vec3 } from '../model/spec'
import { compileProject } from './compileProject'
import { compileSpec, partContacts, type Design } from './design'
import { preloadLibraryMesh } from './libraryMeshes'
import { pocketCutters } from './slice'

const FIXTURE = new URL('../../../fixtures/rhino-2026-11-19/', import.meta.url)
const OUT = new URL('builder/', FIXTURE)
const MESHES = new URL('./meshes/', import.meta.url)
const TOL = 0.02

const rhino = JSON.parse(readFileSync(new URL('spec.json', FIXTURE), 'utf-8')) as Spec

const sequin = { id: 'sequin', libraryId: 'Sequin' as const, x: 11.592934, y: 13.570819, z: 0 }
const [left, right] = partContacts(sequin)
const FAR_Y = 21.141582

export const RHINO_DESIGN: Design = {
  bodies: [{ id: 'h', x0: 5.809, y0: 10.4608, z0: 0, x1: 17.3661, y1: 17.9647, z1: 3.0658, radius: 0 }],
  groups: [],
  parts: [sequin],
  traces: [
    { id: 't1', x0: right.x, y0: right.y, z0: right.z, x1: right.x, y1: FAR_Y, z1: right.z },
    { id: 't2', x0: left.x, y0: left.y, z0: left.z, x1: left.x, y1: FAR_Y, z1: left.z },
  ],
  vias: [],
}

function near(actual: Vec3, expected: Vec3, label: string) {
  for (const axis of ['x', 'y', 'z'] as const) {
    expect(Math.abs(actual[axis] - expected[axis]), `${label}.${axis}`).toBeLessThan(TOL)
  }
}

function writeIfChanged(url: URL, bytes: Uint8Array | string) {
  const data = typeof bytes === 'string' ? new TextEncoder().encode(bytes) : bytes
  if (existsSync(url)) {
    const old = readFileSync(url)
    if (old.length === data.length && old.every((b, i) => b === data[i])) return
  }
  writeFileSync(url, data)
}

describe('the builder draws the Rhino slice of 19 Nov 2026', () => {
  it('writes the same spec Rhino wrote', () => {
    const built = compileSpec(RHINO_DESIGN)
    expect(built.ok).toBe(true)
    if (!built.ok) return
    const ours = built.spec.parts
    expect(ours.map((p) => p.type)).toEqual(rhino.parts.map((p) => p.type))
    rhino.parts.forEach((theirs, index) => {
      const mine = ours[index]
      const label = `part ${index + 1}`
      expect(mine.pause_layer, `${label} pause layer`).toBe(theirs.pause_layer)
      near(mine.place, theirs.place, `${label} place`)
      if (theirs.type === 'trace_cloth' || theirs.type === 'trace_braid') {
        const a = mine as TracePart
        expect(a.horizontal).toBe(theirs.horizontal)
        expect(a.width).toBe(theirs.width)
        expect(a.height).toBe(theirs.height)
        expect(Math.abs(a.length - theirs.length)).toBeLessThan(TOL)
        near(a.line_from, theirs.line_from, `${label} line_from`)
        near(a.line_to, theirs.line_to, `${label} line_to`)
        expect(a.tamps?.map((t) => t.type)).toEqual(theirs.tamps?.map((t) => t.type))
        theirs.tamps?.forEach((tamp, n) => near(a.tamps![n], tamp, `${label} tamp ${n + 1}`))
      } else {
        const a = mine as ComponentPart
        const b = theirs as ComponentPart
        expect(a.mesh).toBe(b.mesh)
        expect(a.tray_offset).toBe(b.tray_offset)
        near(a.size, b.size, `${label} size`)
        near(a.bbox_center, b.bbox_center, `${label} bbox_center`)
        near(a.bbox_min, b.bbox_min, `${label} bbox_min`)
        expect(a.prinjection?.length).toBe(b.prinjection?.length)
        b.prinjection?.forEach((hole, n) => {
          const match = a.prinjection!.reduce((best, p) => (Math.hypot(p.x - hole.x, p.y - hole.y) < Math.hypot(best.x - hole.x, best.y - hole.y) ? p : best))
          near(match, hole, `${label} hole ${n + 1}`)
        })
      }
    })
  })

  it('writes the housing, the part, and the pocket cutters for the server test', async () => {
    for (const kind of ['body', 'subtract'] as const) {
      const name = kind === 'body' ? 'Sequin.stl' : 'Sequin-subtract.stl'
      preloadLibraryMesh('Sequin', kind, new Uint8Array(readFileSync(new URL(name, MESHES))))
    }
    const compiled = compileProject(RHINO_DESIGN)
    expect(compiled.ok).toBe(true)
    if (!compiled.ok) return
    const { project } = compiled
    const cutters = await pocketCutters(RHINO_DESIGN, project)
    expect(typeof cutters).not.toBe('string')
    if (typeof cutters === 'string') return
    expect(cutters.map((c) => c.name)).toEqual(['groove-0.stl', 'groove-1.stl', 'Sequin-sequin.stl'])
    mkdirSync(new URL('cutters/', OUT), { recursive: true })
    writeIfChanged(new URL('spec.json', OUT), JSON.stringify(project.spec, null, 2) + '\n')
    for (const [name, bytes] of Object.entries(project.files)) writeIfChanged(new URL(name, OUT), bytes)
    for (const cutter of cutters) writeIfChanged(new URL(`cutters/${cutter.name}`, OUT), cutter.bytes)
    expect(existsSync(new URL('part-2.stl', OUT))).toBe(true)
  })
})
