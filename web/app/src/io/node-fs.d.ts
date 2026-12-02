// Minimal typing for the Node APIs the tests use to read and write fixture files.
// The app has no @types/node; tests run in Vitest's Node environment.
declare module 'node:fs' {
  export function readFileSync(path: string | URL): Uint8Array
  export function readFileSync(path: string | URL, encoding: 'utf-8'): string
  export function readdirSync(path: string | URL): string[]
  export function existsSync(path: string | URL): boolean
  export function mkdirSync(path: string | URL, options?: { recursive?: boolean }): void
  export function writeFileSync(path: string | URL, data: Uint8Array): void
}
