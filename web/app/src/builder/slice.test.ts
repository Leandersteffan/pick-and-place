import { describe, expect, it } from 'vitest'
import { regenerate, type SliceResponse } from '../backend/regenerate'
import { compileProject } from './compileProject'
import type { Design } from './design'
import { sliceDesign } from './slice'

function jsonResponse(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })
}

// Minimal design: one trace, housing, no parts. compileProject needs no library
// mesh files for this, so the test runs without file I/O.
const design: Design = {
  bodies: [{ id: 'h', x0: 0, y0: 0, z0: 0, x1: 20, y1: 12, z1: 3, radius: 0 }],
  groups: [],
  parts: [],
  traces: [{ id: 't', x0: 1, y0: 6, z0: 1.8, x1: 10, y1: 6, z1: 1.8 }],
  vias: [],
}

function getProject() {
  const r = compileProject(design)
  if (!r.ok) throw new Error(r.error)
  return r.project
}

function sliceResponseFor(checks: string[] = [], write_error: string | null = null): SliceResponse {
  const p = getProject()
  return {
    gcode: 'G28\n',
    tray_stl_b64: btoa('tray'),
    spec: p.spec,
    offsets: { tray: [0, 0], model: [0, 0] },
    pipeline_version: null,
    duration_s: 1.0,
    log_tail: '',
    checks,
    write_error,
  }
}

function bytes2b64(u8: Uint8Array): string {
  return btoa(Array.from(u8).map((b) => String.fromCharCode(b)).join(''))
}

function makeFetch(checks: string[] = [], write_error: string | null = null) {
  return async (url: string, _init?: RequestInit): Promise<Response> => {
    if (url.includes('/api/pocket')) {
      const p = getProject()
      return jsonResponse(200, {
        housing_stl_b64: bytes2b64(p.files['housing.stl']!),
        volume_before: 100,
        volume_after: 90,
      })
    }
    if (url.includes('/api/slice')) {
      return jsonResponse(200, sliceResponseFor(checks, write_error))
    }
    throw new Error(`Unexpected URL in fake fetch: ${url}`)
  }
}

// ---------------------------------------------------------------------------
// regenerate write_output flag
// ---------------------------------------------------------------------------

describe('regenerate write_output', () => {
  it('does not append write_output by default', async () => {
    let captured: FormData | null = null
    const fetchImpl = async (_url: string, init?: RequestInit) => {
      captured = init?.body as FormData
      return jsonResponse(200, sliceResponseFor())
    }
    await regenerate(getProject(), { fetchImpl })
    expect((captured as unknown as FormData).has('write_output')).toBe(false)
  })

  it('appends write_output=true when writeOutput option is set', async () => {
    let captured: FormData | null = null
    const fetchImpl = async (_url: string, init?: RequestInit) => {
      captured = init?.body as FormData
      return jsonResponse(200, sliceResponseFor())
    }
    await regenerate(getProject(), { fetchImpl, writeOutput: true })
    expect((captured as unknown as FormData).get('write_output')).toBe('true')
  })
})

// ---------------------------------------------------------------------------
// sliceDesign message
// ---------------------------------------------------------------------------

describe('sliceDesign message', () => {
  it('says "Files written to output/." and "The gcode check passed." when checks is empty', async () => {
    const r = await sliceDesign(design, makeFetch([]))
    expect(r.ok).toBe(true)
    if (!r.ok) return
    expect(r.message).toContain('Files written to output/.')
    expect(r.message).toContain('The gcode check passed.')
  })

  it('lists check problems and omits the passed sentence when checks is non-empty', async () => {
    const r = await sliceDesign(design, makeFetch(['Something is off. Fix it.']))
    expect(r.ok).toBe(true)
    if (!r.ok) return
    expect(r.message).toContain('Something is off. Fix it.')
    expect(r.message).not.toContain('The gcode check passed.')
  })

  it('reports a write error and omits the written message when write_error is set', async () => {
    const r = await sliceDesign(design, makeFetch([], 'combined_output.gcode is locked.'))
    expect(r.ok).toBe(true)
    if (!r.ok) return
    expect(r.message).toContain('Could not write to output/')
    expect(r.message).toContain('combined_output.gcode is locked.')
    expect(r.message).not.toContain('Files written to output/.')
  })
})
