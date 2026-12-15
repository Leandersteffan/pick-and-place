import { describe, expect, it } from 'vitest'
import { validateSpec } from '../schema/validate'
import { builderStore } from './builderStore'
import { compileProject } from './compileProject'
import { compileSpec, partContacts, traceRecord, type Body, type Design, type Placement } from './design'
import { libraryPart } from './library'
import { activateModule, buildModule, contactOnTopFace, deactivateModule, moduleFromStl, moduleJson, moduleKind, parseModuleJson, settleModule, topContactAt } from './modules'
import { moduleStore } from './moduleStore'
import { boxStl, pocketCutters } from './slice'

describe('module build and settle', () => {
  it('settles the body centre over the origin and the bottom on Z=0', () => {
    const module = buildModule(
      'Settle',
      { x0: 0, y0: 0, z0: 0, x1: 10, y1: 6, z1: 2 },
      [
        { x: 1, y: 3, z: 2 },
        { x: 9, y: 3, z: 2 },
      ],
    )
    expect(module.box).toEqual([-5, -3, 0, 5, 3, 2])
    expect(module.contacts).toEqual([
      [-4, 0, 2],
      [4, 0, 2],
    ])
    expect(moduleKind(module.contacts)).toBe('pcb')
    expect(module.bodyStlB64.length).toBeGreaterThan(0)
    expect(module.bodyStlB64).toBe(module.subtractStlB64)
  })

  it('is a print when it has no contacts', () => {
    const module = buildModule('Blank', { x0: 2, y0: 2, z0: 0, x1: 8, y1: 5, z1: 1 }, [])
    expect(moduleKind(module.contacts)).toBe('print')
  })
})

describe('module in the builder', () => {
  function placed(libraryId: string): Design {
    return {
      bodies: [{ id: 'h', x0: 0, y0: 0, z0: 0, x1: 20, y1: 12, z1: 3, radius: 0 }],
      groups: [],
      parts: [{ id: 'p', libraryId, x: 10, y: 6, z: 0 } as Placement],
      traces: [],
      vias: [],
    }
  }

  it('compiles a saved pcb module like a built-in, with prinjection and a body mesh', () => {
    const module = buildModule(
      'LedPcb',
      { x0: 0, y0: 0, z0: 0, x1: 10, y1: 6, z1: 2 },
      [
        { x: 1, y: 3, z: 2 },
        { x: 9, y: 3, z: 2 },
      ],
    )
    activateModule(module)
    try {
      expect(libraryPart('LedPcb')?.kind).toBe('pcb')

      const compiled = compileSpec(placed('LedPcb'))
      expect(compiled.ok).toBe(true)
      if (!compiled.ok) return
      const part = compiled.spec.parts[0]
      expect(part.type).toBe('pcb')
      if (part.type !== 'pcb') return
      expect(part.size).toEqual({ x: 10, y: 6, z: 2 })
      expect(part.pause_layer).toBe(11)
      expect(part.prinjection).toHaveLength(2)
      expect(part.mesh).toBe('part-0.stl')

      const project = compileProject(placed('LedPcb'))
      expect(project.ok).toBe(true)
      if (!project.ok) return
      expect(project.project.files['part-0.stl']?.byteLength).toBeGreaterThan(80)
      expect(validateSpec(project.project.spec).valid).toBe(true)
    } finally {
      deactivateModule('LedPcb')
    }
  })

  it('gives Slice a subtract cutter for the placed module', async () => {
    const module = buildModule('CutMod', { x0: 0, y0: 0, z0: 0, x1: 8, y1: 4, z1: 2 }, [])
    activateModule(module)
    try {
      const design = placed('CutMod')
      const project = compileProject(design)
      expect(project.ok).toBe(true)
      if (!project.ok) return
      const cutters = await pocketCutters(design, project.project)
      expect(Array.isArray(cutters)).toBe(true)
      if (typeof cutters === 'string') return
      expect(cutters.some((cutter) => cutter.name.startsWith('CutMod-'))).toBe(true)
    } finally {
      deactivateModule('CutMod')
    }
  })

  it('round-trips through the JSON file', () => {
    const module = buildModule('LedPcb', { x0: 0, y0: 0, z0: 0, x1: 10, y1: 6, z1: 2 }, [{ x: 1, y: 3, z: 2 }])
    const back = parseModuleJson(moduleJson(module))
    expect(typeof back).not.toBe('string')
    if (typeof back === 'string') return
    expect(back).toEqual(module)
    expect(parseModuleJson('nope')).toBe('That file is not a module.')
  })

  it('lifts a trace that ends on a module contact and tamps it', () => {
    const module = buildModule('LedPcb', { x0: 0, y0: 0, z0: 0, x1: 10, y1: 6, z1: 2 }, [{ x: 1, y: 3, z: 2 }])
    activateModule(module)
    try {
      const placed = { id: 'p', libraryId: 'LedPcb', x: 10, y: 6, z: 0 }
      const [contact] = partContacts(placed)
      const built = traceRecord(
        { id: 't', x0: contact.x, y0: contact.y, z0: contact.z, x1: contact.x, y1: contact.y + 10, z1: contact.z },
        partContacts(placed),
      )
      expect(built.ok).toBe(true)
      if (!built.ok) return
      expect(built.part.place.z).toBeCloseTo(contact.z + 0.2, 6)
      expect(built.part.tamps?.some((tamp) => tamp.type === 3)).toBe(true)
    } finally {
      deactivateModule('LedPcb')
    }
  })

  it('puts a click on the body top, undoes it, and prints the trace 0.2 mm above', () => {
    const bodies: Body[] = [{ id: 'b', x0: 0, y0: 0, z0: 0, x1: 10, y1: 6, z1: 2, radius: 0 }]
    expect(topContactAt(bodies, 2, 3)).toEqual({ x: 2, y: 3, z: 2 })
    expect(topContactAt(bodies, 20, 20)).toBeNull()
    moduleStore.setState({ bodies, contacts: [], past: [], future: [], selection: [] })
    moduleStore.getState().placeContact(2, 3)
    expect(moduleStore.getState().contacts).toEqual([{ x: 2, y: 3, z: 2 }])
    moduleStore.getState().placeContact(20, 20)
    expect(moduleStore.getState().contacts).toHaveLength(1)
    moduleStore.getState().undo()
    expect(moduleStore.getState().contacts).toEqual([])
    moduleStore.getState().redo()
    const [contact] = moduleStore.getState().contacts
    const built = traceRecord(
      { id: 't', x0: contact.x, y0: contact.y, z0: contact.z, x1: contact.x, y1: contact.y + 8, z1: contact.z },
      [contact],
    )
    expect(built.ok).toBe(true)
    if (!built.ok) return
    expect(built.part.place.z).toBeCloseTo(2.2, 6)
  })

  it('refuses an empty name and a built-in name', () => {
    const bodies: Body[] = [{ id: 'b', x0: 0, y0: 0, z0: 0, x1: 4, y1: 4, z1: 2, radius: 0 }]
    moduleStore.setState({ bodies, name: '   ', contacts: [] })
    void moduleStore.getState().save()
    expect(moduleStore.getState().message).toBe('Type a name for the module.')
    moduleStore.setState({ bodies, name: 'Sequin', contacts: [] })
    void moduleStore.getState().save()
    expect(moduleStore.getState().message).toContain('built-in')
    expect(libraryPart('Sequin')?.file).toBe('Sequin.3dm')
  })

  it('groups two stacked bodies, moves both, and settles to a combined bottom of 0', () => {
    const small: Body = { id: 'small', x0: 0, y0: 0, z0: 0, x1: 4, y1: 4, z1: 1, radius: 0 }
    const big: Body = { id: 'big', x0: -2, y0: -2, z0: 1, x1: 6, y1: 6, z1: 2, radius: 0 }
    moduleStore.setState({ bodies: [small, big], groups: [], selection: [], contacts: [] })
    moduleStore.getState().selectBody('small')
    moduleStore.getState().selectBody('big', true)
    moduleStore.getState().group()
    moduleStore.getState().selectBody('small')
    moduleStore.getState().moveSelection(1, 2, 0.2)
    const moved = moduleStore.getState().bodies
    expect(moved[0]).toMatchObject({ x0: 1, y0: 2, z0: 0.2 })
    expect(moved[1]).toMatchObject({ x0: -1, y0: 0, z0: 1.2 })
    const settled = settleModule(moved, [])
    expect(settled.box[2]).toBe(0)
    expect(Math.min(...settled.bodies.map((b) => b.z0))).toBe(0)
  })

  it('refuses a contact that is off every top face', () => {
    const bodies: Body[] = [
      { id: 'a', x0: 0, y0: 0, z0: 0, x1: 4, y1: 4, z1: 1, radius: 0 },
      { id: 'b', x0: 0, y0: 0, z0: 1, x1: 8, y1: 8, z1: 2, radius: 0 },
    ]
    expect(contactOnTopFace({ x: 4, y: 4, z: 2 }, bodies)).toBe(true)
    expect(contactOnTopFace({ x: 20, y: 20, z: 2 }, bodies)).toBe(false)
    moduleStore.setState({ bodies, groups: [], selection: [], contacts: [{ x: 20, y: 20, z: 2 }], name: 'OffTop' })
    void moduleStore.getState().save()
    expect(moduleStore.getState().message).toContain('top face')
    expect(libraryPart('OffTop')).toBeUndefined()
  })

  it('stores an imported STL under its file name so it can be placed', () => {
    const id = moduleStore.getState().importStl('Widget.stl', boxStl(0, 0, 0, 4, 6, 2))
    expect(id).toBe('Widget')
    builderStore.getState().clear()
    builderStore.getState().placePart(id ?? '')
    expect(builderStore.getState().parts.map((part) => part.libraryId)).toEqual(['Widget'])
    expect(builderStore.getState().message).toContain('no contacts')
    builderStore.getState().clear()
  })

  it('imports an STL as a part with no contacts, bottom on Z=0', () => {
    const parsed = moduleFromStl('Blob', boxStl(10, 20, 5, 12, 24, 8))
    expect(typeof parsed).not.toBe('string')
    if (typeof parsed === 'string') return
    expect(parsed.contacts).toEqual([])
    expect(parsed.box[2]).toBe(0)
    expect(parsed.box[5]).toBeCloseTo(3)
    expect(parsed.box[0]).toBeCloseTo(-1)
    expect(parsed.box[1]).toBeCloseTo(-2)
  })

  it('forgets a deleted module', () => {
    const module = buildModule('Gone', { x0: 0, y0: 0, z0: 0, x1: 4, y1: 4, z1: 1 }, [])
    activateModule(module)
    expect(libraryPart('Gone')).toBeDefined()
    deactivateModule('Gone')
    expect(libraryPart('Gone')).toBeUndefined()
  })
})
