// The design surface. The viewer is the existing app, opened from here.
import { useEffect, useState } from 'react'
import { useStore } from 'zustand'
import { validateSpec } from '../schema/validate'
import { modeStore } from '../store/modeStore'
import { projectStore } from '../store/projectStore'
import { uiStore } from '../store/uiStore'
import BuilderScene from './BuilderScene'
import { builderStore, type Picked, type Tool } from './builderStore'
import { compileProject } from './compileProject'
import { bodiesBounds, bodySize, describe, LAYER_MM, maxRadius, type Body } from './design'
import { LIBRARY } from './library'
import { loadLibraryMesh } from './libraryMeshes'
import { moduleStore } from './moduleStore'
import { generateTray, sliceDesign } from './slice'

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

function typing(target: EventTarget | null): boolean {
  const el = target as HTMLElement | null
  return !!el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.isContentEditable)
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
  const [busy, setBusy] = useState<string | null>(null)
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
    <button type="button" className={tool === id ? 'active' : undefined} onClick={() => builderStore.getState().setTool(id)}>
      {label}
    </button>
  )

  return (
    <div className="builder">
      <header className="app-toolbar builder-toolbar">
        <strong>Builder</strong>
        <button type="button" title="Undo" aria-label="Undo" disabled={past === 0} onClick={() => builderStore.getState().undo()}>↩</button>
        <button type="button" title="Redo" aria-label="Redo" disabled={future === 0} onClick={() => builderStore.getState().redo()}>↪</button>
        <button type="button" onClick={() => builderStore.getState().makeHousing()}>Make housing</button>
        {toolButton('housing', 'Draw housing')}
        {toolButton('trace', 'Draw trace')}
        {toolButton('via', 'Add via')}
        {toolButton('select', 'Select')}
        <span className="toolbar-sep" />
        {LIBRARY.map((part) => (
          <button key={part.id} type="button" onClick={() => builderStore.getState().placePart(part.id)}>
            {part.id}
          </button>
        ))}
        {modules.map((module) => (
          <button key={module.id} type="button" onClick={() => builderStore.getState().placePart(module.id)}>
            {module.id}
          </button>
        ))}
        <button type="button" onClick={() => modeStore.getState().showModule()}>Make module</button>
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
        <label>
          Height mm{' '}
          <input
            type="number"
            step="0.2"
            value={Number.isFinite(gridHeight) ? gridHeight : ''}
            onChange={(event) => builderStore.getState().setGridHeight(Number(event.target.value))}
            style={{ width: '4em' }}
          />
        </label>
        <button type="button" onClick={() => builderStore.getState().showGrid()}>Show grid</button>
        <button type="button" onClick={() => builderStore.getState().hideGrid()}>Hide grid</button>
        <span className="toolbar-sep" />
        <button type="button" onClick={() => builderStore.getState().removeSelected()}>Delete</button>
        <button type="button" onClick={() => builderStore.getState().clear()}>Clear</button>
        <span className="toolbar-sep" />
        <button type="button" disabled={busy !== null} onClick={() => void onGenerateTray(setBusy)}>
          {busy === 'tray' ? 'Building tray...' : 'Generate tray'}
        </button>
        <button type="button" disabled={busy !== null} onClick={onRemoveTray}>Remove tray</button>
        <button type="button" className="slice" disabled={busy !== null} onClick={() => void onSlice(setBusy)}>
          {busy === 'slice' ? 'Slicing...' : 'Slice'}
        </button>
        <span className="toolbar-fill" />
        <button type="button" onClick={openViewer}>Viewer</button>
      </header>
      <main className="builder-viewport">
        <BuilderScene />
      </main>
      <aside className="builder-side">
        <p className="builder-message">{message}</p>
        <HousingHeight />
        <h2>Selection</h2>
        <MovePanel />
        <p className="builder-note">
          Height mm is where free clicks for traces and vias land, and where the grid dots sit. Clicks on a red point take that point's height.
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
