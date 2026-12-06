import { useStore } from 'zustand'
import App from './App'
import Builder from './builder/Builder'
import ModuleBuilder from './builder/ModuleBuilder'
import { modeStore } from './store/modeStore'

/** Builder first. Viewer is the app that was already here. Module makes a new library part. */
export default function Shell() {
  const mode = useStore(modeStore, (s) => s.mode)
  if (mode === 'viewer') return <App />
  if (mode === 'module') return <ModuleBuilder />
  return <Builder />
}
