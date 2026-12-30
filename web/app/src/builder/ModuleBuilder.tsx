// Make module. Draw bodies, place their contacts, save it under a name. Draw
// body adds another box. A saved module becomes a library part: the builder
// places it and Slice treats it like a built-in. Back returns to the builder.
import { useEffect, useRef, useState, type ChangeEvent } from 'react'
import { useStore } from 'zustand'
import { modeStore } from '../store/modeStore'
import { bodySize, LAYER_MM, maxRadius, type Body } from './design'
import { typing } from './keys'
import { contactPick, IMPORTED, moduleStore, nameTaken, type Imported, type ModuleTool } from './moduleStore'
import ModuleScene from './ModuleScene'
import { moduleTour } from './moduleTour'
import { moduleFromStl, moduleJson, moduleKind, type Module } from './modules'
import Tutorial, { useRing } from './Tutorial'

function num(text: string): number {
  return text.trim() === '' ? 0 : Number(text.replace(',', '.'))
}

function round2(n: number): string {
  return n.toFixed(2)
}

function round3(n: number): number {
  return Math.round(n * 1000) / 1000
}

function downloadModule(module: Module) {
  const url = URL.createObjectURL(new Blob([moduleJson(module)], { type: 'application/json' }))
  const link = document.createElement('a')
  link.href = url
  link.download = `${module.id}.json`
  link.click()
  URL.revokeObjectURL(url)
}

function NumField({ value, onCommit, step }: { value: number; onCommit: (value: number) => void; step?: number }) {
  const [text, setText] = useState(String(round3(value)))
  useEffect(() => setText(String(round3(value))), [value])
  return (
    <input
      type="text"
      inputMode="decimal"
      value={text}
      step={step}
      style={{ width: '5em' }}
      onChange={(event) => setText(event.target.value)}
      onBlur={() => onCommit(num(text))}
      onKeyDown={(event) => {
        if (event.key === 'Enter') event.currentTarget.blur()
      }}
    />
  )
}

function BodyFields({ body, index }: { body: Body; index: number }) {
  const size = bodySize(body)
  const edit = moduleStore.getState()
  const ring = useRing(moduleTour)
  return (
    <div className="builder-move">
      <p className="builder-note">Body {index + 1}</p>
      <div className="builder-row">
        <label>X <NumField value={Math.min(body.x0, body.x1)} onCommit={(v) => edit.editBodyCorner(body.id, 'x', v)} /></label>
        <label>Y <NumField value={Math.min(body.y0, body.y1)} onCommit={(v) => edit.editBodyCorner(body.id, 'y', v)} /></label>
        <label>Z <NumField value={Math.min(body.z0, body.z1)} onCommit={(v) => edit.editBodyCorner(body.id, 'z', v)} /></label>
      </div>
      <div className={`builder-row ${ring('size')}`}>
        <label>size X <NumField value={size.x} onCommit={(v) => edit.editBodySize(body.id, 'x', v)} /></label>
        <label>size Y <NumField value={size.y} onCommit={(v) => edit.editBodySize(body.id, 'y', v)} /></label>
        <label>size Z <NumField value={size.z} onCommit={(v) => edit.editBodySize(body.id, 'z', v)} /></label>
      </div>
      <div className="builder-row">
        <label>radius <NumField value={body.radius} onCommit={(v) => edit.editBodyRadius(body.id, v)} step={0.1} /></label>
        <span className="builder-note">up to {round3(maxRadius(body))} mm</span>
      </div>
    </div>
  )
}

/** Moves the selection by typed millimetres. */
function MoveForm() {
  const [dx, setDx] = useState('0')
  const [dy, setDy] = useState('0')
  const [dz, setDz] = useState('0')
  return (
    <form
      className="builder-row"
      onSubmit={(event) => {
        event.preventDefault()
        moduleStore.getState().moveSelection(num(dx), num(dy), num(dz))
      }}
    >
      <label>dx <input type="text" inputMode="decimal" value={dx} onChange={(e) => setDx(e.target.value)} /></label>
      <label>dy <input type="text" inputMode="decimal" value={dy} onChange={(e) => setDy(e.target.value)} /></label>
      <label>dz <input type="text" inputMode="decimal" value={dz} onChange={(e) => setDz(e.target.value)} /></label>
      <button type="submit">Move</button>
    </form>
  )
}

function ImportedPanel({ imported }: { imported: Imported }) {
  const [x0, y0, z0, x1, y1, z1] = imported.box
  return (
    <div className="builder-move">
      <p className="builder-note">
        Imported {imported.housing ? 'housing' : 'part'}, {round2(x1 - x0)} x {round2(y1 - y0)} x {round2(z1 - z0)} mm. Its middle is at ({round2(imported.x)}, {round2(imported.y)}), its bottom at Z {round2(imported.z)}.
      </p>
      <MoveForm />
      <div className="builder-row">
        <button type="button" onClick={() => moduleStore.getState().removeSelected()}>Delete</button>
      </div>
      <p className="builder-note">Moving it only helps you place contacts. Where it goes in the housing is set in the builder.</p>
    </div>
  )
}

function SelectionPanel() {
  const bodies = useStore(moduleStore, (s) => s.bodies)
  const contacts = useStore(moduleStore, (s) => s.contacts)
  const selection = useStore(moduleStore, (s) => s.selection)
  const imported = useStore(moduleStore, (s) => s.imported)
  if (imported && selection.includes(IMPORTED)) return <ImportedPanel imported={imported} />
  const spots = contacts.map((_, index) => index).filter((index) => selection.includes(contactPick(index)))
  if (spots.length === 0 && imported) return <p className="builder-note">Nothing selected. Press Select, then click the imported shape or drag it.</p>
  if (selection.length === 0) return <p className="builder-note">Nothing selected. Press Select, then click a body or a contact. Shift-click adds more.</p>
  const picked = selection.map((id) => bodies.find((body) => body.id === id)).filter((body): body is Body => body !== undefined)
  return (
    <div className="builder-move">
      {spots.length > 0 && <p className="builder-note">Contact {spots.map((index) => index + 1).join(', ')} selected.</p>}
      {picked.map((body) => (
        <BodyFields key={body.id} body={body} index={bodies.indexOf(body)} />
      ))}
      {picked.length > 0 && <MoveForm />}
      <div className="builder-row">
        {picked.length > 0 && (
          <>
            <button type="button" disabled={picked.length < 2} onClick={() => moduleStore.getState().group()}>Group bodies</button>
            <button type="button" onClick={() => moduleStore.getState().ungroup()}>Ungroup</button>
          </>
        )}
        <button type="button" onClick={() => moduleStore.getState().removeSelected()}>Delete</button>
      </div>
    </div>
  )
}

function BodyHeight() {
  const waiting = useStore(moduleStore, (s) => s.draft?.b != null)
  const [height, setHeight] = useState('2')
  const ring = useRing(moduleTour)
  if (!waiting) return null
  return (
    <form
      className={`builder-row ${ring('height')}`}
      onSubmit={(event) => {
        event.preventDefault()
        moduleStore.getState().finishBody(num(height))
      }}
    >
      <label>Body height mm <input type="text" inputMode="decimal" value={height} onChange={(e) => setHeight(e.target.value)} autoFocus /></label>
      <button type="submit">Use</button>
    </form>
  )
}

export default function ModuleBuilder() {
  const tool = useStore(moduleStore, (s) => s.tool)
  const message = useStore(moduleStore, (s) => s.message)
  const name = useStore(moduleStore, (s) => s.name)
  const bodies = useStore(moduleStore, (s) => s.bodies)
  const contacts = useStore(moduleStore, (s) => s.contacts)
  const saved = useStore(moduleStore, (s) => s.saved)
  const imported = useStore(moduleStore, (s) => s.imported)
  const past = useStore(moduleStore, (s) => s.past.length)
  const future = useStore(moduleStore, (s) => s.future.length)
  const stlFile = useRef<HTMLInputElement>(null)
  const [pendingStl, setPendingStl] = useState<{ name: string; bytes: Uint8Array } | null>(null)
  const ring = useRing(moduleTour)

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (typing(event.target)) return
      const state = moduleStore.getState()
      const ctrl = event.ctrlKey || event.metaKey
      const key = event.key.toLowerCase()
      if (ctrl && key === 'z') {
        event.preventDefault()
        if (event.shiftKey) state.redo()
        else state.undo()
      } else if (ctrl && key === 'y') {
        event.preventDefault()
        state.redo()
      } else if (ctrl && key === 'a') {
        event.preventDefault()
        state.selectAll()
      } else if (event.key === 'Delete' || event.key === 'Backspace') {
        event.preventDefault()
        state.removeSelected()
      } else if (event.key === 'PageUp') {
        event.preventDefault()
        state.moveSelection(0, 0, LAYER_MM)
      } else if (event.key === 'PageDown') {
        event.preventDefault()
        state.moveSelection(0, 0, -LAYER_MM)
      } else if (event.key === 'Escape') {
        state.cancelDraft()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  const toolButton = (id: ModuleTool, label: string) => (
    <button type="button" className={`${tool === id ? 'active' : ''} ${ring(id)}`} onClick={() => moduleStore.getState().setTool(id)}>
      {label}
    </button>
  )

  const clash = nameTaken(name) && !saved.some((module) => module.id === name.trim())

  return (
    <div className="builder">
      <header className="app-toolbar builder-toolbar">
        <strong>Make module</strong>
        <button type="button" title="Undo" aria-label="Undo" disabled={past === 0} onClick={() => moduleStore.getState().undo()}>↩</button>
        <button type="button" title="Redo" aria-label="Redo" disabled={future === 0} onClick={() => moduleStore.getState().redo()}>↪</button>
        {toolButton('body', 'Draw body')}
        {toolButton('contact', 'Place contacts')}
        {toolButton('select', 'Select')}
        <span className="toolbar-sep" />
        <button type="button" onClick={() => moduleStore.getState().clearContacts()}>Clear contacts</button>
        <button type="button" title="Deletes what is selected, like Delete or Backspace" onClick={() => moduleStore.getState().removeSelected()}>Delete</button>
        <button type="button" className={ring('clear')} title="Empties this page. Saved modules stay." onClick={() => moduleStore.getState().clear()}>Clear</button>
        <span className="toolbar-sep" />
        <label>
          Name{' '}
          <input
            type="text"
            className={ring('name')}
            value={name}
            placeholder="e.g. LED"
            title="The name is only the label in Parts. Slice cuts the saved part out of the housing."
            onChange={(event) => moduleStore.getState().setName(event.target.value)}
            style={{ width: '8em' }}
          />
        </label>
        <button type="button" className={`slice ${ring('save')}`} onClick={() => void moduleStore.getState().save()}>Save module</button>
        <label className="builder-row">
          Import part
          <input
            type="file"
            accept="application/json,.json"
            onChange={(event) => {
              const file = event.target.files?.[0]
              event.target.value = ''
              if (!file) return
              void file.text().then((text) => moduleStore.getState().importText(text))
            }}
          />
        </label>
        {pendingStl ? (
          <>
            <span className="builder-note">Import {pendingStl.name} as</span>
            <button
              type="button"
              onClick={() => {
                moduleStore.getState().openImportedStl(pendingStl.name, pendingStl.bytes, false)
                setPendingStl(null)
              }}
            >
              Part
            </button>
            <button
              type="button"
              onClick={() => {
                moduleStore.getState().openImportedStl(pendingStl.name, pendingStl.bytes, true)
                setPendingStl(null)
              }}
            >
              Housing
            </button>
            <button type="button" onClick={() => setPendingStl(null)}>Cancel</button>
          </>
        ) : (
          <button type="button" className={ring('stl')} onClick={() => stlFile.current?.click()}>Import STL</button>
        )}
        <input
          ref={stlFile}
          type="file"
          accept=".stl,model/stl"
          hidden
          onChange={(event: ChangeEvent<HTMLInputElement>) => {
            const picked = event.target.files?.[0]
            event.target.value = ''
            if (!picked) return
            void picked.arrayBuffer().then((buffer) => {
              const bytes = new Uint8Array(buffer)
              const parsed = moduleFromStl(picked.name.replace(/\.stl$/i, '').trim() || 'Import', bytes)
              if (typeof parsed === 'string') {
                moduleStore.setState({ message: parsed })
                return
              }
              setPendingStl({ name: picked.name, bytes })
              moduleStore.setState({ message: `Import ${picked.name} as a part or as a housing.` })
            }).catch(() => moduleStore.setState({ message: 'That STL could not be read.' }))
          }}
        />
        <span className="toolbar-fill" />
        <button type="button" title="Draws a small LED with you, step by step" onClick={() => moduleTour.store.getState().start()}>Tutorial</button>
        <button type="button" className={ring('back')} onClick={() => modeStore.getState().showBuilder()}>Back to builder</button>
      </header>
      <main className="builder-viewport">
        <ModuleScene />
        <Tutorial tour={moduleTour} />
      </main>
      <aside className="builder-side">
        <p className="builder-message">{message}</p>
        <BodyHeight />
        {clash && <p className="builder-note">That name is already taken by a built-in or another module. Saving with a module's own name replaces it.</p>}
        <h2>Selection</h2>
        <SelectionPanel />
        <h2>This module</h2>
        <pre className="builder-readout">
          {imported
            ? `${imported.housing ? 'Housing' : 'Part'} mesh, ${contacts.length} contacts` +
              contacts.map((c, i) => `\n  contact ${i + 1} (${round2(c.x)}, ${round2(c.y)}, ${round2(c.z)})`).join('')
            : bodies.length === 0
            ? 'No body yet. Draw body: click two base corners, then type the height. Or Import STL.'
            : `${bodies.length} ${bodies.length === 1 ? 'body' : 'bodies'}, ${contacts.length} contacts, so it is a ${moduleKind(contacts)}` +
              bodies
                .map(
                  (body, i) =>
                    `\n  body ${i + 1} ${round2(bodySize(body).x)} x ${round2(bodySize(body).y)} x ${round2(bodySize(body).z)} mm${
                      body.radius > 0 ? `, radius ${round2(body.radius)}` : ''
                    }`,
                )
                .join('') +
              contacts.map((c, i) => `\n  contact ${i + 1} (${round2(c.x)}, ${round2(c.y)}, ${round2(c.z)})`).join('')}
        </pre>
        <p className="builder-note">
          1. Draw body: two corners, then a height. Draw it again for another box.
          2. Click the top of a body to place a contact. A trace prints 0.2 mm above that face.
          3. Save under a name. The name is only the label in Parts. Slice cuts that part out of the housing. It does not join the housing plastic.
          4. Import STL opens a mesh here. Choose Part or Housing, click contacts on its faces, then Save. A saved housing is placed again as the housing. Export writes the JSON this page can import again, and that JSON carries the housing flag only when the module is a housing.
          A part with contacts is like the sequin. A part with none is placed and cut out, and traces snap to it after you add a contact.
          Select moves a body, groups bodies, or rounds its corners, and a drag on empty space is a selection window. With Select on, an imported shape can be dragged, and its contacts move with it.
          Delete or Backspace removes what is selected, also a single contact. Clear empties the page. The arrows undo and redo.
        </p>
        <h2>Saved modules</h2>
        {saved.length === 0 ? (
          <p className="builder-note">None yet.</p>
        ) : (
          <div className="builder-move">
            {saved.map((module) => (
              <div key={module.id} className="builder-row">
                <span style={{ flex: 1 }}>{module.id}, {module.housing ? 'housing' : moduleKind(module.contacts)}, {module.contacts.length} contacts</span>
                <button type="button" onClick={() => downloadModule(module)}>Export</button>
                <button type="button" onClick={() => moduleStore.getState().remove(module.id)}>Delete</button>
              </div>
            ))}
          </div>
        )}
      </aside>
    </div>
  )
}
