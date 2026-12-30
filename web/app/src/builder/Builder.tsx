// The design surface. The viewer is the existing app, opened from here.
import { useEffect, useRef, useState, type ChangeEvent } from 'react'
import { useStore } from 'zustand'
import { validateSpec } from '../schema/validate'
import { modeStore } from '../store/modeStore'
import { projectStore } from '../store/projectStore'
import { uiStore } from '../store/uiStore'
import BuilderScene from './BuilderScene'
import { builderTour } from './builderTour'
import { builderStore, type Picked, type Tool } from './builderStore'
import { compileProject } from './compileProject'
import { bodiesBounds, bodySize, describe, LAYER_MM, maxRadius, PRINTERS, type Body, type Placement } from './design'
import { typing } from './keys'
import { LIBRARY } from './library'
import { loadLibraryMesh } from './libraryMeshes'
import { moduleStore } from './moduleStore'
import { moduleFromStl, modulesFit, TOO_BIG } from './modules'
import { generateTray, sliceDesign } from './slice'
import Tutorial, { useRing } from './Tutorial'

function openViewer() {
  const design = builderStore.getState()
  const empty = design.bodies.length === 0 && design.parts.length === 0 && design.traces.length === 0
  if (empty) {
    modeStore.getState().showViewer()
    return
  }
  const compiled = compileProject(design)
  if (!compiled.ok) {
    builderStore.setState({ message: compiled.error })
    return
  }
  const verdict = validateSpec(compiled.project.spec)
  if (!verdict.valid) {
    builderStore.setState({ message: verdict.errors.map((error) => error.message).join(' ') })
    return
  }
  projectStore.getState().setProject(compiled.project)
  uiStore.getState().setSpace('design')
  modeStore.getState().showViewer()
}

async function onGenerateTray(setBusy: (busy: string | null) => void) {
  setBusy('tray')
  builderStore.setState({ message: 'Building the tray with the pipeline...' })
  try {
    const result = await generateTray(builderStore.getState())
    if (result.ok) builderStore.getState().setTray({ positions: result.positions, clearance: result.clearance }, result.message)
    else builderStore.setState({ message: result.message })
  } finally {
    setBusy(null)
  }
}

function onRemoveTray() {
  const had = builderStore.getState().tray !== null
  builderStore.getState().setTray(null, had ? 'The tray is gone. The housing stayed where it was.' : 'There is no generated tray to remove.')
}

async function onSlice(setBusy: (busy: string | null) => void) {
  const design = builderStore.getState()
  setBusy('slice')
  builderStore.setState({
    message: `Slicing ${design.traces.length} traces and ${design.parts.length} components. The pockets are cut out of the housing first, then Orca runs. This takes a little while.`,
  })
  try {
    const result = await sliceDesign(design)
    if (!result.ok) {
      builderStore.setState({ message: result.message })
      return
    }
    builderStore.setState({ message: result.message })
    projectStore.getState().setProject(result.project)
    uiStore.getState().setSpace('bed')
    modeStore.getState().showViewer()
  } finally {
    setBusy(null)
  }
}

function num(text: string): number {
  return text.trim() === '' ? 0 : Number(text.replace(',', '.'))
}

function round3(n: number): number {
  return Math.round(n * 1000) / 1000
}

/** A numeric field that commits on blur or Enter, so a corner or a size is written exactly. */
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

/** Editable minimum corner, size and corner radius of one body. */
function BodyFields({ body, index }: { body: Body; index: number }) {
  const size = bodySize(body)
  const edit = builderStore.getState()
  return (
    <div className="builder-move">
      <p className="builder-note">Body {index + 1}</p>
      <div className="builder-row">
        <label>X <NumField value={Math.min(body.x0, body.x1)} onCommit={(v) => edit.editBodyCorner(body.id, 'x', v)} /></label>
        <label>Y <NumField value={Math.min(body.y0, body.y1)} onCommit={(v) => edit.editBodyCorner(body.id, 'y', v)} /></label>
        <label>Z <NumField value={Math.min(body.z0, body.z1)} onCommit={(v) => edit.editBodyCorner(body.id, 'z', v)} /></label>
      </div>
      <div className="builder-row">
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

function readout(label: string, x: number, y: number, z: number) {
  return (
    <p className="builder-note" key={label}>
      {label} ({round3(x)}, {round3(y)}, {round3(z)})
    </p>
  )
}

/** The exact position and size of the selection: editable fields for bodies, a precise readout for the rest. */
function Coordinates() {
  const selection = useStore(builderStore, (s) => s.selection)
  const bodies = useStore(builderStore, (s) => s.bodies)
  const parts = useStore(builderStore, (s) => s.parts)
  const traces = useStore(builderStore, (s) => s.traces)
  const vias = useStore(builderStore, (s) => s.vias)
  const pickedBodies = selection
    .filter((pick) => pick.kind === 'body')
    .map((pick) => bodies.find((body) => body.id === pick.id))
    .filter((body): body is Body => body !== undefined)
  const bounds = pickedBodies.length > 1 ? bodiesBounds(pickedBodies) : null
  return (
    <div>
      {pickedBodies.map((body) => (
        <BodyFields key={body.id} body={body} index={bodies.indexOf(body)} />
      ))}
      {bounds && (
        <p className="builder-note">
          Combined bounds X {round3(bounds.minX)} to {round3(bounds.maxX)}, Y {round3(bounds.minY)} to {round3(bounds.maxY)}, Z {round3(bounds.minZ)} to{' '}
          {round3(bounds.maxZ)}
        </p>
      )}
      {selection
        .filter((pick) => pick.kind === 'part')
        .map((pick) => {
          const part = parts.find((item) => item.id === pick.id)
          return part ? readout(`${part.libraryId}`, part.x, part.y, part.z) : null
        })}
      {selection
        .filter((pick) => pick.kind === 'trace')
        .map((pick) => {
          const trace = traces.find((item) => item.id === pick.id)
          return trace
            ? [readout('Trace from', trace.x0, trace.y0, Math.max(trace.z0, trace.z1)), readout('Trace to', trace.x1, trace.y1, Math.max(trace.z0, trace.z1))]
            : null
        })}
      {selection
        .filter((pick) => pick.kind === 'trace-end')
        .map((pick) => {
          const trace = traces.find((item) => item.id === pick.id)
          if (!trace) return null
          return pick.end === 1 ? readout('Trace end', trace.x1, trace.y1, trace.z1) : readout('Trace end', trace.x0, trace.y0, trace.z0)
        })}
      {selection
        .filter((pick) => pick.kind === 'via')
        .map((pick) => {
          const via = vias.find((item) => item.id === pick.id)
          return via ? readout('Via', via.x, via.y, via.z) : null
        })}
    </div>
  )
}

function MovePanel() {
  const selection = useStore(builderStore, (s) => s.selection)
  const count = selection.length
  const bodyCount = selection.filter((pick: Picked) => pick.kind === 'body').length
  const [dx, setDx] = useState('0')
  const [dy, setDy] = useState('0')
  const [dz, setDz] = useState('0')
  if (count === 0) return <p className="builder-note">Nothing selected. Click an item while Select is on. Shift-click adds more.</p>
  const move = (x: number, y: number, z: number) => builderStore.getState().moveSelection(x, y, z)
  return (
    <div className="builder-move">
      <p className="builder-note">{count} selected.</p>
      <div className="builder-row">
        <button type="button" onClick={() => move(0, 0, LAYER_MM)}>Up one layer</button>
        <button type="button" onClick={() => move(0, 0, -LAYER_MM)}>Down one layer</button>
      </div>
      <form
        className="builder-row"
        onSubmit={(event) => {
          event.preventDefault()
          move(num(dx), num(dy), num(dz))
        }}
      >
        <label>dx <input type="text" inputMode="decimal" value={dx} onChange={(e) => setDx(e.target.value)} /></label>
        <label>dy <input type="text" inputMode="decimal" value={dy} onChange={(e) => setDy(e.target.value)} /></label>
        <label>dz <input type="text" inputMode="decimal" value={dz} onChange={(e) => setDz(e.target.value)} /></label>
        <button type="submit">Move</button>
      </form>
      {bodyCount >= 1 && (
        <div className="builder-row">
          <button type="button" disabled={bodyCount < 2} onClick={() => builderStore.getState().group()}>Group bodies</button>
          <button type="button" onClick={() => builderStore.getState().ungroup()}>Ungroup</button>
        </div>
      )}
    </div>
  )
}

function HousingHeight() {
  const waiting = useStore(builderStore, (s) => s.draft?.tool === 'housing' && !!s.draft.b)
  const [height, setHeight] = useState('3')
  if (!waiting) return null
  return (
    <form
      className="builder-row"
      onSubmit={(event) => {
        event.preventDefault()
        builderStore.getState().finishHousing(num(height))
      }}
    >
      <label>Housing height mm <input type="text" inputMode="decimal" value={height} onChange={(e) => setHeight(e.target.value)} autoFocus /></label>
      <button type="submit">Use</button>
    </form>
  )
}

function PartsMenu({ modules }: { modules: { id: string }[] }) {
  const file = useRef<HTMLInputElement>(null)
  const [pending, setPending] = useState<{ name: string; bytes: Uint8Array } | null>(null)
  const ring = useRing(builderTour)
  const onImport = (event: ChangeEvent<HTMLInputElement>) => {
    const picked = event.target.files?.[0]
    event.target.value = ''
    if (!picked) return
    void picked.arrayBuffer().then((buffer) => {
      const bytes = new Uint8Array(buffer)
      const parsed = moduleFromStl(picked.name.replace(/\.stl$/i, '').trim() || 'Import', bytes)
      if (typeof parsed === 'string') {
        builderStore.setState({ message: parsed })
        return
      }
      setPending({ name: picked.name, bytes })
      builderStore.setState({ message: `Import ${picked.name} as a part or as the housing.` })
    }).catch(() => builderStore.setState({ message: 'That STL could not be read.' }))
  }
  const finish = (housing: boolean) => {
    if (!pending) return
    const id = moduleStore.getState().importStl(pending.name, pending.bytes, housing)
    setPending(null)
    if (id) {
      builderStore.getState().placePart(id)
      if (!modulesFit()) builderStore.setState({ message: `${builderStore.getState().message} ${TOO_BIG}` })
    } else builderStore.setState({ message: moduleStore.getState().message })
  }
  return (
    <>
      <select
        aria-label="Parts"
        className={ring('parts')}
        value=""
        onChange={(event) => {
          const id = event.target.value
          if (id) builderStore.getState().placePart(id)
        }}
      >
        <option value="">Parts</option>
        <optgroup label="Built in">
          {LIBRARY.map((part) => (
            <option key={part.id} value={part.id}>
              {part.id}
            </option>
          ))}
        </optgroup>
        {modules.length > 0 && (
          <optgroup label="Saved">
            {modules.map((module) => (
              <option key={module.id} value={module.id}>
                {module.id}
              </option>
            ))}
          </optgroup>
        )}
      </select>
      {pending ? (
        <>
          <span className="builder-note">Import {pending.name} as</span>
          <button type="button" onClick={() => finish(false)}>Part</button>
          <button type="button" onClick={() => finish(true)}>Housing</button>
          <button type="button" onClick={() => setPending(null)}>Cancel</button>
        </>
      ) : (
        <button type="button" className={ring('import')} title="The file name is only the name. After the file is chosen, pick Part or Housing." onClick={() => file.current?.click()}>Import</button>
      )}
      <input ref={file} type="file" accept=".stl,model/stl" hidden onChange={onImport} />
    </>
  )
}

function FlipVia() {
  const selection = useStore(builderStore, (s) => s.selection)
  const vias = useStore(builderStore, (s) => s.vias)
  if (selection.length !== 1 || selection[0].kind !== 'via') return null
  const via = vias.find((item) => item.id === selection[0].id)
  if (!via) return null
  const hanging = via.up === false
  return (
    <button type="button" onClick={() => builderStore.getState().flipVia(via.id)}>
      {hanging ? 'Stand on the point' : 'Hang below the point'}
    </button>
  )
}

function RoleNote() {
  const selection = useStore(builderStore, (s) => s.selection)
  const parts = useStore(builderStore, (s) => s.parts)
  const picked = selection
    .filter((pick) => pick.kind === 'part')
    .map((pick) => parts.find((item) => item.id === pick.id))
    .filter((part): part is Placement => part !== undefined)
  const housing = picked.filter((part) => part.housing)
  const placed = picked.filter((part) => !part.housing)
  const bodies = selection.filter((pick) => pick.kind === 'body').length
  const only = picked.length === 1 ? picked[0] : null
  if (picked.length === 0 && bodies === 0) return null
  return (
    <>
      {placed.length > 0 && (
        <p className="builder-note">
          {placed.map((part) => part.libraryId).join(', ')} {placed.length === 1 ? 'is a placed part. Slice cuts it out of the housing and picks it up.' : 'are placed parts. Slice cuts them out of the housing and picks them up.'} Press Make this the housing to print it as the housing and place other parts and traces in it.
        </p>
      )}
      {housing.length > 0 && (
        <p className="builder-note">
          {housing.map((part) => part.libraryId).join(', ')} {housing.length === 1 ? 'is the housing.' : 'are the housing.'} Slice prints {housing.length === 1 ? 'this mesh' : 'these meshes'}. Place parts and draw traces on it, and Slice cuts those out.
        </p>
      )}
      {only && (
        <button type="button" onClick={() => builderStore.getState().setHousing(only.id, !only.housing)}>
          {only.housing ? 'Make this a placed part' : 'Make this the housing'}
        </button>
      )}
      {bodies > 0 && (
        <p className="builder-note">
          {bodies === 1 ? 'This box is part of the housing.' : 'These boxes are part of the housing.'} Slice prints that solid, with the parts and traces cut out of it.
        </p>
      )}
    </>
  )
}

function ContactButton() {
  const selection = useStore(builderStore, (s) => s.selection)
  const parts = useStore(builderStore, (s) => s.parts)
  const contactFor = useStore(builderStore, (s) => s.contactFor)
  if (selection.length !== 1 || selection[0].kind !== 'part') return null
  const part = parts.find((item) => item.id === selection[0].id)
  if (!part || LIBRARY.some((item) => item.id === part.libraryId)) return null
  const on = contactFor === part.id
  return (
    <button type="button" onClick={() => builderStore.getState().setContactFor(on ? null : part.id)}>
      {on ? 'Click a face of the part' : 'Add contact'}
    </button>
  )
}

export default function Builder() {
  const tool = useStore(builderStore, (s) => s.tool)
  const message = useStore(builderStore, (s) => s.message)
  const gridSpacing = useStore(builderStore, (s) => s.gridSpacing)
  const gridHeight = useStore(builderStore, (s) => s.gridHeight)
  const bodies = useStore(builderStore, (s) => s.bodies)
  const groups = useStore(builderStore, (s) => s.groups)
  const parts = useStore(builderStore, (s) => s.parts)
  const traces = useStore(builderStore, (s) => s.traces)
  const vias = useStore(builderStore, (s) => s.vias)
  const past = useStore(builderStore, (s) => s.past.length)
  const future = useStore(builderStore, (s) => s.future.length)
  const modules = useStore(moduleStore, (s) => s.saved)
  const printer = useStore(builderStore, (s) => s.printer)
  const [busy, setBusy] = useState<string | null>(null)
  const ring = useRing(builderTour)
  const lines = describe({ bodies, groups, parts, traces, vias })

  useEffect(() => {
    for (const part of LIBRARY) void loadLibraryMesh(part.id)
  }, [])

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (typing(event.target)) return
      const state = builderStore.getState()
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

  const toolButton = (id: Tool, label: string) => (
    <button type="button" className={`${tool === id ? 'active' : ''} ${ring(id)}`} onClick={() => builderStore.getState().setTool(id)}>
      {label}
    </button>
  )

  return (
    <div className="builder">
      <header className="app-toolbar builder-toolbar">
        <strong>Builder</strong>
        <button type="button" className={ring('undo')} title="Undo" aria-label="Undo" disabled={past === 0} onClick={() => builderStore.getState().undo()}>↩</button>
        <button type="button" className={ring('undo')} title="Redo" aria-label="Redo" disabled={future === 0} onClick={() => builderStore.getState().redo()}>↪</button>
        {toolButton('housing', 'Draw box')}
        {toolButton('trace', 'Draw trace')}
        {toolButton('via', 'Add via')}
        {toolButton('select', 'Select')}
        <span className="toolbar-sep" />
        <PartsMenu modules={modules} />
        <button type="button" className={ring('module')} onClick={() => modeStore.getState().showModule()}>Make module</button>
        <label className={ring('printer')}>
          Printer{' '}
          <select value={printer} onChange={(event) => builderStore.getState().setPrinter(event.target.value)}>
            {PRINTERS.map((item) => (
              <option key={item.id} value={item.id}>
                {item.label}
              </option>
            ))}
          </select>
        </label>
        <span className="toolbar-sep" />
        <label>
          Grid mm{' '}
          <input
            type="number"
            step="any"
            min={0.2}
            value={Number.isFinite(gridSpacing) ? gridSpacing : ''}
            onChange={(event) => builderStore.getState().setGridSpacing(Number(event.target.value))}
            style={{ width: '4em' }}
          />
        </label>
        <label className={ring('grid')}>
          Height mm{' '}
          <input
            type="number"
            step="0.2"
            value={Number.isFinite(gridHeight) ? gridHeight : ''}
            onChange={(event) => builderStore.getState().setGridHeight(Number(event.target.value))}
            style={{ width: '4em' }}
          />
        </label>
        <button type="button" className={ring('grid')} onClick={() => builderStore.getState().showGrid()}>Show grid</button>
        <button type="button" onClick={() => builderStore.getState().hideGrid()}>Hide grid</button>
        <span className="toolbar-sep" />
        <button type="button" className={ring('delete')} onClick={() => builderStore.getState().removeSelected()}>Delete</button>
        <button type="button" className={ring('delete')} onClick={() => builderStore.getState().clear()}>Clear</button>
        <span className="toolbar-sep" />
        <button type="button" className={ring('tray')} disabled={busy !== null} onClick={() => void onGenerateTray(setBusy)}>
          {busy === 'tray' ? 'Building tray...' : 'Generate tray'}
        </button>
        <button type="button" disabled={busy !== null} onClick={onRemoveTray}>Remove tray</button>
        <button type="button" className={`slice ${ring('slice')}`} disabled={busy !== null} onClick={() => void onSlice(setBusy)}>
          {busy === 'slice' ? 'Slicing...' : 'Slice'}
        </button>
        <span className="toolbar-fill" />
        <button type="button" title="Explains the builder, card by card. Your drawing stays as it is." onClick={() => builderTour.store.getState().start()}>Tutorial</button>
        <button type="button" className={ring('viewer')} onClick={openViewer}>Viewer</button>
      </header>
      <main className="builder-viewport">
        <BuilderScene />
        <Tutorial tour={builderTour} />
      </main>
      <aside className="builder-side">
        <p className="builder-message">{message}</p>
        <HousingHeight />
        <h2>Selection</h2>
        <p className="builder-note">
          Import an STL, then choose Part or Housing. A part is cut out and picked up. A housing is printed, and traces and other parts are cut out of it. Add contact sits on the face you click.
        </p>
        <RoleNote />
        <ContactButton />
        <FlipVia />
        <MovePanel />
        <p className="builder-note">
          Draw box makes a box: two corners, then a height. That is the housing. Slice cuts the traces and the parts out of it, and that cut housing is what the printer prints. It pauses to pick and place them.
          Height mm is where free clicks for traces and vias land, and where the grid dots sit. Clicks on a red point or a white trace end take that point's height.
          Page Up and Page Down move the selection by one 0.2 mm layer. Escape ends a drawing.
          Right drag orbits, Shift + right drag or middle drag pans, the wheel zooms.
          Slice needs the slice server: from web/server run py -3 -m uvicorn pnp_server.app:app --host 127.0.0.1 --port 8765.
        </p>
        <h2>Coordinates</h2>
        <Coordinates />
        <pre className="builder-readout">{lines.join('\n')}</pre>
      </aside>
    </div>
  )
}
