import { describe, expect, it } from 'vitest'

/**
 * The player bundle must never import (and so can never transmit or compute from) private
 * authoritative data: live state, creature definitions, the library, the reference projector
 * or the fixtures that contain private state. Only `dev/` (development-only harness) may touch
 * the mock adapters; it is excluded from production builds.
 */
const SOURCES = import.meta.glob<string>(
  ['./**/*.ts', './**/*.vue', '!./**/*.test.ts', '!./dev/**'],
  {
    query: '?raw',
    import: 'default',
    eager: true,
  },
)

const FORBIDDEN = [
  /@\/fixtures/,
  /@\/domain/,
  /schemas\/live-state/,
  /schemas\/creature/,
  /schemas\/library/,
  /schemas\/mechanics/,
  /schemas\/prompts/,
  /schemas\/ingestion/,
  /schemas\/import/,
  /schemas\/export/,
  /lib\/adapters\/mock/,
  /features\/(dm-console|prep)/,
]

describe('player feature import boundaries', () => {
  const entries = Object.entries(SOURCES)

  it('finds the player sources', () => {
    expect(entries.length).toBeGreaterThan(10)
  })

  it.each(entries)('%s imports only public contracts', (_path, source) => {
    const imports = [...source.matchAll(/(?:from|import)\s*\(?\s*['"]([^'"]+)['"]/g)].map(
      (m) => m[1]!,
    )
    for (const spec of imports) {
      for (const bad of FORBIDDEN) expect(spec, spec).not.toMatch(bad)
    }
  })

  it('the development harness is only registered in development builds', () => {
    expect(SOURCES['./routes.ts']).toMatch(/import\.meta\.env\.DEV\s*\?/)
  })
})
