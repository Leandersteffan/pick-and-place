import { describe, expect, it } from 'vitest'
import { validateSpec } from '../schema/validate'
import { builderStore } from './builderStore'
import { compileProject } from './compileProject'
import { compileSpec, partContacts, traceRecord, type Body, type Design, type Placement } from './design'
import { libraryPart } from './library'
import { activateModule, buildModule, contactOnTopFace, deactivateModule, loadStoredModules, moduleFromStl, moduleJson, moduleKind, parseModuleJson, persistModules, settleModule, topContactAt } from './modules'
import { IMPORTED, moduleStore } from './moduleStore'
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

  it('imports an STL as a placed part', () => {
    const id = moduleStore.getState().importStl('Pad.stl', boxStl(0, 0, 0, 6, 4, 2), false)
    expect(id).toBe('Pad')
    builderStore.getState().clear()
    builderStore.getState().placePart(id ?? '')
    expect(builderStore.getState().parts[0]?.housing).toBeUndefined()
    expect(compileSpec({
      bodies: [{ id: 'h', x0: 0, y0: 0, z0: 0, x1: 20, y1: 12, z1: 3, radius: 0 }],
      groups: [],
      parts: builderStore.getState().parts,
      traces: [],
      vias: [],
    }).ok).toBe(true)
    builderStore.getState().clear()
    moduleStore.getState().remove('Pad')
  })

  it('imports an STL as the housing and leaves it out of the pick list', () => {
    const id = moduleStore.getState().importStl('Case.stl', boxStl(0, 0, 0, 20, 12, 3), true)
    expect(id).toBe('Case')
    expect(moduleStore.getState().saved.find((module) => module.id === 'Case')?.housing).toBe(true)
    builderStore.getState().clear()
    builderStore.getState().placePart(id ?? '')
    expect(builderStore.getState().parts[0]?.housing).toBe(true)
    const compiled = compileSpec({
      bodies: [],
      groups: [],
      parts: builderStore.getState().parts,
      traces: [],
      vias: [],
    })
    expect(compiled.ok).toBe(true)
    if (compiled.ok) expect(compiled.spec.parts).toEqual([])
    builderStore.getState().clear()
    moduleStore.getState().remove('Case')
  })

  it('stores a contact on the clicked face, not on the top of the bounding box', () => {
    const id = moduleStore.getState().importStl('Face.stl', boxStl(0, 0, 0, 6, 4, 2))
    builderStore.getState().clear()
    builderStore.getState().placePart(id ?? '')
    const part = builderStore.getState().parts[0]
    expect(part).toBeDefined()
    if (!part) return
    builderStore.getState().addContactAt(part.id, part.x, part.y, 1.25)
    expect(libraryPart('Face')?.contacts).toEqual([[0, 0, 1.25]])
    expect(partContacts(part)[0]?.z).toBeCloseTo(1.25)
    builderStore.getState().clear()
    moduleStore.getState().remove('Face')
  })

  it('keeps contacts and the housing flag after save and reload', () => {
    const memory = new Map<string, string>()
    const previous = globalThis.localStorage
    Object.defineProperty(globalThis, 'localStorage', {
      configurable: true,
      value: {
        getItem: (key: string) => memory.get(key) ?? null,
        setItem: (key: string, value: string) => {
          memory.set(key, value)
        },
        removeItem: (key: string) => {
          memory.delete(key)
        },
      },
    })
    try {
      const opened = moduleStore.getState().openImportedStl('Shell.stl', boxStl(0, 0, 0, 8, 6, 3), true)
      expect(opened).toBe(true)
      moduleStore.getState().placeImportedContact(0, 0, 1.4)
      moduleStore.getState().setName('Shell')
      void moduleStore.getState().save()
      const saved = moduleStore.getState().saved.find((module) => module.id === 'Shell')
      expect(saved?.housing).toBe(true)
      expect(saved?.contacts).toEqual([[0, 0, 1.4]])
      persistModules(moduleStore.getState().saved)
      const loaded = loadStoredModules().find((module) => module.id === 'Shell')
      expect(loaded?.housing).toBe(true)
      expect(loaded?.contacts).toEqual([[0, 0, 1.4]])
      builderStore.getState().clear()
      builderStore.getState().placePart('Shell')
      expect(builderStore.getState().parts[0]?.housing).toBe(true)
      builderStore.getState().clear()
      moduleStore.getState().remove('Shell')
    } finally {
      if (previous) Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: previous })
      else delete (globalThis as { localStorage?: Storage }).localStorage
    }
  })

  it('selects and moves an imported mesh with its contacts, and saves the same part', () => {
    const store = moduleStore.getState
    store().openImportedStl('Mover.stl', boxStl(0, 0, 0, 8, 6, 3), false)
    store().placeImportedContact(1, 2, 3)
    store().setTool('select')
    expect(store().message).toContain('Drag the imported shape')
    store().selectBody(IMPORTED)
    const steps = store().past.length
    store().armDrag()
    store().dragImported(3, 0)
    store().dragImported(12, -5)
    store().endDrag()
    expect(store().imported).toMatchObject({ x: 12, y: -5, z: 0 })
    expect(store().past.length).toBe(steps + 1)
    // A press without a drag is no undo step.
    store().armDrag()
    store().endDrag()
    expect(store().past.length).toBe(steps + 1)
    store().moveSelection(0, 0, 2)
    expect(store().imported).toMatchObject({ x: 12, y: -5, z: 2 })
    // A click on the moved mesh lands on the same place of the part.
    store().placeImportedContact(12 - 1, -5 + 1, 2 + 3)
    void store().save()
    expect(store().saved.find((module) => module.id === 'Mover')?.contacts).toEqual([[1, 2, 3], [-1, 1, 3]])
    expect(store().saved.find((module) => module.id === 'Mover')?.box).toEqual([-4, -3, 0, 4, 3, 3])
    store().undo()
    store().undo()
    store().undo()
    expect(store().imported).toMatchObject({ x: 0, y: 0, z: 0 })
    expect(store().contacts).toEqual([{ x: 1, y: 2, z: 3 }])
    store().selectBody(IMPORTED)
    store().removeSelected()
    expect(store().imported).toBeNull()
    expect(store().contacts).toEqual([])
    store().undo()
    expect(store().imported).not.toBeNull()
    store().reset()
    store().remove('Mover')
  })

  it('round-trips a housing module through JSON and leaves the flag off a part', () => {
    const part = moduleFromStl('JsonPart', boxStl(0, 0, 0, 4, 4, 2))
    const housing = moduleFromStl('JsonHouse', boxStl(0, 0, 0, 10, 8, 3), true)
    expect(typeof part).not.toBe('string')
    expect(typeof housing).not.toBe('string')
    if (typeof part === 'string' || typeof housing === 'string') return
    housing.contacts = [[0, 0, 1.1]]
    expect(moduleJson(part)).not.toContain('"housing"')
    const back = parseModuleJson(moduleJson(housing))
    expect(typeof back).not.toBe('string')
    if (typeof back === 'string') return
    expect(back.housing).toBe(true)
    expect(back.contacts).toEqual([[0, 0, 1.1]])
    const partBack = parseModuleJson(moduleJson(part))
    expect(typeof partBack).not.toBe('string')
    if (typeof partBack === 'string') return
    expect(partBack.housing).toBeUndefined()
  })

  it('refuses a file that is not an STL, and one that is cut short', () => {
    const text = new TextEncoder().encode('This is only a note, not a mesh. '.repeat(20))
    expect(moduleFromStl('Note', text)).toContain('not an STL')
    const box = boxStl(0, 0, 0, 4, 4, 2)
    expect(moduleFromStl('Cut', box.slice(0, box.length - 60))).toContain('not an STL')
    const spare = new Uint8Array(box.length + 7)
    spare.set(box)
    expect(typeof moduleFromStl('Spare', spare)).toBe('object')
    const ascii = 'solid s\nfacet normal 0 0 1\nouter loop\nvertex 0 0 0\nvertex 4 0 1\nvertex 0 4 2\nendloop\nendfacet\nendsolid s\n'
    expect(typeof moduleFromStl('Ascii', new TextEncoder().encode(ascii))).toBe('object')
  })

  it('refuses a flat STL', () => {
    expect(moduleFromStl('Flat', boxStl(0, 0, 1, 4, 4, 1))).toBe('That STL is flat, so it has no volume to place.')
    expect(moduleStore.getState().importStl('Flat.stl', boxStl(0, 0, 1, 4, 4, 1))).toBeNull()
    expect(moduleStore.getState().message).toContain('flat')
  })
})
