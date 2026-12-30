// The module builder: draw body boxes, place the contact points on their tops,
// name it, and save. Draw body adds another body, it does not replace the ones
// already there. Saving settles every body together, refuses a contact that is
// off every top face, unions two or more bodies or any rounded body into one
// closed mesh, writes it to localStorage, and registers it so it shows up in the
// builder's parts. The built-in part names are reserved.
import { createStore } from 'zustand/vanilla'
import { base64ToBytes } from '../backend/client'
import type { Vec3 } from '../model/spec'
import {
  bodyFromHousing,
  cornersError,
  groupMates,
  housingFromCorners,
  moveBodies,
  setBodyCorner,
  setBodyRadius,
  setBodySize,
  skipBodyIds,
  type Body,
  type Group,
} from './design'
import { highestId, isRaw, keepStore, keptBodies, keptGroups, readKept } from './keptDrawing'
import { LIBRARY, libraryPart } from './library'
import {
  activateModule,
  bytesToBase64,
  contactOnTopFace,
  deactivateModule,
  topContactAt,
  loadStoredModules,
  moduleFromStl,
  moduleKind,
  modulesFit,
  parseModuleJson,
  persistModules,
  settleModule,
  TOO_BIG,
  type Module,
} from './modules'
import { contactSide, contactSideIn, soupOf, type ContactSide } from './partSurface'
import { bodyStl, unionMeshes } from './slice'

export type ModuleTool = 'body' | 'contact' | 'select'
export type ModuleDraft = { a: { x: number; y: number }; b?: { x: number; y: number } } | null

export interface ModuleState {
  saved: Module[]
  bodies: Body[]
  groups: Group[]
  selection: string[]
  contacts: Vec3[]
  name: string
  tool: ModuleTool
  draft: ModuleDraft
  contactZ: number
  message: string
  past: ModuleShot[]
  future: ModuleShot[]

  setTool(tool: ModuleTool): void
  setName(name: string): void
  setContactZ(z: number): void
  clickBody(x: number, y: number): void
  finishBody(height: number): void
  /** Puts a contact on the top face under this XY. A miss is refused. */
  placeContact(x: number, y: number): void
  removeLastContact(): void
  undo(): void
  redo(): void
  clearContacts(): void
  selectBody(id: string | null, additive?: boolean): void
  /** What a selection window caught. Additive keeps what was selected before. */
  selectMany(ids: string[], additive: boolean): void
  group(): void
  ungroup(): void
  moveSelection(dx: number, dy: number, dz: number): void
  editBodyCorner(id: string, axis: 'x' | 'y' | 'z', value: number): void
  editBodySize(id: string, axis: 'x' | 'y' | 'z', value: number): void
  editBodyRadius(id: string, value: number): void
  /** Everything on the page: the bodies or the imported shape, and the contacts. */
  selectAll(): void
  /** Deletes what is selected. A body or an imported shape takes the contacts on it along. */
  removeSelected(): void
  /** Drops a half drawn body and goes back to Select. */
  cancelDraft(): void
  /** Empties the page. Saved modules stay, and undo brings it back. */
  clear(): void
  save(): Promise<void>
  /** Stores a module from an imported JSON file. A built-in name is refused. The same name replaces the saved one. */
  importText(text: string): void
  /** The module id when the file was stored, or null when it was not an STL. Housing true saves it as a housing. */
  importStl(filename: string, bytes: Uint8Array, housing?: boolean): string | null
  /** Opens an STL in Make module. Save stores it. Housing true saves it as a housing. */
  openImportedStl(filename: string, bytes: Uint8Array, housing: boolean): boolean
  /** Puts a contact on the clicked face of the imported mesh. */
  placeImportedContact(x: number, y: number, z: number): void
  addContact(id: string, x: number, y: number, z: number): string
  remove(id: string): void
  /** Remembers the state before a drag, so the whole drag is one undo step. */
  armDrag(): void
  /** Moves the imported mesh in X and Y, measured from where the drag began. */
  dragImported(dx: number, dy: number): void
  endDrag(): void
  /** The imported mesh open in Make module, or null while bodies are drawn. Its contacts are in its own frame, so they move with it. */
  imported: Imported | null
  armed: ModuleShot | null
}

/** An imported mesh, and where it stands on this page. The place is not saved: a part is placed by its own middle in the builder. */
export interface Imported {
  box: Module['box']
  bodyStlB64: string
  subtractStlB64: string
  housing: boolean
  x: number
  y: number
  z: number
}

/** The imported mesh in `selection`, next to the ids of drawn bodies. */
export const IMPORTED = 'imported'

/** A contact in `selection`, by its place in the list. */
export function contactPick(index: number): string {
  return `contact:${index}`
}

/** What a trace on this contact will do, or an empty sentence for a contact on the top face. */
export function contactHint(side: ContactSide, z: number, top: number): string {
  if (side === 'under') return 'It faces down, so its trace goes in before the part, right below the contact.'
  if (side === 'covered') return 'The part is above it and below it, so no trace can get there.'
  return top - z > 0.2 + 1e-6 ? 'It is on a lower face, so its trace goes in after the part, and the housing stays open above it until then.' : ''
}

function mm(n: number): string {
  return `${Math.round(n * 1000) / 1000}`
}

let groupSeq = 0
function gid(): string {
  groupSeq += 1
  return `mg${groupSeq}`
}

const HINT: Record<ModuleTool, string> = {
  body: 'Click the first base corner of a body. Each body you draw is one more box in the module.',
  contact: 'Click the top of a body. The contact sits on that face, and a trace that ends there is printed 0.2 mm above the body.',
  select: 'Click a body or a contact to select it, Shift-click adds. Drag a window: left to right takes what is fully inside, right to left takes what it touches. Delete or Backspace removes it.',
}

/** The same tools while an imported mesh is open. */
const IMPORTED_HINT = {
  contact: 'Click a face of the imported shape. The contact sits exactly there, also on a lower face or from below.',
  select: 'Drag the imported shape to move it. Its contacts move with it. The numbers on the right move it exactly, also in Z. Delete or Backspace removes it.',
}

interface ModuleShot {
  bodies: Body[]
  groups: Group[]
  contacts: Vec3[]
  selection: string[]
  draft: ModuleDraft
  tool: ModuleTool
  contactZ: number
  imported: ModuleState['imported']
  name: string
}

function shot(state: ModuleShot): ModuleShot {
  return {
    bodies: state.bodies.map((body) => ({ ...body })),
    groups: state.groups.map((group) => ({ id: group.id, members: [...group.members] })),
    contacts: state.contacts.map((contact) => ({ ...contact })),
    selection: [...state.selection],
    draft: state.draft ? { a: { ...state.draft.a }, b: state.draft.b ? { ...state.draft.b } : undefined } : null,
    tool: state.tool,
    contactZ: state.contactZ,
    imported: state.imported
      ? { ...state.imported, box: [...state.imported.box] as Module['box'] }
      : null,
    name: state.name,
  }
}

function record(get: () => ModuleState, set: (partial: Partial<ModuleState>) => void, next: Partial<ModuleShot>, message: string) {
  set({
    ...next,
    message,
    past: [...get().past, shot(get())].slice(-50),
    future: [],
  })
}

// Saved modules are live in the library as soon as this store is first imported,
// so placing them in the builder works even after a reload.
const stored = loadStoredModules()
for (const module of stored) activateModule(module)

/** The drawn bodies in the selection, without contacts and the imported shape. */
function pickedBodies({ selection, bodies }: ModuleState): string[] {
  return selection.filter((id) => bodies.some((body) => body.id === id))
}

export const moduleStore = createStore<ModuleState>()((set, get) => ({
  saved: stored,
  bodies: [],
  groups: [],
  selection: [],
  contacts: [],
  name: '',
  tool: 'body',
  draft: null,
  contactZ: 0,
  imported: null,
  armed: null,
  past: [],
  future: [],
  message: 'Draw the bodies, place the contact points on their tops, name it, then Save. Import STL opens a mesh so contacts can be clicked on its faces. The arrows undo.',

  setTool(tool) {
    set({ tool, draft: null, message: get().imported && tool !== 'body' ? IMPORTED_HINT[tool] : HINT[tool] })
  },

  setName(name) {
    set({ name })
  },

  setContactZ(z) {
    set({ contactZ: z })
  },

  clickBody(x, y) {
    const draft = get().draft
    if (!draft) {
      set({ draft: { a: { x, y } }, message: 'Click the opposite base corner.' })
      return
    }
    if (draft.b) return
    const bad = cornersError(draft.a.x, draft.a.y, x, y)
    if (bad) {
      set({ message: `${bad} Click the opposite corner again.` })
      return
    }
    set({ draft: { a: draft.a, b: { x, y } }, message: 'Type the body height on the right, then Use.' })
  },

  finishBody(height) {
    const draft = get().draft
    if (!draft?.b) return
    const housing = housingFromCorners(draft.a.x, draft.a.y, draft.b.x, draft.b.y, height)
    if (typeof housing === 'string') {
      set({ message: housing })
      return
    }
    const body = bodyFromHousing(housing)
    const size = `${mm(body.x1 - body.x0)} by ${mm(body.y1 - body.y0)} by ${mm(body.z1 - body.z0)} mm`
    const count = get().bodies.length + 1
    record(get, set, {
      bodies: [...get().bodies, body],
      selection: [body.id],
      draft: null,
      tool: 'contact',
      contactZ: body.z1,
      imported: null,
      contacts: get().imported ? [] : get().contacts,
    }, `Body ${size}. ${count} ${count === 1 ? 'body' : 'bodies'} now. Click the top to place a contact.`)
  },

  placeContact(x, y) {
    const point = topContactAt(get().bodies, x, y)
    if (!point) {
      set({ message: 'Click the top of a body. The contact sits on that face, and a trace is printed 0.2 mm above it.' })
      return
    }
    const contacts = [...get().contacts, point]
    record(get, set, { contacts, contactZ: point.z, selection: [contactPick(contacts.length - 1)] }, `Contact on the top at Z ${mm(point.z)}. A trace that ends here is printed 0.2 mm above the body.`)
  },

  removeLastContact() {
    const contacts = get().contacts
    if (contacts.length === 0) {
      set({ message: 'There are no contacts to remove.' })
      return
    }
    record(get, set, { contacts: contacts.slice(0, -1), selection: [] }, `${contacts.length - 1} contacts left.`)
  },

  clearContacts() {
    const selection = get().selection.filter((id) => !get().contacts.some((_, index) => id === contactPick(index)))
    record(get, set, { contacts: [], selection }, 'Contacts cleared. A module with no contacts is a print, not a pcb.')
  },

  undo() {
    const past = get().past
    if (past.length === 0) {
      set({ message: 'Nothing to undo.' })
      return
    }
    const previous = past[past.length - 1]
    set({ ...previous, past: past.slice(0, -1), future: [...get().future, shot(get())], message: 'Undid the last change.' })
  },

  redo() {
    const future = get().future
    if (future.length === 0) {
      set({ message: 'Nothing to redo.' })
      return
    }
    const next = future[future.length - 1]
    set({ ...next, future: future.slice(0, -1), past: [...get().past, shot(get())], message: 'Redid the change.' })
  },

  selectBody(id, additive = false) {
    if (!id) {
      set({ selection: [] })
      return
    }
    const current = get().selection
    if (!additive) {
      set({ selection: [id] })
      return
    }
    set({ selection: current.includes(id) ? current.filter((item) => item !== id) : [...current, id] })
  },

  selectMany(ids, additive) {
    const selection = [...new Set([...(additive ? get().selection : []), ...ids])]
    set({ selection, message: selection.length === 0 ? 'Nothing was inside the window.' : `${selection.length} selected.` })
  },

  group() {
    const ids = pickedBodies(get())
    if (ids.length < 2) {
      set({ message: 'Select two or more bodies to group.' })
      return
    }
    const groups = get().groups.filter((group) => !group.members.some((member) => ids.includes(member)))
    record(get, set, { groups: [...groups, { id: gid(), members: ids }] }, `Grouped ${ids.length} bodies. They move together now.`)
  },

  ungroup() {
    const ids = new Set(get().selection)
    const groups = get().groups.filter((group) => !group.members.some((member) => ids.has(member)))
    if (groups.length === get().groups.length) {
      set({ message: 'None of the selected bodies are grouped.' })
      return
    }
    record(get, set, { groups }, 'Ungrouped the selection.')
  },

  moveSelection(dx, dy, dz) {
    if (![dx, dy, dz].every(Number.isFinite)) {
      set({ message: 'The move has to be numbers.' })
      return
    }
    const { imported, selection } = get()
    const ids = pickedBodies(get())
    if (selection.length === 0) {
      set({ message: 'Select something first.' })
      return
    }
    if (dx === 0 && dy === 0 && dz === 0) return
    if (imported && selection.includes(IMPORTED)) {
      record(get, set, { imported: { ...imported, x: imported.x + dx, y: imported.y + dy, z: imported.z + dz } }, 'Moved. The contacts moved with it.')
      return
    }
    if (ids.length === 0) {
      set({ message: 'A contact stays where it was clicked. Delete it and click the new place.' })
      return
    }
    const chosen = groupMates(ids, get().groups)
    record(get, set, { bodies: moveBodies(get().bodies, chosen, dx, dy, dz) }, `Moved ${chosen.size} ${chosen.size === 1 ? 'body' : 'bodies'}.`)
  },

  armDrag() {
    if (!get().armed) set({ armed: shot(get()) })
  },

  dragImported(dx, dy) {
    const start = get().armed?.imported
    const imported = get().imported
    if (start && imported) set({ imported: { ...imported, x: start.x + dx, y: start.y + dy } })
  },

  endDrag() {
    const { armed, imported } = get()
    if (!armed) return
    const moved = armed.imported && imported && (armed.imported.x !== imported.x || armed.imported.y !== imported.y)
    if (moved) set({ armed: null, past: [...get().past, armed].slice(-50), future: [], message: 'Moved. The contacts moved with it.' })
    else set({ armed: null })
  },

  editBodyCorner(id, axis, value) {
    if (!Number.isFinite(value)) return
    record(get, set, { bodies: get().bodies.map((body) => (body.id === id ? setBodyCorner(body, axis, value) : body)) }, 'Moved the corner.')
  },

  editBodySize(id, axis, value) {
    if (!Number.isFinite(value) || value <= 0) {
      set({ message: 'A size has to be a positive number.' })
      return
    }
    record(get, set, { bodies: get().bodies.map((body) => (body.id === id ? setBodySize(body, axis, value) : body)) }, 'Changed the size.')
  },

  editBodyRadius(id, value) {
    record(get, set, { bodies: get().bodies.map((body) => (body.id === id ? setBodyRadius(body, value) : body)) }, 'Changed the corner radius.')
  },

  selectAll() {
    const { bodies, contacts, imported } = get()
    const all = [...(imported ? [IMPORTED] : bodies.map((body) => body.id)), ...contacts.map((_, index) => contactPick(index))]
    set({ selection: all, message: all.length === 0 ? 'There is nothing here to select.' : `${all.length} selected.` })
  },

  removeSelected() {
    const ids = new Set(get().selection)
    if (ids.size === 0) {
      set({ message: 'Nothing is selected. Press Select and click what should go.' })
      return
    }
    if (get().imported && ids.has(IMPORTED)) {
      record(get, set, { imported: null, contacts: [], selection: [] }, 'Deleted the imported shape. The arrow brings it back.')
      return
    }
    const bodies = get().bodies.filter((body) => !ids.has(body.id))
    const gone = get().bodies.filter((body) => ids.has(body.id))
    // A contact on a deleted body goes with it, unless another body is right under it too.
    const contacts = get().contacts.filter(
      (contact, index) => !ids.has(contactPick(index)) && (!contactOnTopFace(contact, gone) || contactOnTopFace(contact, bodies)),
    )
    const liveIds = new Set(bodies.map((body) => body.id))
    const groups = get().groups
      .map((group) => ({ ...group, members: group.members.filter((member) => liveIds.has(member)) }))
      .filter((group) => group.members.length >= 2)
    const lost = get().contacts.length - contacts.length
    if (gone.length + lost === 0) {
      set({ selection: [] })
      return
    }
    const parts = [
      ...(gone.length > 0 ? [`${gone.length} ${gone.length === 1 ? 'body' : 'bodies'}`] : []),
      ...(lost > 0 ? [`${lost} contact${lost === 1 ? '' : 's'}`] : []),
    ]
    record(get, set, { bodies, groups, contacts, selection: [] }, `Deleted ${parts.join(' and ')}. The arrow brings it back.`)
  },

  cancelDraft() {
    get().setTool('select')
  },

  clear() {
    record(
      get,
      set,
      { bodies: [], groups: [], selection: [], contacts: [], draft: null, tool: 'body', imported: null, name: '' },
      'Cleared. The arrow brings it back, and saved modules stay. Click the first base corner to draw a new body.',
    )
  },

  async save() {
    const { bodies, contacts, name, saved, imported } = get()
    const trimmed = name.trim()
    if (imported) {
      if (!trimmed) {
        set({ message: 'Type a name for the module.' })
        return
      }
      if (LIBRARY.some((part) => part.id === trimmed)) {
        set({ message: `${trimmed} is a built-in part name. Pick another name.` })
        return
      }
      const [x0, y0, z0, x1, y1, z1] = imported.box
      const off = contacts.find(
        (contact) =>
          contact.x < Math.min(x0, x1) - 0.5 ||
          contact.x > Math.max(x0, x1) + 0.5 ||
          contact.y < Math.min(y0, y1) - 0.5 ||
          contact.y > Math.max(y0, y1) + 0.5 ||
          contact.z < Math.min(z0, z1) - 0.5 ||
          contact.z > Math.max(z0, z1) + 0.5,
      )
      if (off) {
        set({ message: 'A contact is off the imported mesh. Click a face, or remove that contact.' })
        return
      }
      const module: Module = {
        id: trimmed,
        box: imported.box,
        contacts: contacts.map((contact) => [contact.x, contact.y, contact.z] as [number, number, number]),
        bodyStlB64: imported.bodyStlB64,
        subtractStlB64: imported.subtractStlB64,
      }
      if (imported.housing) module.housing = true
      const existing = saved.some((item) => item.id === trimmed)
      if (existing) deactivateModule(trimmed)
      activateModule(module)
      const next = existing ? saved.map((item) => (item.id === trimmed ? module : item)) : [...saved, module]
      persistModules(next)
      set({
        saved: next,
        message: `${existing ? 'Replaced' : 'Saved'} ${trimmed}: ${imported.housing ? 'a housing' : `a ${moduleKind(module.contacts)}`} with ${module.contacts.length} contact${module.contacts.length === 1 ? '' : 's'}. It is in the builder's parts now.${modulesFit() ? '' : ` ${TOO_BIG}`}`,
      })
      return
    }
    if (bodies.length === 0) {
      set({ message: 'Draw a body first.' })
      return
    }
    if (!trimmed) {
      set({ message: 'Type a name for the module.' })
      return
    }
    if (LIBRARY.some((part) => part.id === trimmed)) {
      set({ message: `${trimmed} is a built-in part name. Pick another name.` })
      return
    }
    const settled = settleModule(bodies, contacts)
    const offTop = settled.contacts.find((contact) => !contactOnTopFace(contact, settled.bodies))
    if (offTop) {
      set({ message: 'A contact is not on the top face of any body. Move it onto a body or remove it.' })
      return
    }
    const single = settled.bodies.length === 1 && settled.bodies[0].radius === 0
    let mesh: Uint8Array
    if (single) {
      mesh = bodyStl(settled.bodies[0])
    } else {
      set({ message: 'Unioning the bodies on the slice server...' })
      const union = await unionMeshes(settled.bodies.map((body, index) => ({ name: `body-${index}.stl`, bytes: bodyStl(body) })))
      if (typeof union === 'string') {
        set({ message: union })
        return
      }
      mesh = union
    }
    const b64 = bytesToBase64(mesh)
    const module: Module = {
      id: trimmed,
      box: settled.box,
      contacts: settled.contacts.map((contact) => [contact.x, contact.y, contact.z] as [number, number, number]),
      bodyStlB64: b64,
      subtractStlB64: b64,
    }
    const existing = saved.some((item) => item.id === trimmed)
    if (existing) deactivateModule(trimmed)
    activateModule(module)
    const next = existing ? saved.map((item) => (item.id === trimmed ? module : item)) : [...saved, module]
    persistModules(next)
    set({
      saved: next,
      message: `${existing ? 'Replaced' : 'Saved'} ${trimmed}: a ${moduleKind(module.contacts)} of ${settled.bodies.length} ${
        settled.bodies.length === 1 ? 'body' : 'bodies'
      } with ${module.contacts.length} contact${module.contacts.length === 1 ? '' : 's'}. It is in the builder's parts now.${modulesFit() ? '' : ` ${TOO_BIG}`}`,
    })
  },

  importStl(filename, bytes, housing = false): string | null {
    try {
      const base = filename.replace(/\.stl$/i, '').trim() || 'Import'
      let name = base
      let n = 2
      while (LIBRARY.some((part) => part.id === name)) {
        name = `${base} ${n}`
        n += 1
      }
      const parsed = moduleFromStl(name, bytes, housing)
      if (typeof parsed === 'string') {
        set({ message: parsed })
        return null
      }
      const { saved } = get()
      const existing = saved.some((module) => module.id === parsed.id)
      if (existing) deactivateModule(parsed.id)
      activateModule(parsed)
      const next = existing ? saved.map((item) => (item.id === parsed.id ? parsed : item)) : [...saved, parsed]
      persistModules(next)
      set({ saved: next, message: housing ? `Imported ${parsed.id} as the housing.` : `Imported ${parsed.id}.` })
      return parsed.id
    } catch {
      set({ message: 'That STL could not be read.' })
      return null
    }
  },

  openImportedStl(filename, bytes, housing) {
    const base = filename.replace(/\.stl$/i, '').trim() || 'Import'
    let name = base
    let n = 2
    while (LIBRARY.some((part) => part.id === name)) {
      name = `${base} ${n}`
      n += 1
    }
    const parsed = moduleFromStl(name, bytes, housing)
    if (typeof parsed === 'string') {
      set({ message: parsed })
      return false
    }
    record(
      get,
      set,
      {
        imported: { box: parsed.box, bodyStlB64: parsed.bodyStlB64, subtractStlB64: parsed.subtractStlB64, housing, x: 0, y: 0, z: 0 },
        bodies: [],
        groups: [],
        selection: [IMPORTED],
        contacts: [],
        draft: null,
        tool: 'contact',
        name: parsed.id,
      },
      housing
        ? `${parsed.id} is open as a housing. Click a face to place a contact, then Save.`
        : `${parsed.id} is open. Click a face to place a contact, then Save.`,
    )
    return true
  },

  placeImportedContact(px, py, pz) {
    const imported = get().imported
    if (!imported) {
      set({ message: 'Import an STL first, then click a face.' })
      return
    }
    const x = px - imported.x
    const y = py - imported.y
    const z = pz - imported.z
    const [x0, y0, z0, x1, y1, z1] = imported.box
    if (
      x < Math.min(x0, x1) - 0.5 ||
      x > Math.max(x0, x1) + 0.5 ||
      y < Math.min(y0, y1) - 0.5 ||
      y > Math.max(y0, y1) + 0.5 ||
      z < Math.min(z0, z1) - 0.5 ||
      z > Math.max(z0, z1) + 0.5
    ) {
      set({ message: 'Click a face of the imported mesh.' })
      return
    }
    const contacts = [...get().contacts, { x, y, z }]
    const side = imported.housing ? 'top' : contactSideIn(soupOf(base64ToBytes(imported.bodyStlB64)), { x, y, z })
    const hint = imported.housing ? '' : contactHint(side, z, Math.max(z0, z1))
    record(get, set, { contacts, contactZ: z, selection: [contactPick(contacts.length - 1)] }, `Contact on the face at Z ${mm(z)}. ${side === 'top' ? 'A trace that ends here is printed 0.2 mm above it.' : ''} ${hint}`.replace(/ +/g, ' ').trim())
  },

  addContact(id, x, y, z) {
    const current = get().saved.find((module) => module.id === id)
    if (!current) return `${id} is a built-in part. Its contacts stay as they are.`
    const module = { ...current, contacts: [...current.contacts, [x, y, z] as [number, number, number]] }
    activateModule(module)
    const next = get().saved.map((item) => (item.id === id ? module : item))
    persistModules(next)
    set({ saved: next })
    return contactSide(id, { x, y, z }) === 'top' ? `Contact added on ${id}. A trace that ends there is printed 0.2 mm above it.` : `Contact added on ${id}.`
  },

  importText(text) {
    const parsed = parseModuleJson(text)
    if (typeof parsed === 'string') {
      set({ message: parsed })
      return
    }
    if (LIBRARY.some((part) => part.id === parsed.id)) {
      set({ message: `${parsed.id} is a built-in part name. Pick another name.` })
      return
    }
    const { saved } = get()
    const existing = saved.some((module) => module.id === parsed.id)
    if (existing) deactivateModule(parsed.id)
    activateModule(parsed)
    const next = existing ? saved.map((item) => (item.id === parsed.id ? parsed : item)) : [...saved, parsed]
    persistModules(next)
    set({ saved: next, message: `${existing ? 'Replaced' : 'Imported'} ${parsed.id}. It is in the builder's parts now.` })
  },

  remove(id) {
    if (!get().saved.some((module) => module.id === id)) return
    deactivateModule(id)
    const next = get().saved.filter((module) => module.id !== id)
    persistModules(next)
    set({ saved: next, message: `Deleted ${id}. Builds that already placed it keep their copy until recompiled.` })
  },
}))

/** Kept so a name field can warn before Save. */
export function nameTaken(name: string): boolean {
  const trimmed = name.trim()
  return trimmed !== '' && libraryPart(trimmed) !== undefined
}

const KEPT = 'pnp.module-draft.v1'

/** The part being drawn or opened, for the next load of the page. The undo steps are left out, because each one holds the whole mesh. */
export function keptModule(state: ModuleState): unknown {
  const { bodies, groups, contacts, name, contactZ, tool, imported } = state
  return { bodies, groups, contacts, name, contactZ, tool, imported }
}

/** The state for a part written by keptModule, or null when nothing was open. */
export function moduleFromKept(raw: unknown): Partial<ModuleState> | null {
  if (!isRaw(raw)) return null
  const bodies = keptBodies(raw.bodies)
  const groups = keptGroups(raw.groups, bodies)
  const shape = raw.imported
  const imported =
    isRaw(shape) &&
    Array.isArray(shape.box) &&
    shape.box.length === 6 &&
    shape.box.every(Number.isFinite) &&
    [shape.x, shape.y, shape.z].every(Number.isFinite) &&
    typeof shape.bodyStlB64 === 'string' &&
    typeof shape.subtractStlB64 === 'string'
      ? ({ ...shape, housing: shape.housing === true } as unknown as Imported)
      : null
  if (bodies.length === 0 && !imported) return null
  skipBodyIds(highestId(bodies.map((body) => body.id)))
  groupSeq = Math.max(groupSeq, highestId(groups.map((group) => group.id)))
  const contacts = Array.isArray(raw.contacts) ? (raw.contacts.filter((item) => isRaw(item) && [item.x, item.y, item.z].every(Number.isFinite)) as unknown as Vec3[]) : []
  return {
    bodies,
    groups,
    contacts,
    imported,
    name: typeof raw.name === 'string' ? raw.name : '',
    contactZ: typeof raw.contactZ === 'number' ? raw.contactZ : 0,
    tool: raw.tool === 'contact' || raw.tool === 'select' ? raw.tool : 'body',
    message: 'What you had open here is back.',
  }
}

const kept = moduleFromKept(readKept(KEPT))
if (kept) moduleStore.setState(kept)
keepStore(moduleStore, KEPT, ['bodies', 'groups', 'contacts', 'name', 'contactZ', 'tool', 'imported'], (state) => [keptModule(state)])
