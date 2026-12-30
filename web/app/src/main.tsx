import * as THREE from 'three';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import Shell from './Shell';
import { startAppAutosave } from './autosave/appAutosave';
import './styles.css';

// Design_Space and Bed_Space are Z-up (mm). Set before any Canvas or camera is created.
THREE.Object3D.DEFAULT_UP.set(0, 0, 1);

// IndexedDB autosave and the startup restore offer (Requirements 17.1, 17.2).
startAppAutosave();

// When a source file changes under the dev server, load the whole page again. A
// hot update would leave an old copy of the drawing alive next to the new one,
// and the drawing comes back after a reload (builder/keptDrawing.ts).
if (import.meta.hot) {
  import.meta.hot.on('vite:beforeUpdate', (payload) => {
    if (payload.updates.some((update) => update.type === 'js-update')) window.location.reload();
  });
}

const rootEl = document.getElementById('root');
if (!rootEl) throw new Error('#root element missing from index.html');

createRoot(rootEl).render(
  <StrictMode>
    <Shell />
  </StrictMode>,
);
